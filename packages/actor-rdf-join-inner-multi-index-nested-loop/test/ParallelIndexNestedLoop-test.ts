import type { Bindings, IQuerySource } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, TransformIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import type { IIndexNestedLoopLookup } from '../lib/IndexNestedLoopIterator';
import { createParallelIndexNestedLoop } from '../lib/ParallelIndexNestedLoop';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const BF = new BindingsFactory(DF);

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
  const lookup = (subject: string, predicate: string, object: string, source: IQuerySource):
  IIndexNestedLoopLookup => ({
    operation: AF.createPattern(
      subject.startsWith('?') ? DF.variable(subject.slice(1)) : DF.namedNode(subject),
      DF.namedNode(predicate),
      DF.variable(object.slice(1)),
    ),
    source,
    context,
  });
  const input = (...values: string[]): AsyncIterator<Bindings> => new ArrayIterator<Bindings>(
    values.map(value => BF.bindings([[ DF.variable('x'), DF.namedNode(value) ]])),
    { autoStart: false },
  );
  const tick = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('joins every input binding with consecutive lookups', async() => {
    const it = createParallelIndexNestedLoop(input('ex:a'), [
      lookup('?x', 'ex:p', '?y', asyncSource),
      lookup('?y', 'ex:q', '?z', syncSource),
    ], AF, BF, [], 4);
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
    ], AF, BF, filters, 4);
    await expect(it).toEqualBindingsStream([]);
    expect(syncSource.queryBindingsSynchronous).toHaveBeenCalledTimes(1);
  });

  it('drops results that conflict with the binding they were looked up for', async() => {
    const source = <IQuerySource> <any> {
      queryBindings: () => new ArrayIterator([
        BF.bindings([[ DF.variable('x'), DF.namedNode('ex:other') ]]),
        BF.bindings([[ DF.variable('y'), DF.namedNode('ex:b') ]]),
      ], { autoStart: false }),
    };
    const it = createParallelIndexNestedLoop(input('ex:a'), [ lookup('?x', 'ex:p', '?y', source) ], AF, BF, [], 4);
    await expect(it).toEqualBindingsStream([
      BF.bindings([
        [ DF.variable('x'), DF.namedNode('ex:a') ],
        [ DF.variable('y'), DF.namedNode('ex:b') ],
      ]),
    ]);
  });

  it('binds operations other than patterns', async() => {
    const queryBindingsSynchronous = jest.fn(() => []);
    const source = <IQuerySource> <any> { queryBindingsSynchronous };
    const operation = AF.createJoin([ lookup('?x', 'ex:p', '?y', source).operation ]);
    const it = createParallelIndexNestedLoop(input('ex:a'), [{ operation, source, context }], AF, BF, [], 4);
    await expect(it).toEqualBindingsStream([]);
    const bound = (<any> queryBindingsSynchronous.mock.calls[0])[0];
    expect(bound.type).toBe('join');
    expect(bound.input[0].subject).toEqual(DF.namedNode('ex:a'));
  });

  it('keeps at most the given number of lookups in flight', async() => {
    const pending: (() => void)[] = [];
    const source = <IQuerySource> <any> {
      queryBindings: jest.fn(() => new TransformIterator<Bindings>(
        new Promise(resolve => pending.push(() => resolve(new ArrayIterator<Bindings>([], { autoStart: false })))),
        { autoStart: false },
      )),
    };
    const it = createParallelIndexNestedLoop(
      input('ex:a', 'ex:b', 'ex:c', 'ex:d'),
      [ lookup('?x', 'ex:p', '?y', source) ],
      AF,
      BF,
      [],
      2,
    );
    const results = it.toArray();
    await tick();
    expect(source.queryBindings).toHaveBeenCalledTimes(2);
    while (pending.length > 0) {
      pending.shift()!();
      await tick();
    }
    await expect(results).resolves.toEqual([]);
    expect(source.queryBindings).toHaveBeenCalledTimes(4);
  });
});
