import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IQuerySource } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { BlankNodeScoped } from '@comunica/utils-data-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { QuerySourceSkolemized } from '../lib/QuerySourceSkolemized';
import '@comunica/utils-jest';
import 'jest-rdf';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory();

describe('QuerySourceSkolemized', () => {
  let sourceInner: IQuerySource;
  let source: QuerySourceSkolemized;

  beforeEach(() => {
    sourceInner = {
      getFilterFactor: <any> jest.fn(() => 1),
      getSelectorShape: <any> jest.fn(() => 'SHAPE'),
      queryBindings: <any> jest.fn(() => {
        const it = new ArrayIterator([
          BF.fromRecord({ a: DF.namedNode('a0') }),
          BF.fromRecord({ a: DF.blankNode('a1') }),
          BF.fromRecord({ a: DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.blankNode('a2')) }),
        ], { autoStart: false });
        it.setProperty('metadata', { state: new MetadataValidationState() });
        return it;
      }),
      queryBoolean: <any> jest.fn(async() => true),
      queryQuads: <any> jest.fn(() => {
        const it = new ArrayIterator([
          DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.blankNode('o1')),
          DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.blankNode('o2')),
        ], { autoStart: false });
        it.setProperty('metadata', { state: new MetadataValidationState() });
        return it;
      }),
      queryVoid: <any> jest.fn(),
      toString: <any> jest.fn(() => 'STR'),
      referenceValue: 'REF',
    };
    source = new QuerySourceSkolemized(sourceInner, '0');
  });

  it('should delegate getFilterFactor', async() => {
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    await expect(source.getFilterFactor(context)).resolves.toBe(1);
    expect(sourceInner.getFilterFactor).toHaveBeenCalledWith(context);
  });

  it('should delegate getSelectorShape', async() => {
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    await expect(source.getSelectorShape(context)).resolves.toBe('SHAPE');
    expect(sourceInner.getSelectorShape).toHaveBeenCalledWith(context);
  });

  it('should delegate queryBindings', async() => {
    const op = AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o'));
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const opts: any = {};
    await expect(source.queryBindings(op, context, opts)).toEqualBindingsStream([
      BF.fromRecord({ a: DF.namedNode('a0') }),
      BF.fromRecord({ a: new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')) }),
      BF.fromRecord({ a: DF.quad(
        DF.namedNode('s'),
        DF.namedNode('p'),
        new BlankNodeScoped('bc_0_a2', DF.namedNode('urn:comunica_skolem:source_0:a2')),
      ) }),
    ]);
    expect(sourceInner.queryBindings).toHaveBeenCalledWith(op, context, opts);
  });

  it('should delegate queryBindings with in-scope pattern', async() => {
    const op = AF.createPattern(
      DF.namedNode('s'),
      DF.namedNode('p'),
      new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')),
    );
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const opts: any = {};
    await expect(source.queryBindings(op, context, opts)).toEqualBindingsStream([
      BF.fromRecord({ a: DF.namedNode('a0') }),
      BF.fromRecord({ a: new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')) }),
      BF.fromRecord({ a: DF.quad(
        DF.namedNode('s'),
        DF.namedNode('p'),
        new BlankNodeScoped('bc_0_a2', DF.namedNode('urn:comunica_skolem:source_0:a2')),
      ) }),
    ]);
    expect(sourceInner.queryBindings).toHaveBeenCalledWith(AF.createPattern(
      DF.namedNode('s'),
      DF.namedNode('p'),
      DF.blankNode('a1'),
    ), context, opts);
  });

  it('should delegate queryBindings with in-scope path', async() => {
    const op = AF.createPath(
      DF.namedNode('s'),
      AF.createNps([]),
      new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')),
    );
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const opts: any = {};
    await expect(source.queryBindings(op, context, opts)).toEqualBindingsStream([
      BF.fromRecord({ a: DF.namedNode('a0') }),
      BF.fromRecord({ a: new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')) }),
      BF.fromRecord({ a: DF.quad(
        DF.namedNode('s'),
        DF.namedNode('p'),
        new BlankNodeScoped('bc_0_a2', DF.namedNode('urn:comunica_skolem:source_0:a2')),
      ) }),
    ]);
    expect(sourceInner.queryBindings).toHaveBeenCalledWith(AF.createPath(
      DF.namedNode('s'),
      AF.createNps([]),
      DF.blankNode('a1'),
    ), context, opts);
  });

  it('should delegate queryBindings with non-in-scope pattern', async() => {
    const op = AF.createPattern(
      DF.namedNode('s'),
      DF.namedNode('p'),
      new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_1:a1')),
    );
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const opts: any = {};
    const it = source.queryBindings(op, context, opts);
    await expect(it).toEqualBindingsStream([]);
    await expect(new Promise(resolve => it.getProperty('metadata', resolve))).resolves.toEqual({
      state: expect.any(MetadataValidationState),
      cardinality: { type: 'exact', value: 0 },
      variables: [],
    });
    expect(sourceInner.queryBindings).not.toHaveBeenCalled();
  });

  it('should delegate queryBindings with non-in-scope nested node in pattern', async() => {
    const op = AF.createPattern(
      DF.namedNode('s'),
      DF.namedNode('p'),
      DF.quad(
        DF.namedNode('s'),
        DF.namedNode('p'),
        new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_1:a1')),
      ),
    );
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const opts: any = {};
    const it = source.queryBindings(op, context, opts);
    await expect(it).toEqualBindingsStream([]);
    await expect(new Promise(resolve => it.getProperty('metadata', resolve))).resolves.toEqual({
      state: expect.any(MetadataValidationState),
      cardinality: { type: 'exact', value: 0 },
      variables: [],
    });
    expect(sourceInner.queryBindings).not.toHaveBeenCalled();
  });

  describe('queryBindingsSynchronous', () => {
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const inScope = AF.createPattern(
      DF.namedNode('s'),
      DF.namedNode('p'),
      new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')),
    );

    it('should not handle inner sources without synchronous lookups', () => {
      expect(source.queryBindingsSynchronous(inScope, context)).toBeUndefined();
    });

    it('should not handle inner sources that can not look up the pattern synchronously', () => {
      Object.assign(sourceInner, { queryBindingsSynchronous: jest.fn(() => undefined) });
      expect(source.queryBindingsSynchronous(inScope, context)).toBeUndefined();
    });

    it('should deskolemize the pattern and skolemize the bindings', () => {
      const plain = BF.fromRecord({ a: DF.namedNode('a0') });
      Object.assign(sourceInner, { queryBindingsSynchronous: jest.fn(() => [
        plain,
        BF.fromRecord({ a: DF.blankNode('a1') }),
      ]) });
      const bindings = source.queryBindingsSynchronous(inScope, context)!;
      expect(bindings).toEqualBindingsArray([
        plain,
        BF.fromRecord({ a: new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')) }),
      ]);
      // Bindings without blank nodes are not copied
      expect(bindings[0]).toBe(plain);
      expect(sourceInner.queryBindingsSynchronous).toHaveBeenCalledWith(AF.createPattern(
        DF.namedNode('s'),
        DF.namedNode('p'),
        DF.blankNode('a1'),
      ), context, undefined);
    });

    it('should return no bindings for a pattern that is not in scope', () => {
      Object.assign(sourceInner, { queryBindingsSynchronous: jest.fn() });
      expect(source.queryBindingsSynchronous(AF.createPattern(
        DF.namedNode('s'),
        DF.namedNode('p'),
        new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_1:a1')),
      ), context)).toEqual([]);
      expect(sourceInner.queryBindingsSynchronous).not.toHaveBeenCalled();
    });

    it('should deskolemize operations that are not patterns', () => {
      Object.assign(sourceInner, { queryBindingsSynchronous: jest.fn(() => []) });
      expect(source.queryBindingsSynchronous(AF.createJoin([ inScope ]), context)).toEqual([]);
      expect(sourceInner.queryBindingsSynchronous).toHaveBeenCalledWith(AF.createJoin([ AF.createPattern(
        DF.namedNode('s'),
        DF.namedNode('p'),
        DF.blankNode('a1'),
      ) ]), context, undefined);
    });
  });

  describe('queryBindingsBatch', () => {
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const inScope = AF.createPattern(
      DF.namedNode('s'),
      DF.namedNode('p'),
      new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')),
    );
    const outOfScope = AF.createPattern(
      DF.namedNode('s'),
      DF.namedNode('p'),
      new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_1:a1')),
    );
    const results = (): any[][] => [[ BF.fromRecord({ a: DF.blankNode('a1') }) ]];
    const skolemized = [
      BF.fromRecord({ a: new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')) }),
    ];

    it('should not handle inner sources without batches', () => {
      expect(source.queryBindingsBatch([ inScope ], context)).toBeUndefined();
    });

    it('should not handle operations that the inner source can not look up together', () => {
      Object.assign(sourceInner, { queryBindingsBatch: jest.fn(() => undefined) });
      expect(source.queryBindingsBatch([ inScope ], context)).toBeUndefined();
    });

    it('should deskolemize the operations and skolemize the bindings, without operations out of scope', () => {
      Object.assign(sourceInner, { queryBindingsBatch: jest.fn(results) });
      const batches = source.queryBindingsBatch([ outOfScope, inScope ], context)!;
      expect((<any[]> batches)[0]).toEqual([]);
      expect((<any[]> batches)[1]).toEqualBindingsArray(skolemized);
      expect(sourceInner.queryBindingsBatch).toHaveBeenCalledWith([
        AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.blankNode('a1')),
      ], context, undefined);
    });

    it('should not look up operations that are all out of scope', () => {
      Object.assign(sourceInner, { queryBindingsBatch: jest.fn(results) });
      expect(source.queryBindingsBatch([ outOfScope, outOfScope ], context)).toEqual([[], []]);
      expect(sourceInner.queryBindingsBatch).not.toHaveBeenCalled();
    });

    it('should skolemize bindings once the inner source has loaded them', async() => {
      Object.assign(sourceInner, { queryBindingsBatch: jest.fn(async() => results()) });
      const batches = await source.queryBindingsBatch([ AF.createJoin([ inScope ]) ], context)!;
      expect(batches[0]).toEqualBindingsArray(skolemized);
    });

    it('should pass through operations if the inner source has no blank nodes', () => {
      const plain = AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o'));
      const batches = results();
      Object.assign(sourceInner, { canContainBlankNodes: () => false, queryBindingsBatch: jest.fn(() => batches) });
      expect(source.queryBindingsBatch([ plain ], context)).toBe(batches);
      expect((<any> sourceInner.queryBindingsBatch).mock.calls[0][0][0]).toBe(plain);
    });
  });

  describe('canContainBlankNodes', () => {
    it('should be true for inner sources that do not tell', () => {
      expect(source.canContainBlankNodes()).toBe(true);
    });

    it('should delegate to the inner source', () => {
      Object.assign(sourceInner, { canContainBlankNodes: () => true });
      expect(source.canContainBlankNodes()).toBe(true);
      Object.assign(sourceInner, { canContainBlankNodes: () => false });
      expect(source.canContainBlankNodes()).toBe(false);
    });
  });

  describe('for an inner source without blank nodes', () => {
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const pattern = Object.assign(
      AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o')),
      { metadata: { key: 'value' }},
    );
    let results: any;

    beforeEach(() => {
      results = [ BF.fromRecord({ p: DF.namedNode('p0') }) ];
      Object.assign(sourceInner, {
        canContainBlankNodes: () => false,
        queryBindingsSynchronous: jest.fn(() => results),
      });
    });

    it('should pass a pattern to queryBindings, and return its stream as-is', () => {
      const stream = source.queryBindings(pattern, context, undefined);
      expect(stream).toBe((<any> sourceInner.queryBindings).mock.results[0].value);
      expect((<any> sourceInner.queryBindings).mock.calls[0][0]).toBe(pattern);
    });

    it('should pass a pattern to queryBindingsSynchronous, and return its bindings as-is', () => {
      expect(source.queryBindingsSynchronous(pattern, context)).toBe(results);
      expect((<any> sourceInner.queryBindingsSynchronous).mock.calls[0][0]).toBe(pattern);
    });

    it.each([
      [ 'a blank node', DF.blankNode('o') ],
      [ 'a skolemized named node', DF.namedNode('urn:comunica_skolem:source_0:o') ],
      [ 'a blank node in a quoted triple', DF.quad(DF.namedNode('a'), DF.namedNode('b'), DF.blankNode('c')) ],
    ])('should not pass through patterns with %s', (_, object) => {
      const operation = AF.createPattern(DF.namedNode('s'), DF.variable('p'), object);
      const bindings = source.queryBindingsSynchronous(operation, context);
      expect(bindings).not.toBe(results);
      expect(bindings).toEqualBindingsArray(results);
    });

    it('should still skolemize the results of operations that are not patterns', async() => {
      await expect(source.queryBindings(AF.createJoin([ pattern ]), context, undefined)).toEqualBindingsStream([
        BF.fromRecord({ a: DF.namedNode('a0') }),
        BF.fromRecord({ a: new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')) }),
        BF.fromRecord({ a: DF.quad(
          DF.namedNode('s'),
          DF.namedNode('p'),
          new BlankNodeScoped('bc_0_a2', DF.namedNode('urn:comunica_skolem:source_0:a2')),
        ) }),
      ]);
    });

    it('should still skolemize the results of sources that may contain blank nodes', async() => {
      Object.assign(sourceInner, { canContainBlankNodes: () => true });
      const stream = source.queryBindings(pattern, context, undefined);
      expect(stream).not.toBe((<any> sourceInner.queryBindings).mock.results[0].value);
      await expect(stream.toArray()).resolves.toHaveLength(3);
    });
  });

  it('should delegate queryBoolean', async() => {
    const op: any = {};
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    await expect(source.queryBoolean(op, context)).resolves.toBe(true);
    expect(sourceInner.queryBoolean).toHaveBeenCalledWith(op, context);
  });

  it('should delegate queryQuads', async() => {
    const op = AF.createConstruct(
      AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
      [],
    );
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    await expect(source.queryQuads(op, context).toArray()).resolves.toEqual([
      DF.quad(
        DF.namedNode('s1'),
        DF.namedNode('p1'),
        new BlankNodeScoped('bc_0_o1', DF.namedNode('urn:comunica_skolem:source_0:o1')),
      ),
      DF.quad(
        DF.namedNode('s2'),
        DF.namedNode('p2'),
        new BlankNodeScoped('bc_0_o2', DF.namedNode('urn:comunica_skolem:source_0:o2')),
      ),
    ]);
    expect(sourceInner.queryQuads).toHaveBeenCalledWith(op, context);
  });

  it('should delegate queryQuads with in-scope pattern', async() => {
    const op = AF.createConstruct(
      AF.createPattern(
        DF.namedNode('s'),
        DF.namedNode('p'),
        new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_0:a1')),
      ),
      [],
    );
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    await expect(source.queryQuads(op, context).toArray()).resolves.toEqual([
      DF.quad(
        DF.namedNode('s1'),
        DF.namedNode('p1'),
        new BlankNodeScoped('bc_0_o1', DF.namedNode('urn:comunica_skolem:source_0:o1')),
      ),
      DF.quad(
        DF.namedNode('s2'),
        DF.namedNode('p2'),
        new BlankNodeScoped('bc_0_o2', DF.namedNode('urn:comunica_skolem:source_0:o2')),
      ),
    ]);
    expect(sourceInner.queryQuads).toHaveBeenCalledWith(AF.createConstruct(
      AF.createPattern(
        DF.namedNode('s'),
        DF.namedNode('p'),
        DF.blankNode('a1'),
      ),
      [],
    ), context);
  });

  it('should delegate queryQuads with non-in-scope pattern', async() => {
    const op = AF.createConstruct(
      AF.createPattern(
        DF.namedNode('s'),
        DF.namedNode('p'),
        new BlankNodeScoped('bc_0_a1', DF.namedNode('urn:comunica_skolem:source_1:a1')),
      ),
      [],
    );
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const it = source.queryQuads(op, context);
    await expect(source.queryQuads(op, context).toArray()).resolves.toEqual([]);
    await expect(new Promise(resolve => it.getProperty('metadata', resolve))).resolves.toEqual({
      state: expect.any(MetadataValidationState),
      cardinality: { type: 'exact', value: 0 },
    });
    expect(sourceInner.queryBindings).not.toHaveBeenCalled();
  });

  describe('with encoded terms of the inner source', () => {
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    const encoded = DF.blankNode('encoded');
    const options = { encodedTerms: true };

    beforeEach(() => {
      Object.assign(sourceInner, {
        isEncodedTerm: (term: any) => term === encoded,
        queryBindingsSynchronous: jest.fn(() => []),
        queryBindingsBatch: jest.fn((operations: any[]) => operations.map(() => [])),
        decodeTerms: jest.fn(async() => {}),
      });
    });

    it('should tell which terms are encoded terms of the inner source', () => {
      expect(source.isEncodedTerm(encoded)).toBe(true);
      expect(source.isEncodedTerm(DF.blankNode('encoded'))).toBe(false);
      delete (<any> sourceInner).isEncodedTerm;
      expect(source.isEncodedTerm(encoded)).toBe(false);
    });

    it('should delegate decodeTerms', async() => {
      await expect(source.decodeTerms([ encoded ])).resolves.toBeUndefined();
      expect(sourceInner.decodeTerms).toHaveBeenCalledWith([ encoded ]);
      delete (<any> sourceInner).decodeTerms;
      expect(source.decodeTerms([ encoded ])).toBeUndefined();
    });

    it('should keep encoded terms in patterns, and pass the options', () => {
      const pattern = AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), encoded);
      expect(source.queryBindingsSynchronous(pattern, context, options)).toEqual([]);
      expect(sourceInner.queryBindingsSynchronous).toHaveBeenCalledWith(pattern, context, options);
      expect(source.queryBindingsBatch([ pattern ], context, options)).toEqual([[]]);
      expect(sourceInner.queryBindingsBatch).toHaveBeenCalledWith([ pattern ], context, options);
      source.queryBindings(pattern, context, options);
      expect((<any> sourceInner.queryBindings).mock.calls[0][0]).toEqual(pattern);
    });

    it('should keep the id order of streams for the encoded blank nodes it skolemizes', async() => {
      const other = DF.blankNode('other');
      const ids = new Map([[ encoded, 2 ], [ other, 1 ]]);
      const idOrder = {
        scope: 'dictionary',
        order: [{ term: DF.variable('a'), direction: 'asc' }],
        compare: (left: any, right: any) => ids.get(left)! - ids.get(right)!,
      };
      Object.assign(sourceInner, {
        isEncodedTerm: (term: any) => ids.has(term),
        queryBindings: jest.fn(() => {
          const it = new ArrayIterator([ BF.fromRecord({ a: encoded }) ], { autoStart: false });
          it.setProperty('metadata', { state: new MetadataValidationState(), idOrder });
          return it;
        }),
        queryBindingsSynchronous: jest.fn(() => [ BF.fromRecord({ a: other }) ]),
        queryBindingsBatch: jest.fn(() => [[ BF.fromRecord({ a: other }) ]]),
      });
      source = new QuerySourceSkolemized(sourceInner, '0');
      const pattern = AF.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
      const stream = source.queryBindings(pattern, context, options);
      const metadata: any = await new Promise(resolve => stream.getProperty('metadata', resolve));
      const [ bindings ] = await stream.toArray();
      const [ synchronous ] = source.queryBindingsSynchronous(pattern, context, options)!;
      const [[ batched ]] = <any[][]> source.queryBindingsBatch([ pattern ], context, options);
      expect(metadata.idOrder.scope).not.toBe('dictionary');
      expect(metadata.idOrder.compare(bindings.get('a'), synchronous.get('a'))).toBe(1);
      expect(metadata.idOrder.compare(batched.get('a'), bindings.get('a'))).toBe(-1);
    });

    it('should pass through patterns with encoded terms if the inner source has no blank nodes', async() => {
      Object.assign(sourceInner, { canContainBlankNodes: () => false });
      const pattern = AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), encoded);
      source.queryBindingsSynchronous(pattern, context, options);
      expect((<any> sourceInner.queryBindingsSynchronous).mock.calls[0][0]).toBe(pattern);
      await source.queryBindingsBatch([ pattern ], context, options);
      expect((<any> sourceInner.queryBindingsBatch).mock.calls[0][0][0]).toBe(pattern);
    });
  });

  it('should delegate queryVoid', async() => {
    const op: any = {};
    const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    await source.queryVoid(op, context);
    expect(sourceInner.queryVoid).toHaveBeenCalledWith(op, context);
  });

  it('should delegate referenceValue', async() => {
    expect(source.referenceValue).toBe('REF');
  });

  it('should delegate toString', async() => {
    expect(source.toString()).toBe(`STR(SkolemID:0)`);
    expect(sourceInner.toString).toHaveBeenCalledTimes(1);
  });
});
