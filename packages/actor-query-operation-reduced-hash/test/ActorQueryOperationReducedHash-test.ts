import { ActionContext, Bus } from '@comunica/core';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { getSafeBindings } from '@comunica/utils-query-operation';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationReducedHash } from '..';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);

describe('ActorQueryOperationReducedHash', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorHashBindings: any;
  let cacheSize: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({
          cardinality: { type: 'estimate', value: 5 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        }),
        operated: arg,
        type: 'bindings',
      }),
    };
    mediatorHashBindings = {};
    cacheSize = 20;
  });

  describe('#newReducedHashFilter', () => {
    let actor: ActorQueryOperationReducedHash;

    beforeEach(() => {
      actor = new ActorQueryOperationReducedHash(
        { name: 'actor', bus, mediatorQueryOperation, cacheSize, mediatorHashBindings },
      );
    });
    it('should create a filter', async() => {
      await expect(actor.newHashFilter(new ActionContext(), [ DF.variable('a') ])).resolves.toBeInstanceOf(Function);
    });

    it('should create a filter that is a predicate', async() => {
      const filter = await actor.newHashFilter(new ActionContext(), [ DF.variable('a') ]);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('a') ]]))).toBe(true);
    });

    it('should create a filter that only returns true once for equal objects', async() => {
      const filter = await actor.newHashFilter(new ActionContext(), [ DF.variable('a') ]);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('a') ]]))).toBe(true);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('a') ]]))).toBe(false);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('a') ]]))).toBe(false);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('a') ]]))).toBe(false);

      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(true);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(false);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(false);
      expect(filter(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(false);
    });

    it('should create a filter that distinguishes different terms with the same value', async() => {
      const filter = await actor.newHashFilter(new ActionContext(), [ DF.variable('a') ]);
      const terms = [
        DF.literal('1'),
        DF.literal('1', 'en'),
        DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')),
        DF.namedNode('1'),
        DF.blankNode('1'),
      ];
      const solutions = terms.map(term => BF.bindings([[ DF.variable('a'), term ]]));
      expect([ ...solutions, ...solutions ].filter(filter)).toEqual(solutions);
    });

    it('should create a filters that are independent', async() => {
      const filter1 = await actor.newHashFilter(new ActionContext(), [ DF.variable('a') ]);
      const filter2 = await actor.newHashFilter(new ActionContext(), [ DF.variable('a') ]);
      const filter3 = await actor.newHashFilter(new ActionContext(), [ DF.variable('a') ]);
      expect(filter1(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(true);
      expect(filter1(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(false);

      expect(filter2(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(true);
      expect(filter2(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(false);

      expect(filter3(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(true);
      expect(filter3(BF.bindings([[ DF.variable('a'), DF.literal('b') ]]))).toBe(false);
    });
  });

  describe('An ActorQueryOperationReducedHash instance', () => {
    let actor: ActorQueryOperationReducedHash;

    beforeEach(() => {
      actor = new ActorQueryOperationReducedHash(
        { name: 'actor', bus, mediatorQueryOperation, mediatorHashBindings, cacheSize },
      );
    });

    it('should test on reduced', async() => {
      const op: any = { operation: { type: 'reduced' }};
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should not test on non-reduced', async() => {
      const op: any = { operation: { type: 'some-other-type' }};
      await expect(actor.test(op)).resolves.toFailTest(`Actor actor only supports reduced operations, but got some-other-type`);
    });

    it('should run', async() => {
      const op: any = { operation: { type: 'reduced' }, context: new ActionContext() };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 5 },
        variables: [{ variable: DF.variable('a'), canBeUndef: false }],
      });
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
      ]);
    });
  });
});

describe('Smaller cache than number of queries', () => {
  let actor: ActorQueryOperationReducedHash;
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorHashBindings: any;
  let cacheSize: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    cacheSize = 1;
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({
          cardinality: { type: 'estimate', value: 7 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        }),
        operated: arg,
        type: 'bindings',
      }),
    };
    mediatorHashBindings = {};
    actor = new ActorQueryOperationReducedHash(
      { name: 'actor', bus, mediatorQueryOperation, mediatorHashBindings, cacheSize },
    );
  });
  it('should run', async() => {
    const op: any = { operation: { type: 'reduced' }, context: new ActionContext() };
    const output = getSafeBindings(await actor.run(op, undefined));
    await expect(output.metadata()).resolves.toEqual({
      cardinality: { type: 'estimate', value: 7 },
      variables: [{ variable: DF.variable('a'), canBeUndef: false }],
    });
    expect(output.type).toBe('bindings');
    await expect(output.bindingsStream).toEqualBindingsStream([
      BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
      BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
      BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
      BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
    ]);
  });
});
