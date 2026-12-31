import type { Bindings, IQuerySource } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import type { IIndexNestedLoopLookup } from '../lib/IndexNestedLoopIterator';
import { BlockIterator, createParallelIndexNestedLoop, decodeBlock } from '../lib/ParallelIndexNestedLoop';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const BF = new BindingsFactory(DF);

describe('BlockIterator', () => {
  it('groups items into blocks', async() => {
    await expect(new BlockIterator(new ArrayIterator([ 1, 2, 3, 4, 5 ], { autoStart: false }), 2, false).toArray())
      .resolves.toEqual([[ 1, 2 ], [ 3, 4 ], [ 5 ]]);
  });

  it('splits and joins arrays into blocks', async() => {
    const arrays = new ArrayIterator([[ 1, 2, 3 ], [], [ 4 ]], { autoStart: false });
    await expect(new BlockIterator(arrays, 2, true).toArray()).resolves.toEqual([[ 1, 2 ], [ 3, 4 ]]);
  });

  it('produces no blocks without items', async() => {
    const empty = new ArrayIterator<number>([], { autoStart: false });
    await expect(new BlockIterator(empty, 2, false).toArray()).resolves.toEqual([]);
  });
});

describe('createParallelIndexNestedLoop', () => {
  // Answers patterns with a variable object from a fixed subject-predicate-object table.
  const table: Record<string, string[]> = {
    'ex:a ex:p': [ 'ex:b', 'ex:c' ],
    'ex:b ex:q': [ 'ex:d' ],
    'ex:c ex:q': [],
  };
  function answer(operation: any): Bindings[] {
    return (table[`${operation.subject.value} ${operation.predicate.value}`] ?? [])
      .map(value => BF.bindings([[ operation.object, DF.namedNode(value) ]]));
  }
  const syncSource = <IQuerySource> <any> {
    queryBindingsSynchronous: jest.fn(answer),
    queryBindings: jest.fn(),
  };
  const asyncSource = <IQuerySource> <any> {
    queryBindings: jest.fn((operation: any) => new ArrayIterator(answer(operation), { autoStart: false })),
  };
  const context = <any> {};
  const term = (value: string): any => value.startsWith('?') ? DF.variable(value.slice(1)) : DF.namedNode(value);
  const lookup = (subject: string, predicate: string, object: string, source: IQuerySource):
  IIndexNestedLoopLookup => ({
    operation: AF.createPattern(term(subject), term(predicate), term(object)),
    source,
    context,
  });
  const input = (...values: string[]): AsyncIterator<Bindings> => new ArrayIterator<Bindings>(
    values.map(value => BF.bindings([[ DF.variable('x'), DF.namedNode(value) ]])),
    { autoStart: false },
  );
  const settle = async(): Promise<void> => {
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setImmediate(resolve));
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('joins every input binding with consecutive lookups', async() => {
    const it = createParallelIndexNestedLoop(input('ex:a'), [
      lookup('?x', 'ex:p', '?y', asyncSource),
      lookup('?y', 'ex:q', '?z', syncSource),
    ], AF, BF, [], 4, 2);
    await expect(it).toEqualBindingsStream([
      BF.bindings([
        [ DF.variable('x'), DF.namedNode('ex:a') ],
        [ DF.variable('y'), DF.namedNode('ex:b') ],
        [ DF.variable('z'), DF.namedNode('ex:d') ],
      ]),
    ]);
    expect(asyncSource.queryBindings).toHaveBeenCalledTimes(1);
    expect(syncSource.queryBindingsSynchronous).toHaveBeenCalledTimes(2);
    expect(syncSource.queryBindings).not.toHaveBeenCalled();
  });

  it('does not look up bindings that do not pass the filters of their level', async() => {
    const filters: ((bindings: Bindings) => boolean)[][] = [];
    filters[1] = [ bindings => bindings.get('y')!.value !== 'ex:b' ];
    const it = createParallelIndexNestedLoop(input('ex:a'), [
      lookup('?x', 'ex:p', '?y', asyncSource),
      lookup('?y', 'ex:q', '?z', syncSource),
    ], AF, BF, filters, 4, 2);
    await expect(it).toEqualBindingsStream([]);
    expect(syncSource.queryBindingsSynchronous).toHaveBeenCalledTimes(1);
  });

  it('does not end before it is read', async() => {
    const it = createParallelIndexNestedLoop(input('ex:c'), [
      lookup('?x', 'ex:q', '?y', syncSource),
    ], AF, BF, [], 4, 2);
    const ended = jest.fn();
    await settle();
    it.on('end', ended);
    it.on('data', () => {});
    await settle();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('does not look up blocks that the filters of their level reject', async() => {
    const queryBindingsBatch = jest.fn();
    const it = createParallelIndexNestedLoop(input('ex:a', 'ex:b'), [
      lookup('?x', 'ex:p', '?y', <IQuerySource> <any> { queryBindingsBatch }),
    ], AF, BF, [[ () => false ]], 4, 2);
    await expect(it).toEqualBindingsStream([]);
    expect(queryBindingsBatch).not.toHaveBeenCalled();
  });

  it('drops results that conflict with the binding they were looked up for', async() => {
    const source = <IQuerySource> <any> {
      queryBindings: () => new ArrayIterator([
        BF.bindings([[ DF.variable('x'), DF.namedNode('ex:other') ]]),
        BF.bindings([[ DF.variable('y'), DF.namedNode('ex:b') ]]),
      ], { autoStart: false }),
    };
    const it = createParallelIndexNestedLoop(input('ex:a'), [ lookup('?x', 'ex:p', '?y', source) ], AF, BF, [], 4, 2);
    await expect(it).toEqualBindingsStream([
      BF.bindings([
        [ DF.variable('x'), DF.namedNode('ex:a') ],
        [ DF.variable('y'), DF.namedNode('ex:b') ],
      ]),
    ]);
  });

  it('keeps bindings for which a lookup has empty results', async() => {
    const source = <IQuerySource> <any> { queryBindingsSynchronous: () => [ BF.bindings(), BF.bindings() ]};
    const it = createParallelIndexNestedLoop(input('ex:a'), [ lookup('?x', 'ex:p', '?_y', source) ], AF, BF, [], 4, 2);
    await expect(it).toEqualBindingsStream([
      BF.bindings([[ DF.variable('x'), DF.namedNode('ex:a') ]]),
      BF.bindings([[ DF.variable('x'), DF.namedNode('ex:a') ]]),
    ]);
  });

  it('binds operations other than patterns, and looks them all up', async() => {
    const queryBindingsSynchronous = jest.fn(() => []);
    const source = <IQuerySource> <any> { queryBindingsSynchronous };
    const operation = AF.createJoin([ lookup('?x', 'ex:p', '?y', source).operation ]);
    const it = createParallelIndexNestedLoop(input('ex:a', 'ex:a'), [{ operation, source, context }], AF, BF, [], 4, 2);
    await expect(it).toEqualBindingsStream([]);
    expect(queryBindingsSynchronous).toHaveBeenCalledTimes(2);
    const bound = (<any> queryBindingsSynchronous.mock.calls[0])[0];
    expect(bound.type).toBe('join');
    expect(bound.input[0].subject).toEqual(DF.namedNode('ex:a'));
  });

  it('looks up identical patterns of a block once', async() => {
    const it = createParallelIndexNestedLoop(input('ex:a', 'ex:b', 'ex:a', 'ex:a'), [
      lookup('?x', 'ex:p', '?y', syncSource),
    ], AF, BF, [], 4, 3);
    await expect(it.toArray()).resolves.toHaveLength(6);
    // Blocks [ a, b, a ] and [ a ]
    expect(syncSource.queryBindingsSynchronous).toHaveBeenCalledTimes(3);
  });

  it('looks up patterns with several variables once per combination of values', async() => {
    const queryBindingsSynchronous = jest.fn(() => []);
    const source = <IQuerySource> <any> { queryBindingsSynchronous };
    const parents: Bindings[] = [[ 'ex:a', 'ex:b' ], [ 'ex:a', 'ex:b' ], [ 'ex:a', undefined ], [ 'ex:a', undefined ]]
      .map(([ x, y ]) => BF.bindings(y ?
          [[ DF.variable('x'), DF.namedNode(x!) ], [ DF.variable('y'), DF.namedNode(y) ]] :
          [[ DF.variable('x'), DF.namedNode(x!) ]]));
    const it = createParallelIndexNestedLoop(new ArrayIterator<Bindings>(parents, { autoStart: false }), [
      lookup('?x', '?y', '?z', source),
    ], AF, BF, [], 4, 4);
    await expect(it).toEqualBindingsStream([]);
    expect(queryBindingsSynchronous).toHaveBeenCalledTimes(2);
  });

  it('looks up patterns with several variables separately for different terms with the same string', async() => {
    const queryBindingsSynchronous = jest.fn((operation: any) =>
      [ BF.bindings([[ DF.variable('z'), DF.literal(operation.subject.termType) ]]) ]);
    const source = <IQuerySource> <any> { queryBindingsSynchronous };
    // These subjects have the same termToString representation
    const parents = [ DF.blankNode('b'), DF.namedNode('_:b') ]
      .map(x => BF.bindings([[ DF.variable('x'), x ], [ DF.variable('y'), DF.namedNode('ex:p') ]]));
    const it = createParallelIndexNestedLoop(new ArrayIterator<Bindings>(parents, { autoStart: false }), [
      lookup('?x', '?y', '?z', source),
    ], AF, BF, [], 4, 2);
    await expect(it).toEqualBindingsStream(parents.map(parent =>
      parent.set(DF.variable('z'), DF.literal(parent.get(DF.variable('x'))!.termType))));
    expect(queryBindingsSynchronous).toHaveBeenCalledTimes(2);
  });

  it('looks up patterns with an unbound variable once', async() => {
    const queryBindingsSynchronous = jest.fn(() => []);
    const source = <IQuerySource> <any> { queryBindingsSynchronous };
    const it = createParallelIndexNestedLoop(input('ex:a', 'ex:b'), [
      lookup('?w', 'ex:p', 'ex:o', source),
    ], AF, BF, [], 4, 2);
    await expect(it).toEqualBindingsStream([]);
    expect(queryBindingsSynchronous).toHaveBeenCalledTimes(1);
  });

  it('passes blocks to sources that look up operations together', async() => {
    for (const promise of [ false, true ]) {
      const queryBindingsBatch = jest.fn((operations: any[]) => {
        const results = operations.map(answer);
        return promise ? Promise.resolve(results) : results;
      });
      const source = <IQuerySource> <any> { queryBindingsBatch };
      const it = createParallelIndexNestedLoop(input('ex:a', 'ex:b', 'ex:a'), [
        lookup('?x', 'ex:p', '?y', source),
      ], AF, BF, [], 4, 8);
      await expect(it.toArray()).resolves.toHaveLength(4);
      expect(queryBindingsBatch).toHaveBeenCalledTimes(1);
      expect((<any> queryBindingsBatch.mock.calls[0])[0].map((operation: any) => operation.subject.value))
        .toEqual([ 'ex:a', 'ex:b' ]);
    }
  });

  it('looks up operations one by one if the source can not look them up together', async() => {
    const source = <IQuerySource> <any> {
      queryBindingsBatch: jest.fn(() => undefined),
      queryBindings: jest.fn((operation: any) => new ArrayIterator(answer(operation), { autoStart: false })),
    };
    const lookups = [ lookup('?x', 'ex:p', '?y', source) ];
    const it = createParallelIndexNestedLoop(input('ex:a', 'ex:b'), lookups, AF, BF, [], 4, 2);
    await expect(it.toArray()).resolves.toHaveLength(2);
    expect(source.queryBindings).toHaveBeenCalledTimes(2);
  });

  it('keeps at most the given number of blocks in flight', async() => {
    const pending: (() => void)[] = [];
    const source = <IQuerySource> <any> {
      queryBindingsBatch: jest.fn((operations: any[]) => new Promise(resolve => pending
        .push(() => resolve(operations.map(() => []))))),
    };
    const it = createParallelIndexNestedLoop(
      input('ex:a', 'ex:b', 'ex:c', 'ex:d', 'ex:e', 'ex:f', 'ex:g', 'ex:h'),
      [ lookup('?x', 'ex:p', '?y', source) ],
      AF,
      BF,
      [],
      2,
      2,
    );
    const results = it.toArray();
    await settle();
    expect(source.queryBindingsBatch).toHaveBeenCalledTimes(2);
    while (pending.length > 0) {
      pending.shift()!();
      await settle();
    }
    await expect(results).resolves.toEqual([]);
    expect(source.queryBindingsBatch).toHaveBeenCalledTimes(4);
  });

  it('fails once a lookup of a later block fails while an earlier block is still in flight', async() => {
    const pending: (() => void)[] = [];
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    const source = <IQuerySource> <any> {
      queryBindingsBatch: jest.fn((operations: any[]) => pending.length === 0 ?
        new Promise(resolve => pending.push(() => resolve(operations.map(() => [])))) :
        Promise.reject(new Error('lookup fails'))),
    };
    const it = createParallelIndexNestedLoop(
      input('ex:a', 'ex:b', 'ex:c', 'ex:d'),
      [ lookup('?x', 'ex:p', '?y', source) ],
      AF,
      BF,
      [],
      2,
      2,
    );
    const results = it.toArray();
    await settle();
    await new Promise(resolve => setImmediate(resolve));
    expect(source.queryBindingsBatch).toHaveBeenCalledTimes(2);
    pending.shift()!();
    await expect(results).rejects.toThrow('lookup fails');
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  describe('with encoded terms', () => {
    const decoded = new Set<RDF.Term>();
    // A source that answers lookups, and decodes terms
    const decoder = (async: boolean): IQuerySource & { decodeTerms: jest.Mock } => <any> {
      queryBindingsSynchronous: jest.fn(answer),
      decodeTerms: jest.fn((terms: RDF.Term[]) => {
        const decode = (): void => {
          for (const value of terms) {
            decoded.add(value);
          }
        };
        if (!async) {
          decode();
          return undefined;
        }
        return new Promise<void>(resolve => setImmediate(() => {
          decode();
          resolve();
        }));
      }),
    };

    beforeEach(() => {
      decoded.clear();
    });

    it('requests encoded terms from lookups', async() => {
      const queryBindingsBatch = jest.fn((operations: any[]) => operations.map(answer));
      const queryBindingsSynchronous = jest.fn(answer);
      const queryBindings = jest.fn((operation: any) => new ArrayIterator(answer(operation), { autoStart: false }));
      const decodeTerms = (): undefined => undefined;
      const sources = <IQuerySource[]> <any[]> [
        { queryBindingsBatch, decodeTerms },
        { queryBindingsSynchronous, decodeTerms },
        { queryBindings, decodeTerms },
      ];
      for (const source of sources) {
        const it = createParallelIndexNestedLoop(input('ex:a'), [
          lookup('?x', 'ex:p', '?y', source),
        ], AF, BF, [], 4, 2, [ source ]);
        await expect(it.toArray()).resolves.toHaveLength(2);
      }
      expect((<any> queryBindingsBatch.mock.calls[0])[2]).toEqual({ encodedTerms: true });
      expect((<any> queryBindingsSynchronous.mock.calls[0])[2]).toEqual({ encodedTerms: true });
      expect((<any> queryBindings.mock.calls[0])[2]).toEqual({ encodedTerms: true });
    });

    it('does not request encoded terms from other sources, and decodes the terms it binds in them', async() => {
      for (const async of [ false, true ]) {
        decoded.clear();
        const other = <IQuerySource> <any> {
          queryBindingsSynchronous: jest.fn((operation: any, _context: any, options: any) => {
            expect(options).toBeUndefined();
            expect(decoded.has(operation.subject)).toBe(operation.subject.value !== 'ex:a');
            return answer(operation);
          }),
        };
        const source = decoder(async);
        const it = createParallelIndexNestedLoop(input('ex:a'), [
          lookup('?x', 'ex:p', '?y', source),
          lookup('?y', 'ex:q', '?z', other),
        ], AF, BF, [], 4, 2, [ source ]);
        await expect(it.toArray()).resolves.toHaveLength(1);
        expect(other.queryBindingsSynchronous).toHaveBeenCalledTimes(2);
      }
    });

    it('decodes all variables for filters, also for lookups in other sources', async() => {
      const source = decoder(true);
      const filter = jest.fn((bindings: Bindings) => decoded.has(bindings.get(DF.variable('x'))!));
      const other = <IQuerySource> <any> {
        queryBindingsSynchronous: jest.fn((operation: any) => {
          expect(decoded.has(operation.subject)).toBe(true);
          return answer(operation);
        }),
      };
      const it = createParallelIndexNestedLoop(input('ex:a'), [
        lookup('?x', 'ex:p', '?y', source),
        lookup('?y', 'ex:q', '?z', other),
      ], AF, BF, [[], [ filter ]], 4, 2, [ source ]);
      await expect(it.toArray()).resolves.toHaveLength(1);
      expect(filter).toHaveBeenCalledTimes(2);
      expect(source.decodeTerms).toHaveBeenCalledTimes(2);
    });

    it('decodes all variables of results before producing them', async() => {
      for (const async of [ false, true ]) {
        decoded.clear();
        const source = decoder(async);
        const it = createParallelIndexNestedLoop(input('ex:a'), [
          lookup('?x', 'ex:p', '?y', source),
        ], AF, BF, [], 4, 2, [ source, <IQuerySource> <any> {} ]);
        const results = await it.toArray();
        expect(results).toHaveLength(2);
        expect([ ...decoded ].map(value => value.value).sort()).toEqual([ 'ex:a', 'ex:b', 'ex:c' ]);
      }
    });

    it('fails if results can not be decoded', async() => {
      const source = <IQuerySource> <any> {
        queryBindingsSynchronous: answer,
        decodeTerms: () => Promise.reject(new Error('fails')),
      };
      const it = createParallelIndexNestedLoop(input('ex:a'), [
        lookup('?x', 'ex:p', '?y', source),
      ], AF, BF, [], 4, 2, [ source ]);
      await expect(it.toArray()).rejects.toThrow('fails');
    });

    it('fails if terms that are looked up in other sources can not be decoded', async() => {
      const source = <IQuerySource> <any> { decodeTerms: () => Promise.reject(new Error('fails')) };
      const other = <IQuerySource> <any> { queryBindingsSynchronous: jest.fn(answer) };
      const it = createParallelIndexNestedLoop(input('ex:a'), [
        lookup('?x', 'ex:p', '?y', other),
      ], AF, BF, [], 4, 2, [ source ]);
      await expect(it.toArray()).rejects.toThrow('fails');
      expect(other.queryBindingsSynchronous).not.toHaveBeenCalled();
    });

    it('decodes the bindings before applying filters', async() => {
      for (const async of [ false, true ]) {
        decoded.clear();
        const filter = jest.fn((bindings: Bindings) => decoded.has(bindings.get(DF.variable('x'))!));
        const it = createParallelIndexNestedLoop(input('ex:a', 'ex:b'), [
          lookup('?x', 'ex:p', '?y', syncSource),
        ], AF, BF, [[ filter ]], 4, 2, [ decoder(async) ]);
        await expect(it.toArray()).resolves.toHaveLength(2);
        expect(filter).toHaveBeenCalledTimes(2);
      }
    });

    it('looks up patterns with several variables once per combination of the same terms', async() => {
      const queryBindingsSynchronous = jest.fn(() => []);
      const source = <IQuerySource> <any> { queryBindingsSynchronous };
      const a = DF.namedNode('ex:a');
      const b = DF.namedNode('ex:b');
      const encoded = new Set<RDF.Term>([ b ]);
      const parents = [[ a, b ], [ a, b ], [ a, DF.namedNode('ex:b') ], [ DF.namedNode('ex:a'), b ], [ a, undefined ]]
        .map(([ x, y ]) => BF.bindings(y ?
            [[ DF.variable('x'), x! ], [ DF.variable('y'), y ]] :
            [[ DF.variable('x'), x! ]]));
      const it = createParallelIndexNestedLoop(new ArrayIterator<Bindings>(parents, { autoStart: false }), [
        lookup('?x', '?y', '?z', source),
      ], AF, BF, [], 4, 5, [
        <IQuerySource> <any> { isEncodedTerm: (term: RDF.Term) => encoded.has(term) },
        decoder(false),
      ]);
      await expect(it).toEqualBindingsStream([]);
      // Terms are identified by their values, but encoded terms by their objects
      expect(queryBindingsSynchronous).toHaveBeenCalledTimes(3);
    });
  });
});

describe('decodeBlock', () => {
  const x = DF.variable('x');
  const y = DF.variable('y');
  const block = [
    BF.bindings([[ x, DF.namedNode('ex:a') ], [ y, DF.namedNode('ex:b') ]]),
    BF.bindings([[ x, DF.namedNode('ex:c') ]]),
  ];

  it('decodes the terms of the given variables in all sources', async() => {
    const first = jest.fn(() => undefined);
    const second = jest.fn(async() => {});
    const sources = <IQuerySource[]> <any[]> [{ decodeTerms: first }, { decodeTerms: second }, {}];
    await expect(decodeBlock(block, sources, [ y ])).resolves.toBeUndefined();
    expect((<any> first.mock.calls[0])[0].map((value: RDF.Term) => value.value)).toEqual([ 'ex:b' ]);
    expect((<any> second.mock.calls[0])[0].map((value: RDF.Term) => value.value)).toEqual([ 'ex:b' ]);
  });

  it('decodes all terms without variables', () => {
    const decodeTerms = jest.fn(() => undefined);
    expect(decodeBlock(block, <IQuerySource[]> <any[]> [{ decodeTerms }])).toBeUndefined();
    expect((<any> decodeTerms.mock.calls[0])[0].map((value: RDF.Term) => value.value))
      .toEqual([ 'ex:a', 'ex:b', 'ex:c' ]);
  });

  it('does not decode without terms', () => {
    const decodeTerms = jest.fn(() => undefined);
    expect(decodeBlock(block, <IQuerySource[]> <any[]> [{ decodeTerms }], [ DF.variable('z') ])).toBeUndefined();
    expect(decodeTerms).not.toHaveBeenCalled();
  });
});
