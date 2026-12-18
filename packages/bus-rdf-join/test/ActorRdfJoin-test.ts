import type { IActionRdfJoinSelectivity, IActorRdfJoinSelectivityOutput } from '@comunica/bus-rdf-join-selectivity';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { Actor, IActorTest, Mediator, TestResult } from '@comunica/core';
import { passTestWithSideData, ActionContext, Bus } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type { IPhysicalQueryPlanLogger, IPhysicalQueryPlanNode, MetadataVariable } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator, BufferedIterator, MultiTransformIterator, SingletonIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import type { IActionRdfJoin, IActorRdfJoinTestSideData } from '../lib/ActorRdfJoin';
import '@comunica/utils-jest';
import { ActorRdfJoin } from '../lib/ActorRdfJoin';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const BF = new BindingsFactory(DF);

// Dummy class to test instance of abstract class
class Dummy extends ActorRdfJoin {
  // Just here to have a valid dummy class
  public constructor(
    mediatorJoinSelectivity: Mediator<
    Actor<IActionRdfJoinSelectivity, IActorTest, IActorRdfJoinSelectivityOutput, undefined>,
    IActionRdfJoinSelectivity,
IActorTest,
IActorRdfJoinSelectivityOutput
>,
    limitEntries?: number,
    limitEntriesMin?: boolean,
    canHandleUndefs?: boolean,
    pushesBindingsToSource?: boolean,
    canHandleExpression?: boolean,
  ) {
    super(
      { name: 'name', bus: new Bus({ name: 'bus' }), mediatorJoinSelectivity },
      {
        logicalType: 'inner',
        physicalName: 'PHYSICAL',
        limitEntries,
        limitEntriesMin,
        canHandleUndefs,
        pushesBindingsToSource,
        canHandleExpression,
      },
    );
  }

  public async getOutput(action: IActionRdfJoin) {
    const bufferedIterator = new BufferedIterator({ autoStart: false });
    (<any> bufferedIterator)._read = (count: number, done: any) => {
      (<any> bufferedIterator)._push(BF.fromRecord({ a: DF.namedNode('a') }));
      bufferedIterator.close();
      done();
    };
    const result = <any> {
      dummy: 'dummy',
      bindingsStream: new MultiTransformIterator(
        bufferedIterator,
        {
          multiTransform: bindings => new SingletonIterator(bindings),
          autoStart: false,
        },
      ),
    };

    result.metadata = async() => this.constructResultMetadata(
      action.entries,
      await Dummy.getMetadatas(action.entries),
      action.context,
    );

    return { result, physicalPlanMetadata: { meta: true }};
  }

  protected getJoinCoefficients(): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinTestSideData>> {
    return Promise.resolve(passTestWithSideData({
      iterations: 5,
      persistedItems: 2,
      blockingItems: 3,
      requestTime: 10,
    }, { metadatas: []}));
  }
}

describe('ActorRdfJoin', () => {
  let action: IActionRdfJoin;
  let mediatorJoinSelectivity: Mediator<
  Actor<IActionRdfJoinSelectivity, IActorTest, IActorRdfJoinSelectivityOutput, undefined>,
  IActionRdfJoinSelectivity,
IActorTest,
IActorRdfJoinSelectivityOutput
>;
  let variables0: MetadataVariable[];
  let variables1: MetadataVariable[];

  beforeEach(() => {
    mediatorJoinSelectivity = <any> {
      mediate: async() => ({ selectivity: 0.8 }),
    };
    variables0 = [
      { variable: DF.variable('a'), canBeUndef: false },
    ];
    variables1 = [
      { variable: DF.variable('a'), canBeUndef: false },
    ];
    action = {
      type: 'inner',
      entries: [
        {
          output: {
            bindingsStream: <any>null,
            type: 'bindings',
            metadata: async() => ({
              state: new MetadataValidationState(),
              cardinality: { type: 'estimate', value: 10 },
              variables: variables0,
            }),
          },
          operation: <any>{},
        },
        {
          output: {
            bindingsStream: <any>null,
            type: 'bindings',
            metadata: async() => ({
              state: new MetadataValidationState(),
              cardinality: { type: 'estimate', value: 5 },
              variables: variables1,
            }),
          },
          operation: <any>{},
        },
      ],
      context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
    };
  });

  describe('hasSharedVariable', () => {
    const metadata = (...names: string[]): any => ({
      variables: names.map(name => ({ variable: DF.variable(name), canBeUndef: false })),
    });

    it('should be false without shared variables', () => {
      expect(ActorRdfJoin.hasSharedVariable([ metadata('a', 'b'), metadata('c'), metadata() ])).toBe(false);
    });

    it('should be true for a variable of two of the entries', () => {
      expect(ActorRdfJoin.hasSharedVariable([ metadata('a'), metadata('b'), metadata('c', 'a') ])).toBe(true);
    });

    it('should be false for a variable an entry never binds', () => {
      const neverBound = { variables: [{ variable: DF.variable('a'), canBeUndef: true, termTypes: []}]};
      expect(ActorRdfJoin.hasSharedVariable([ metadata('a'), <any> neverBound ])).toBe(false);
    });
  });

  describe('overlappingVariables', () => {
    it('should leave out variables that an entry never binds', () => {
      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: true, termTypes: []},
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
      ])).toEqual([{ variable: DF.variable('b'), canBeUndef: false }]);
    });

    it('should return an empty array if there is no overlap', () => {
      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
      ])).toEqual([]);
      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('c'), canBeUndef: false },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([]);
    });

    it('should return a correct array if there is overlap', () => {
      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
      ]);

      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
      ]);

      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('c'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('b'), canBeUndef: false },
      ]);
    });

    it('should return a correct array if there is overlap even if canBeUndef unequal', () => {
      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: true },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: true },
      ]);
      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: true },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: true },
      ]);

      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: true },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: true },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: true },
        { variable: DF.variable('b'), canBeUndef: true },
      ]);

      expect(ActorRdfJoin.overlappingVariables([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('c'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: true },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('b'), canBeUndef: true },
      ]);
    });
  });

  describe('joinVariables', () => {
    it('should join variables', () => {
      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
      ])).toEqual([]);

      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('c'), canBeUndef: false },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
        { variable: DF.variable('c'), canBeUndef: false },
        { variable: DF.variable('d'), canBeUndef: false },
      ]);
    });

    it('should deduplicate the result', () => {
      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('b'), canBeUndef: false },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
        { variable: DF.variable('d'), canBeUndef: false },
      ]);

      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('b'), canBeUndef: false },
            { variable: DF.variable('a'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
      ]);
    });

    it('should deduplicate the result, certainly binding variables any entry certainly binds', () => {
      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: true },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('b'), canBeUndef: false },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
        { variable: DF.variable('d'), canBeUndef: false },
      ]);

      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('b'), canBeUndef: true },
            { variable: DF.variable('d'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
        { variable: DF.variable('d'), canBeUndef: false },
      ]);

      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: true },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('b'), canBeUndef: true },
            { variable: DF.variable('a'), canBeUndef: false },
          ],
        },
      ])).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
      ]);
    });

    it('should join as optional', () => {
      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
      ], true)).toEqual([]);

      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [
            { variable: DF.variable('b'), canBeUndef: false },
            { variable: DF.variable('c'), canBeUndef: false },
          ],
        },
      ], true)).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: false },
        { variable: DF.variable('c'), canBeUndef: true },
      ]);
    });

    it('should join as optional, taking whether shared variables can be undefined from the left entry', () => {
      expect(ActorRdfJoin.joinVariables(DF, [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: true },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: true },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
      ], true)).toEqual([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: true },
      ]);
    });
  });

  describe('joinBindings', () => {
    it('should return for no bindings', () => {
      expect(ActorRdfJoin.joinBindings()).toBeNull();
    });

    it('should return for one binding', () => {
      const single = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
      ]);
      expect(ActorRdfJoin.joinBindings(single)?.equals(single)).toBeTruthy();
    });

    it('should return the right binding if the left is empty', () => {
      const left = BF.bindings();
      const right = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
      ]);
      expect(ActorRdfJoin.joinBindings(left, right)?.equals(right)).toBeTruthy();
    });

    it('should return the left binding if the right is empty', () => {
      const left = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
      ]);
      const right = BF.bindings();
      expect(ActorRdfJoin.joinBindings(left, right)?.equals(left)).toBeTruthy();
    });

    it('should join 2 bindings with no overlapping variables', () => {
      const left = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
      ]);
      const right = BF.bindings([
        [ DF.variable('v'), DF.literal('d') ],
        [ DF.variable('w'), DF.literal('e') ],
      ]);
      const result = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
        [ DF.variable('v'), DF.literal('d') ],
        [ DF.variable('w'), DF.literal('e') ],
      ]);
      expect(ActorRdfJoin.joinBindings(left, right)?.equals(result)).toBeTruthy();
    });

    it('should join 2 bindings with overlapping variables', () => {
      const left = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
      ]);
      const right = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('w'), DF.literal('e') ],
      ]);
      const result = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
        [ DF.variable('w'), DF.literal('e') ],
      ]);
      expect(ActorRdfJoin.joinBindings(left, right)?.equals(result)).toBeTruthy();
    });

    it('should not join bindings with conflicting mappings', () => {
      const left = BF.bindings([
        [ DF.variable('x'), DF.literal('a') ],
        [ DF.variable('y'), DF.literal('b') ],
      ]);
      const right = BF.bindings([
        [ DF.variable('x'), DF.literal('b') ],
        [ DF.variable('w'), DF.literal('e') ],
      ]);
      expect(ActorRdfJoin.joinBindings(left, right)).toBeNull();
    });
  });

  describe('getCardinality', () => {
    it('should handle 0 metadata', () => {
      expect(ActorRdfJoin.getCardinality(<any>{ cardinality: { type: 'exact', value: 0 }}))
        .toEqual({ type: 'exact', value: 0 });
    });

    it('should handle 5 metadata', () => {
      expect(ActorRdfJoin.getCardinality(<any>{ cardinality: { type: 'exact', value: 5 }}))
        .toEqual({ type: 'exact', value: 5 });
    });
  });

  describe('getMetadatas', () => {
    it('should handle no entries', async() => {
      await expect(ActorRdfJoin.getMetadatas([])).resolves.toEqual([]);
    });

    it('should handle entries', async() => {
      await expect(ActorRdfJoin.getMetadatas(action.entries)).resolves.toMatchObject([
        { cardinality: { type: 'estimate', value: 10 }, variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]},
        { cardinality: { type: 'estimate', value: 5 }, variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]},
      ]);
    });
  });

  describe('getRequestInitialTimes', () => {
    it('should calculate initial request times', async() => {
      expect(ActorRdfJoin.getRequestInitialTimes([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          pageSize: 10,
          requestTime: 10,

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          pageSize: 10,

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          requestTime: 10,

          variables: [],
        },
      ])).toEqual([
        0,
        0,
        0,
        10,
      ]);
    });
  });

  describe('getRequestItemTimes', () => {
    it('should calculate item request times', async() => {
      expect(ActorRdfJoin.getRequestItemTimes([
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          pageSize: 10,
          requestTime: 10,

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          pageSize: 10,

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          requestTime: 10,

          variables: [],
        },
      ])).toEqual([
        1,
        0,
        0,
        0,
      ]);
    });
  });

  describe('getRequestItemsTime', () => {
    it('should multiply the number of items by their time', () => {
      expect(ActorRdfJoin.getRequestItemsTime(10, 2)).toBe(20);
    });

    it('should be infinite for an unknown number of items that take time', () => {
      expect(ActorRdfJoin.getRequestItemsTime(Number.POSITIVE_INFINITY, 2)).toBe(Number.POSITIVE_INFINITY);
    });

    it('should be zero for an unknown number of items that take no time', () => {
      expect(ActorRdfJoin.getRequestItemsTime(Number.POSITIVE_INFINITY, 0)).toBe(0);
    });
  });

  describe('getSharedVariableJoinCardinality', () => {
    function meta(value: number, ...names: string[]) {
      return {
        state: new MetadataValidationState(),
        cardinality: { type: <const> 'estimate', value },
        variables: names.map(name => ({ variable: DF.variable(name), canBeUndef: false })),
      };
    }

    it('should be undefined without shared variables', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([ meta(10, 'a'), meta(5, 'b') ]))
        .toBeUndefined();
    });

    it('should be undefined without variables', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([ meta(10), meta(5) ]))
        .toBeUndefined();
    });

    it('should be the smallest cardinality for two entries sharing a variable', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([ meta(10, 'a'), meta(5, 'a') ]))
        .toBe(5);
    });

    it('should divide by the largest cardinality once per additional entry sharing a variable', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([ meta(10, 'a'), meta(5, 'a'), meta(4, 'a') ]))
        .toBe(2);
    });

    it('should divide by the most selective shared variable only', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([ meta(10, 'a', 'b'), meta(5, 'a', 'b') ]))
        .toBe(5);
    });

    it('should be undefined for entries that only share a variable one never binds', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([
        meta(10, 'a'),
        { ...meta(5, 'a'), variables: [{ variable: DF.variable('a'), canBeUndef: true, termTypes: []}]},
      ])).toBeUndefined();
    });

    it('should keep the cross product of entries that share nothing with the others', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([ meta(10, 'a'), meta(5, 'a'), meta(3, 'b') ]))
        .toBe(15);
    });

    it('should be the known cardinality for a known and an unknown entry sharing a variable', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([ meta(6, 'a'), meta(Number.POSITIVE_INFINITY, 'a') ]))
        .toBe(6);
    });

    it('should be infinite for two unknown entries sharing a variable', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([
        meta(Number.POSITIVE_INFINITY, 'a'),
        meta(Number.POSITIVE_INFINITY, 'a'),
      ])).toBe(Number.POSITIVE_INFINITY);
    });

    it('should divide by an unknown cardinality as by a very large one', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([
        meta(10, 'a'),
        meta(5, 'a'),
        meta(Number.POSITIVE_INFINITY, 'a'),
      ])).toBe(50 / 2 ** 50);
    });

    it('should be infinite for an unknown entry with known distinct values', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([
        { ...meta(6, 'a'), variables: [{ variable: DF.variable('a'), canBeUndef: false, distinctValues: 3 }]},
        {
          ...meta(Number.POSITIVE_INFINITY, 'a'),
          variables: [{ variable: DF.variable('a'), canBeUndef: false, distinctValues: 100 }],
        },
      ])).toBe(Number.POSITIVE_INFINITY);
    });

    it('should treat unknown distinct values as larger than known ones', () => {
      expect(ActorRdfJoin.getSharedVariableJoinCardinality([
        { ...meta(6, 'a'), variables: [{ variable: DF.variable('a'), canBeUndef: false, distinctValues: 3 }]},
        {
          ...meta(Number.POSITIVE_INFINITY, 'a'),
          variables: [{ variable: DF.variable('a'), canBeUndef: false, distinctValues: Number.POSITIVE_INFINITY }],
        },
      ])).toBe(6);
    });
  });

  describe('constructResultMetadata', () => {
    let instance: Dummy;

    beforeEach(() => {
      instance = new Dummy(mediatorJoinSelectivity);
    });

    it('should return partial metadata if it is fully valid', async() => {
      const state = new MetadataValidationState();
      await expect(instance.constructResultMetadata([], [], action.context, {
        state,
        cardinality: { type: 'estimate', value: 10 },

        pageSize: 100,
      })).resolves.toEqual({
        state,
        cardinality: { type: 'estimate', value: 10 },

        pageSize: 100,
        variables: [],
      });
    });

    it('should return not use empty partial metadata', async() => {
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 2 },
          variables: [{ variable: DF.variable('a'), canBeUndef: true }],
        },
      ], action.context, {})).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 2 },
        variables: [{ variable: DF.variable('a'), canBeUndef: false }],
      });
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },
          variables: [{ variable: DF.variable('a'), canBeUndef: true }],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 2 },
          variables: [{ variable: DF.variable('a'), canBeUndef: true }],
        },
      ], action.context, {})).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 2 },
        variables: [{ variable: DF.variable('a'), canBeUndef: true }],
      });
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 2 },

          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
      ], action.context, {})).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 2 },

        variables: [{ variable: DF.variable('a'), canBeUndef: false }],
      });
    });

    it('should combine exact cardinalities into an estimate, as the selectivity is estimated', async() => {
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 2 },
          variables: [],
        },
      ], action.context, {})).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 20 * 0.8 },
        variables: [],
      });
    });

    it('should keep exact cardinalities of a cross product with a selectivity of 1', async() => {
      (<any> instance).mediatorJoinSelectivity = { mediate: async() => ({ selectivity: 1 }) };
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 10 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 2 },
          variables: [{ variable: DF.variable('b'), canBeUndef: false }],
        },
      ], action.context, {})).resolves.toMatchObject({
        cardinality: { type: 'exact', value: 20 },
      });
    });

    it('should estimate cardinalities of entries with a shared variable with a selectivity of 1', async() => {
      (<any> instance).mediatorJoinSelectivity = { mediate: async() => ({ selectivity: 1 }) };
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 10 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 2 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
      ], action.context, {})).resolves.toMatchObject({
        cardinality: { type: 'estimate' },
      });
    });

    it('should combine exact and estimate cardinalities', async() => {
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 2 },
          variables: [],
        },
      ], action.context, {})).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 20 * 0.8 },
        variables: [],
      });
    });

    it('should only set the cardinality to 0 if an entry\'s cardinality is 0', async() => {
      expect((await instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: Number.MIN_VALUE },
          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: Number.MIN_VALUE },
          variables: [],
        },
      ], action.context, {})).cardinality.value).not.toBe(0);
      expect((await instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: Number.MIN_VALUE },
          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 0 },
          variables: [],
        },
      ], action.context, {})).cardinality.value).toBe(0);
      expect((await instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: Number.MIN_VALUE },
          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 0 },
          variables: [],
        },
      ], action.context, {}, true)).cardinality.value).toBe(1 * 0.8);
    });

    it('should join variables', async() => {
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 10 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
          ],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 2 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: true },
          ],
        },
      ], action.context, {})).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 2 },
        variables: [
          { variable: DF.variable('a'), canBeUndef: false },
          { variable: DF.variable('b'), canBeUndef: true },
        ],
      });
    });

    it('should cap optional cardinalities by their shared variables', async() => {
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 2 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 1000 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
      ], action.context, {}, true)).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 2 },
        variables: [
          { variable: DF.variable('a'), canBeUndef: false },
          { variable: DF.variable('b'), canBeUndef: true },
        ],
      });
    });

    it('should not cap optional cardinalities below the first entry', async() => {
      await expect(instance.constructResultMetadata([], [
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 10 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 2 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        },
      ], action.context, {}, true)).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 10 },
        variables: [
          { variable: DF.variable('a'), canBeUndef: false },
          { variable: DF.variable('b'), canBeUndef: true },
        ],
      });
    });

    it('should handle metadata invalidation', async() => {
      const state1 = new MetadataValidationState();
      const metadataOut = await instance.constructResultMetadata([], [
        {
          state: state1,
          cardinality: { type: 'estimate', value: 10 },

          variables: [],
        },
        {
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: 2 },

          variables: [],
        },
      ], action.context, {});
      expect(metadataOut.state.valid).toBeTruthy();

      const invalidateLister = jest.fn();
      metadataOut.state.addInvalidateListener(invalidateLister);
      expect(invalidateLister).not.toHaveBeenCalled();

      // After invoking this, we expect the returned metadata to also be invalidated
      state1.invalidate();
      expect(metadataOut.state.valid).toBeFalsy();
      expect(invalidateLister).toHaveBeenCalledTimes(1);
    });
  });

  describe('test', () => {
    let instance: Dummy;

    beforeEach(() => {
      instance = new Dummy(mediatorJoinSelectivity);
    });

    it('should reject if the logical type does not match', async() => {
      action.type = 'optional';
      await expect(instance.test(action)).resolves.toFailTest(`name can only handle logical joins of type 'inner', while 'optional' was given.`);
    });

    it('should reject if there are 0 entries', async() => {
      action.entries = [];
      await expect(instance.test(action)).resolves.toFailTest('name requires at least two join entries.');
    });

    it('should reject if there is 1 entry', async() => {
      action.entries = [ action.entries[0] ];
      await expect(instance.test(action)).resolves.toFailTest('name requires at least two join entries.');
    });

    it('should reject if there are too many entries', async() => {
      action.entries.push(<any> { bindings: { type: 'bindings' }});
      instance = new Dummy(mediatorJoinSelectivity, 2);
      await expect(instance.test(action)).resolves.toFailTest(`name requires 2 join entries at most. The input contained 3.`);
    });

    it('should reject if there are too few entries', async() => {
      instance = new Dummy(mediatorJoinSelectivity, 3, true);
      await expect(instance.test(action)).resolves.toFailTest(`name requires 3 join entries at least. The input contained 2.`);
    });

    it('should throw an error if an entry has an incorrect type', async() => {
      action.entries.push(<any> { output: { type: 'invalid' }});
      action.entries.push(<any> { output: { type: 'invalid' }});
      instance = new Dummy(mediatorJoinSelectivity, 99);
      await expect(instance.test(action)).resolves.toFailTest(`Invalid type of a join entry: Expected 'bindings' but got 'invalid'`);
    });

    it('should throw an error if an entry has operationRequired', async() => {
      action.entries[1].operationRequired = true;
      instance = new Dummy(mediatorJoinSelectivity, 99);
      await expect(instance.test(action)).resolves.toFailTest(`name does not work with operationRequired.`);
    });

    it('should throw an error if the metadata of an entry requests operationRequired', async() => {
      action.entries[1].output.metadata = async() => ({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },
        variables: variables1,
        operationRequired: true,
      });
      instance = new Dummy(mediatorJoinSelectivity, 99);
      await expect(instance.test(action)).resolves.toFailTest(`name does not work with operationRequired.`);
    });

    it('should throw an error if the action has an expression', async() => {
      instance = new Dummy(mediatorJoinSelectivity, 99);
      await expect(instance.test({ ...action, expression: <any> {}}))
        .resolves.toFailTest(`name can not handle join expressions.`);
    });

    it('should not throw an error if the action has an expression that can be handled', async() => {
      instance = new Dummy(mediatorJoinSelectivity, 99, undefined, undefined, undefined, true);
      await expect(instance.test({ ...action, expression: <any> {}})).resolves.toPassTest(expect.anything());
    });

    it('should throw an error if bindings are pushed into the target of a SERVICE SILENT clause', async() => {
      action.entries[1].operation = assignOperationSource(AF.createNop(), <any> {
        source: {},
        context: new ActionContext({ [KeysQueryOperation.silent.name]: true }),
      });
      instance = new Dummy(mediatorJoinSelectivity, 99, false, false, true);
      await expect(instance.test(action)).resolves
        .toFailTest(`name can not push bindings into the target of a SERVICE SILENT clause.`);
    });

    it('should not throw an error if bindings are not pushed into a source', async() => {
      action.entries[1].operation = assignOperationSource(AF.createNop(), <any> {
        source: {},
        context: new ActionContext({ [KeysQueryOperation.silent.name]: true }),
      });
      instance = new Dummy(mediatorJoinSelectivity, 99);
      await expect(instance.test(action)).resolves.toPassTest(expect.anything());
    });

    it('should return a value if both metadata objects are present', async() => {
      action.entries[0].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [],
      });
      action.entries[1].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [],
      });
      await expect(instance.test(action))
        .resolves.toPassTest({ iterations: 5, persistedItems: 2, blockingItems: 3, requestTime: 10 });
    });

    it('should fail on undefs in left stream', async() => {
      action.entries[0].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [{ variable: DF.variable('a'), canBeUndef: true }],
      });
      await expect(instance.test(action)).resolves.toFailTest('Actor name can not join streams containing undefs');
    });

    it('should fail on undefs in right stream', async() => {
      action.entries[1].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [{ variable: DF.variable('a'), canBeUndef: true }],
      });
      await expect(instance.test(action)).resolves.toFailTest('Actor name can not join streams containing undefs');
    });

    it('should fail on undefs in left and right stream', async() => {
      action.entries[0].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [{ variable: DF.variable('a'), canBeUndef: true }],
      });
      action.entries[1].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [{ variable: DF.variable('a'), canBeUndef: true }],
      });
      await expect(instance.test(action)).resolves.toFailTest('Actor name can not join streams containing undefs');
    });
  });

  describe('test with undefs', () => {
    const instance = new Dummy(mediatorJoinSelectivity, undefined, undefined, true);

    it('should handle undefs in left stream', async() => {
      action.entries[0].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [],
      });
      await expect(instance.test(action)).resolves
        .toPassTest({
          iterations: 5,
          persistedItems: 2,
          blockingItems: 3,
          requestTime: 10,
        });
    });

    it('should handle undefs in right stream', async() => {
      action.entries[1].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [],
      });
      await expect(instance.test(action)).resolves
        .toPassTest({
          iterations: 5,
          persistedItems: 2,
          blockingItems: 3,
          requestTime: 10,
        });
    });

    it('should handle undefs in left and right stream', async() => {
      action.entries[0].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [],
      });
      action.entries[1].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },

        variables: [],
      });
      await expect(instance.test(action)).resolves
        .toPassTest({
          iterations: 5,
          persistedItems: 2,
          blockingItems: 3,
          requestTime: 10,
        });
    });
  });

  describe('run', () => {
    let instance: Dummy;

    beforeEach(() => {
      instance = new Dummy(mediatorJoinSelectivity);
    });

    it('calls getOutput if there are 2+ entries', async() => {
      const runOutput = await instance.run(action, undefined!);
      const innerOutput = (await instance.getOutput(action)).result;
      expect((<any> runOutput).dummy).toEqual(innerOutput.dummy);
      await expect(runOutput.metadata()).resolves.toEqual({
        ...await innerOutput.metadata(),
        state: expect.any(MetadataValidationState),
      });
    });

    describe('for a join with an expression', () => {
      function mockOutput(cardinality: RDF.QueryResultCardinality): void {
        jest.spyOn(instance, 'getOutput').mockResolvedValue(<any> {
          result: {
            type: 'bindings',
            bindingsStream: new ArrayIterator([], { autoStart: false }),
            metadata: async() => ({ state: new MetadataValidationState(), cardinality, variables: []}),
          },
        });
      }

      it('marks an exact cardinality as an estimate', async() => {
        mockOutput({ type: 'exact', value: 6 });
        const result = await instance.run({ ...action, expression: <any> {}}, undefined!);
        await expect(result.metadata()).resolves.toMatchObject({ cardinality: { type: 'estimate', value: 6 }});
      });

      it('keeps an exact cardinality of zero', async() => {
        mockOutput({ type: 'exact', value: 0 });
        const result = await instance.run({ ...action, expression: <any> {}}, undefined!);
        await expect(result.metadata()).resolves.toMatchObject({ cardinality: { type: 'exact', value: 0 }});
      });

      it('keeps an exact cardinality without an expression', async() => {
        mockOutput({ type: 'exact', value: 6 });
        const result = await instance.run(action, undefined!);
        await expect(result.metadata()).resolves.toMatchObject({ cardinality: { type: 'exact', value: 6 }});
      });
    });

    it('calculates cardinality if metadata is supplied', async() => {
      action.entries[0].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 5 },
        variables: [{ variable: DF.variable('a'), canBeUndef: true }],
      });
      action.entries[1].output.metadata = () => Promise.resolve({
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: 10 },
        variables: [{ variable: DF.variable('a'), canBeUndef: true }],
      });
      await instance.run(action, undefined!).then(async(result: any) => {
        return await expect(result.metadata()).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 5 },
          variables: [{ variable: DF.variable('a'), canBeUndef: true }],
        });
      });
    });

    it('invokes the physicalQueryPlanLogger', async() => {
      const parentNode: IPhysicalQueryPlanNode = <any> { id: 'parent' };
      const entryNodes = action.entries.map(() => (<IPhysicalQueryPlanNode> {
        appendMetadata: jest.fn(),
        adoptInput: jest.fn(),
        setOutput: jest.fn(),
      }));
      const planNode: IPhysicalQueryPlanNode = {
        appendMetadata: jest.fn(),
        adoptInput: jest.fn(),
        setOutput: jest.fn(),
      };
      const logger: IPhysicalQueryPlanLogger = {
        logOperation: jest.fn().mockReturnValue(planNode),
        finalize: jest.fn(),
        getNodeForOutput: jest.fn(output => entryNodes[action.entries.findIndex(e => e.output === output)]),
        toJson: jest.fn(),
      };
      action.context = new ActionContext({
        [KeysInitQuery.physicalQueryPlanLogger.name]: logger,
        [KeysInitQuery.physicalQueryPlanNode.name]: parentNode,
      });
      jest.spyOn(instance, 'getOutput');

      const sideData: IActorRdfJoinTestSideData = {
        metadatas: [
          {
            state: new MetadataValidationState(),
            cardinality: { type: 'estimate', value: 10 },
            variables: variables0,
          },
          {
            state: new MetadataValidationState(),
            cardinality: { type: 'estimate', value: 5 },
            variables: variables0,
          },
        ],
      };
      const result = await instance.run(action, sideData);
      await result.bindingsStream.toArray();
      await new Promise(setImmediate);

      expect(logger.logOperation).toHaveBeenCalledWith({
        logicalOperator: 'join-inner',
        physicalOperator: 'PHYSICAL',
        parentNode,
        actor: 'name',
        metadata: {
          meta: true,
          cardinalities: [
            { type: 'estimate', value: 10 },
            { type: 'estimate', value: 5 },
          ],
          joinCoefficients: {
            iterations: 5,
            persistedItems: 2,
            blockingItems: 3,
            requestTime: 10,
          },
        },
      });

      // The entries are adopted as inputs of the join
      expect(planNode.adoptInput).toHaveBeenCalledWith(entryNodes[0]);
      expect(planNode.adoptInput).toHaveBeenCalledWith(entryNodes[1]);
      expect(planNode.setOutput).toHaveBeenCalledWith(result);

      expect(entryNodes[0].appendMetadata).toHaveBeenCalledWith({
        cardinality: { type: 'estimate', value: 10 },
      });
      expect(entryNodes[1].appendMetadata).toHaveBeenCalledWith({
        cardinality: { type: 'estimate', value: 5 },
      });
      expect(instance.getOutput).toHaveBeenCalledWith({
        ...action,
        context: new ActionContext({
          [KeysInitQuery.physicalQueryPlanLogger.name]: logger,
          [KeysInitQuery.physicalQueryPlanNode.name]: planNode,
        }),
      }, sideData);
    });

    it('invokes the physicalQueryPlanLogger for entries without a node', async() => {
      const parentNode: IPhysicalQueryPlanNode = <any> { id: 'parent' };
      const planNode: IPhysicalQueryPlanNode = {
        appendMetadata: jest.fn(),
        adoptInput: jest.fn(),
        setOutput: jest.fn(),
      };
      const logger: IPhysicalQueryPlanLogger = {
        logOperation: jest.fn().mockReturnValue(planNode),
        finalize: jest.fn(),
        getNodeForOutput: jest.fn(),
        toJson: jest.fn(),
      };
      action.context = new ActionContext({
        [KeysInitQuery.physicalQueryPlanLogger.name]: logger,
        [KeysInitQuery.physicalQueryPlanNode.name]: parentNode,
      });

      const sideData: IActorRdfJoinTestSideData = {
        metadatas: [
          {
            state: new MetadataValidationState(),
            cardinality: { type: 'estimate', value: 10 },
            variables: variables0,
          },
          {
            state: new MetadataValidationState(),
            cardinality: { type: 'estimate', value: 5 },
            variables: variables0,
          },
        ],
      };
      const result = await instance.run(action, sideData);
      await result.bindingsStream.toArray();
      await new Promise(setImmediate);

      expect(planNode.adoptInput).not.toHaveBeenCalled();
    });
  });
});
