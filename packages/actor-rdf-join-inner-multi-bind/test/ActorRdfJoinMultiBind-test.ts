import type { IActionQueryOperation } from '@comunica/bus-query-operation';
import type { IActionRdfJoin } from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import type { IActionRdfJoinEntriesSort, MediatorRdfJoinEntriesSort } from '@comunica/bus-rdf-join-entries-sort';
import type { IActionRdfJoinSelectivity, IActorRdfJoinSelectivityOutput } from '@comunica/bus-rdf-join-selectivity';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { Actor, IActorTest, Mediator } from '@comunica/core';
import { ActionContext, Bus } from '@comunica/core';
import type { Bindings, IActionContext, IQueryOperationResultBindings, MetadataBindings } from '@comunica/types';
import { AlgebraFactory, Algebra, algebraUtils } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import type { BindOrder, IActorRdfJoinMultiBindTestSideData } from '../lib/ActorRdfJoinMultiBind';
import { ActorRdfJoinMultiBind } from '../lib/ActorRdfJoinMultiBind';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const FACTORY = new AlgebraFactory();
const mediatorMergeBindingsContext: any = {
  mediate: () => ({}),
};

describe('ActorRdfJoinMultiBind', () => {
  let bus: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
  });

  describe('An ActorRdfJoinMultiBind instance', () => {
    let mediatorJoinSelectivity: Mediator<
    Actor<IActionRdfJoinSelectivity, IActorTest, IActorRdfJoinSelectivityOutput>,
    IActionRdfJoinSelectivity,
IActorTest,
IActorRdfJoinSelectivityOutput
>;
    let mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
    let context: IActionContext;
    let mediatorQueryOperation: Mediator<
      Actor<IActionQueryOperation, IActorTest, IQueryOperationResultBindings>,
IActionQueryOperation,
IActorTest,
IQueryOperationResultBindings
>;
    let actor: ActorRdfJoinMultiBind;
    let logSpy: jest.SpyInstance;

    beforeEach(() => {
      mediatorJoinSelectivity = <any> {
        mediate: async() => ({ selectivity: 0.8 }),
      };
      mediatorJoinEntriesSort = <any> {
        async mediate(action: IActionRdfJoinEntriesSort) {
          const entries = [ ...action.entries ]
            .sort((left, right) => left.metadata.cardinality.value - right.metadata.cardinality.value);
          return { entries };
        },
      };
      context = new ActionContext({ a: 'b', [KeysInitQuery.dataFactory.name]: DF });
      mediatorQueryOperation = <any> {
        mediate: jest.fn(async(): Promise<IQueryOperationResultBindings> => {
          return {
            bindingsStream: new ArrayIterator<RDF.Bindings>([
              BF.bindings([
                [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
              ]),
              BF.bindings([
                [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
              ]),
              BF.bindings([
                [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
              ]),
            ], { autoStart: false }),
            metadata: () => Promise.resolve({
              state: new MetadataValidationState(),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('bound'), canBeUndef: false },
              ],
            }),
            type: 'bindings',
          };
        }),
      };
      actor = new ActorRdfJoinMultiBind({
        name: 'actor',
        bus,
        bindOrder: 'depth-first',
        selectivityModifier: 0.1,
        subQueryCost: 100,
        lookupCost: 25,
        mediatorQueryOperation,
        mediatorJoinSelectivity,
        mediatorJoinEntriesSort,
        mediatorMergeBindingsContext,
        minMaxCardinalityRatio: 100,
      });
      logSpy = jest.spyOn((<any> actor), 'logDebug').mockImplementation();
    });

    async function getSideData(action: IActionRdfJoin): Promise<IActorRdfJoinMultiBindTestSideData> {
      return (await actor.test(action)).getSideData();
    }

    describe('constructor', () => {
      it('should fall back to a default sub-query cost', () => {
        expect(new ActorRdfJoinMultiBind({
          name: 'actor',
          bus,
          bindOrder: 'depth-first',
          selectivityModifier: 0.1,
          mediatorQueryOperation,
          mediatorJoinSelectivity,
          mediatorJoinEntriesSort,
          mediatorMergeBindingsContext,
          minMaxCardinalityRatio: 100,
        }).subQueryCost).toBe(100);
      });

      it('should fall back to a default lookup cost', () => {
        expect(new ActorRdfJoinMultiBind({
          name: 'actor',
          bus,
          bindOrder: 'depth-first',
          selectivityModifier: 0.1,
          mediatorQueryOperation,
          mediatorJoinSelectivity,
          mediatorJoinEntriesSort,
          mediatorMergeBindingsContext,
          minMaxCardinalityRatio: 100,
        }).lookupCost).toBe(25);
      });

      it('should fall back to default reuse maximums', () => {
        const actorDefault = new ActorRdfJoinMultiBind({
          name: 'actor',
          bus,
          bindOrder: 'depth-first',
          selectivityModifier: 0.1,
          mediatorQueryOperation,
          mediatorJoinSelectivity,
          mediatorJoinEntriesSort,
          mediatorMergeBindingsContext,
          minMaxCardinalityRatio: 100,
        });
        expect(actorDefault.reuseBindingsMax).toBe(1_000);
        expect(actorDefault.reuseBindingsTotalMax).toBe(10_000);
      });

      it('should take the given reuse maximums', () => {
        const actorReuse = new ActorRdfJoinMultiBind({
          name: 'actor',
          bus,
          bindOrder: 'depth-first',
          selectivityModifier: 0.1,
          mediatorQueryOperation,
          mediatorJoinSelectivity,
          mediatorJoinEntriesSort,
          mediatorMergeBindingsContext,
          minMaxCardinalityRatio: 100,
          reuseBindingsMax: 5,
          reuseBindingsTotalMax: 50,
        });
        expect(actorReuse.reuseBindingsMax).toBe(5);
        expect(actorReuse.reuseBindingsTotalMax).toBe(50);
      });
    });

    describe('static helper methods', () => {
      describe('canBindWithOperation', () => {
        describe('default without boundVariables', () => {
          it('should return true even with conflicting variables with LEFT_JOIN', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('b'), DF.namedNode('p2'), DF.namedNode('o2'));
            const leftJoinOp = FACTORY.createLeftJoin(leftPattern, rightPattern);

            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp)).toBe(true);
          });

          it('should return true even with conflicting variables with MINUS', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('x'), DF.namedNode('p2'), DF.namedNode('o2'));
            const minusOp = FACTORY.createMinus(leftPattern, rightPattern);

            expect(ActorRdfJoinMultiBind.canBindWithOperation(minusOp)).toBe(true);
          });

          it('should allow binding on a right stream with safe FILTER', () => {
            const filter = algebraUtils.withMetadata(
              FACTORY.createFilter(FACTORY.createNop(), FACTORY.createTermExpression(DF.literal(''))),
            );
            filter.metadata.isHoistedLeftJoinFilter = true;

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter)).toBe(true);
          });

          it('should reject binding on a right stream with conflicting FILTER', () => {
            const filter: any = FACTORY.createFilter(FACTORY.createNop(), FACTORY.createTermExpression(DF.literal('')));

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter)).toBe(false);
          });

          it('should not reject a FILTER nested inside a FILTER EXISTS', () => {
            const innerFilter: any =
              FACTORY.createFilter(FACTORY.createNop(), FACTORY.createTermExpression(DF.literal('')));
            const existsExpr = FACTORY.createExistenceExpression(false, innerFilter);
            const outerFilter = algebraUtils.withMetadata(FACTORY.createFilter(FACTORY.createNop(), existsExpr));
            outerFilter.metadata.isHoistedLeftJoinFilter = true;

            expect(ActorRdfJoinMultiBind.canBindWithOperation(outerFilter)).toBe(true);
          });

          it('should reject binding on an EXTEND', () => {
            const extend = FACTORY.createExtend(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              DF.variable('c'),
              FACTORY.createTermExpression(DF.variable('b')),
            );

            expect(ActorRdfJoinMultiBind.canBindWithOperation(extend)).toBe(false);
          });
        });

        describe('with boundVariables', () => {
          const extend = FACTORY.createExtend(
            FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
            DF.variable('c'),
            FACTORY.createOperatorExpression('concat', [
              FACTORY.createTermExpression(DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('d')),
            ]),
          );

          it('should allow binding on an EXTEND of variables in scope of its input or unrelated to it', () => {
            expect(ActorRdfJoinMultiBind.canBindWithOperation(extend, [ DF.variable('a') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(extend, [ DF.variable('b') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(extend, [ DF.variable('x') ])).toBe(true);
          });

          it('should reject binding the target variable of an EXTEND', () => {
            expect(ActorRdfJoinMultiBind.canBindWithOperation(extend, [ DF.variable('c') ])).toBe(false);
          });

          it('should reject binding a variable of an EXTEND expression that its input does not bind', () => {
            expect(ActorRdfJoinMultiBind.canBindWithOperation(extend, [ DF.variable('d') ])).toBe(false);
          });

          it('should reject binding a variable of an EXTEND expression that its input may leave unbound', () => {
            const union = FACTORY.createUnion([
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.namedNode('o')),
            ]);
            const extendUnion = FACTORY
              .createExtend(union, DF.variable('c'), FACTORY.createTermExpression(DF.variable('b')));

            expect(ActorRdfJoinMultiBind.canBindWithOperation(extendUnion, [ DF.variable('a') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(extendUnion, [ DF.variable('b') ])).toBe(false);
          });

          it('should allow binding on a right stream with safe LEFT_JOIN', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.variable('b'));
            const leftJoinOp = FACTORY.createLeftJoin(leftPattern, rightPattern);

            const boundVariables = [ DF.variable('a') ];

            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, boundVariables)).toBe(true);
          });

          it('should reject on a right stream with conflicting LEFT_JOIN', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('b'), DF.namedNode('p2'), DF.namedNode('o2'));
            const leftJoinOp = FACTORY.createLeftJoin(leftPattern, rightPattern);

            const boundVariables = [ DF.variable('b') ];

            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, boundVariables)).toBe(false);
          });

          it('should allow binding on a LEFT_JOIN whose expression only uses variables in its scope', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('c'));
            const rightPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.variable('b'));
            const expression = FACTORY.createOperatorExpression('=', [
              FACTORY.createTermExpression(DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('c')),
            ]);
            const leftJoinOp = FACTORY.createLeftJoin(leftPattern, rightPattern, expression);

            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('a') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('c') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('x') ])).toBe(true);
          });

          it('should reject binding a variable of a LEFT_JOIN expression that the LEFT_JOIN does not bind', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.variable('b'));
            const expression = FACTORY.createOperatorExpression('=', [
              FACTORY.createTermExpression(DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('x')),
            ]);
            const leftJoinOp = FACTORY.createLeftJoin(leftPattern, rightPattern, expression);

            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('x') ])).toBe(false);
          });

          it('should reject binding a variable of a LEFT_JOIN expression that its left input may leave unbound', () => {
            const leftUnion = FACTORY.createUnion([
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('c')),
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p3'), DF.namedNode('o')),
            ]);
            const rightPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.variable('b'));
            const expression = FACTORY.createOperatorExpression('=', [
              FACTORY.createTermExpression(DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('c')),
            ]);
            const leftJoinOp = FACTORY.createLeftJoin(leftUnion, rightPattern, expression);

            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('a') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('c') ])).toBe(false);
          });

          it('should reject binding a variable of a pushed-down LEFT_JOIN expression that it does not bind', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.variable('b'));
            const expression = FACTORY.createOperatorExpression('=', [
              FACTORY.createTermExpression(DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('x')),
            ]);
            const filter = algebraUtils.withMetadata(FACTORY.createFilter(rightPattern, expression));
            filter.metadata.isHoistedLeftJoinFilter = true;
            const leftJoinOp = FACTORY.createLeftJoin(leftPattern, filter);

            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('a') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(leftJoinOp, [ DF.variable('x') ])).toBe(false);
          });

          it('should allow binding on a right stream with safe MINUS', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('x'), DF.namedNode('p2'), DF.namedNode('o2'));
            const minusOp = FACTORY.createMinus(leftPattern, rightPattern);

            const boundVariables = [ DF.variable('a') ];

            expect(ActorRdfJoinMultiBind.canBindWithOperation(minusOp, boundVariables)).toBe(true);
          });

          it('should reject on a right stream with conflicting MINUS', () => {
            const leftPattern = FACTORY.createPattern(DF.variable('x'), DF.namedNode('p'), DF.namedNode('o'));
            const rightPattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.namedNode('o2'));
            const minusOp = FACTORY.createMinus(leftPattern, rightPattern);

            const boundVariables = [ DF.variable('a') ];

            expect(ActorRdfJoinMultiBind.canBindWithOperation(minusOp, boundVariables)).toBe(false);
          });

          it('should allow binding on a source FILTER that only uses bound variables in scope of its input', () => {
            const filter = assignOperationSource(FACTORY.createFilter(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              FACTORY.createOperatorExpression('&&', [
                FACTORY.createTermExpression(DF.variable('a')),
                FACTORY.createTermExpression(DF.variable('b')),
              ]),
            ), <any> {});

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('a') ])).toBe(true);
          });

          it('should reject binding on a local FILTER over an input without source', () => {
            const filter = FACTORY.createFilter(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('a')),
            );

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('a') ])).toBe(false);
          });

          it('should allow binding on a local FILTER over a source that only uses variables in scope', () => {
            const pattern = assignOperationSource(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              <any> {},
            );
            const filter = FACTORY.createFilter(pattern, FACTORY.createTermExpression(DF.variable('a')));

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('a') ])).toBe(true);
          });

          it('should reject binding on a local FILTER over a source that uses bound variables out of scope', () => {
            const pattern = assignOperationSource(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              <any> {},
            );
            const filter = FACTORY.createFilter(pattern, FACTORY.createTermExpression(DF.variable('c')));

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('c') ])).toBe(false);
          });

          it('should allow binding on a source FILTER that uses unbound variables out of scope of its input', () => {
            const filter = assignOperationSource(FACTORY.createFilter(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('c')),
            ), <any> {});

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('a') ])).toBe(true);
          });

          it('should reject binding on a source FILTER that uses bound variables out of scope of its input', () => {
            const filter = assignOperationSource(FACTORY.createFilter(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('c')),
            ), <any> {});

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('c') ])).toBe(false);
          });

          it('should reject binding on a source FILTER that uses bound variables its input may leave unbound', () => {
            const filter = assignOperationSource(FACTORY.createFilter(
              FACTORY.createUnion([
                FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
                FACTORY.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.namedNode('o')),
              ]),
              FACTORY.createTermExpression(DF.variable('b')),
            ), <any> {});

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('a') ])).toBe(true);
            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('b') ])).toBe(false);
          });

          it('should allow binding on a hoisted left join FILTER that uses bound variables out of scope', () => {
            const filter = algebraUtils.withMetadata(FACTORY.createFilter(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              FACTORY.createTermExpression(DF.variable('c')),
            ));
            filter.metadata.isHoistedLeftJoinFilter = true;

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('c') ])).toBe(true);
          });

          it('should reject binding on a source FILTER with an unsupported expression', () => {
            const filter = assignOperationSource(FACTORY.createFilter(
              FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
              FACTORY.createWildcardExpression(),
            ), <any> {});

            expect(ActorRdfJoinMultiBind.canBindWithOperation(filter, [ DF.variable('a') ])).toBe(false);
          });
        });
      });
    });

    describe('getJoinCoefficients', () => {
      it('should handle three entries', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 500 },
                pageSize: 100,
                requestTime: 30,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toPassTest({
          iterations: 4,
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 2,
        });
      });
      it('should handle three entries where one shares no variable', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 500 },
                pageSize: 100,
                requestTime: 30,

                variables: [
                  { variable: DF.variable('b'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toPassTest({
          iterations: 82.00000000000001,
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 33.2,
        });
      });

      it('should handle three entries with a lower variable overlap', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                  { variable: DF.variable('b'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                  { variable: DF.variable('b'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 500 },
                pageSize: 100,
                requestTime: 30,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                  { variable: DF.variable('b'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toPassTest({
          iterations: 4,
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 2,
        });
      });

      /**
       * Two entries of which only the given index requires operation pushdown,
       * ordered so that the entry sorting keeps them as given.
       */
      function actionWithOperationRequired(requiredIndex: number) {
        mediatorJoinEntriesSort.mediate = <any> (async(sortAction: IActionRdfJoinEntriesSort) =>
          ({ entries: [ ...sortAction.entries ]}));
        const cardinalities = [ Number.POSITIVE_INFINITY, 2 ];
        const entries = cardinalities.map((value, i) => ({
          output: <any>{ metadata: () => Promise.resolve({ cardinality: { type: 'estimate', value }}) },
          operation: <any>{ index: i },
          ...i === requiredIndex && { operationRequired: <const> true },
        }));
        const metadatas = cardinalities.map(value => ({
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value },
          pageSize: 100,
          requestTime: 10,
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
          ],
        }));
        return [{ type: 'inner', entries, context: new ActionContext() }, { metadatas }];
      }

      it('should move an entry with operationRequired out of the first position', async() => {
        const [ action, sideData ] = actionWithOperationRequired(0);
        const result = await actor.getJoinCoefficients(<any> action, <any> sideData);
        expect(result.isPassed()).toBeTruthy();
        // The entry that does not require pushdown is now first, so that it can bind the other
        expect(result.getSideData().entriesSorted.map(entry => (<any> entry.operation).index)).toEqual([ 1, 0 ]);
      });

      it('should not reorder entries when the first entry does not require operationRequired', async() => {
        const [ action, sideData ] = actionWithOperationRequired(1);
        const result = await actor.getJoinCoefficients(<any> action, <any> sideData);
        expect(result.isPassed()).toBeTruthy();
        // No reordering is needed, so the sorted order is left untouched
        expect(result.getSideData().entriesSorted.map(entry => (<any> entry.operation).index)).toEqual([ 0, 1 ]);
      });

      it('should reject when all entries have operationRequired', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{
                  metadata: () => Promise.resolve({ cardinality: { type: 'estimate', value: 2 }}),
                },
                operation: <any>{},
                operationRequired: true,
              },
              {
                output: <any>{
                  metadata: () => Promise.resolve({ cardinality: { type: 'estimate', value: 3 }}),
                },
                operation: <any>{},
                operationRequired: true,
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 10,
                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 20,
                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves
          .toFailTest('Actor actor requires at least one entry of which the operation does not need to be pushed down');
      });

      it('should reject on a right stream of type extend', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{
                  metadata: () => Promise.resolve({
                    cardinality: { type: 'estimate', value: 3 },

                  }),

                },
                operation: FACTORY.createExtend(
                  FACTORY.createNop(),
                  DF.variable('a'),
                  FACTORY.createTermExpression(DF.literal('x')),
                ),
              },
              {
                output: <any>{
                  metadata: () => Promise.resolve({
                    cardinality: { type: 'estimate', value: 2 },

                  }),
                },
                operation: <any>{},
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves
          .toFailTest('Actor actor can not bind on Group, or conflicting Extend/LeftJoin/Minus/Filter operations');
      });

      it('should reject on a right stream of type group', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any> {},
                operation: <any> { type: Algebra.Types.GROUP },
              },
              {
                output: <any> {},
                operation: <any> {},
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves
          .toFailTest('Actor actor can not bind on Group, or conflicting Extend/LeftJoin/Minus/Filter operations');
      });

      it('should reject on a right stream containing group', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any> {},
                operation: FACTORY.createProject(<any>{ type: Algebra.Types.GROUP }, []),
              },
              {
                output: <any> {},
                operation: <any> {},
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves
          .toFailTest('Actor actor can not bind on Group, or conflicting Extend/LeftJoin/Minus/Filter operations');
      });

      it('should not reject on a left stream of type group', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any> {},
                operation: FACTORY.createNop(),
              },
              {
                output: <any> {},
                operation: FACTORY.createGroup(FACTORY.createNop(), [], []),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 300 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toPassTest({
          iterations: 2,
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 0.6000000000000001,
        });
      });

      it('should reject on a stream containing a modified operation', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any> {},
                operation: FACTORY.createNop(),
                operationModified: true,
              },
              {
                output: <any> {},
                operation: FACTORY.createNop(),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toFailTest('Actor actor can not be used over remaining entries with modified operations');
      });

      it('should reject if smallest is not significantly smaller than the largest', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 10,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 20,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 5 },
                pageSize: 100,
                requestTime: 30,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toFailTest(`Actor actor can only run if the smallest stream is much smaller than largest stream`);
      });

      it('should reject if smallest is not significantly smaller than the largest for local access', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
              {
                output: <any>{},
                operation: FACTORY.createNop(),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 0,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 0,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 5 },
                pageSize: 100,
                requestTime: 0,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toFailTest(`Actor actor can only run if the smallest stream is much smaller than largest stream`);
      });

      it('should not reject if smallest is significantly smaller than the largest for local access', async() => {
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              {
                output: <any>{},
                operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o')),
              },
              {
                output: <any>{},
                operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o')),
              },
              {
                output: <any>{},
                operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o')),
              },
            ],
            context: new ActionContext(),
          },
          {
            metadatas: [
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },
                pageSize: 100,
                requestTime: 0,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },
                pageSize: 100,
                requestTime: 0,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
              {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 201 }, // 2 * 100 / 1 > 201
                pageSize: 100,
                requestTime: 0,

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            ],
          },
        )).resolves.toPassTest({
          // 2 bindings, each adding 1 row per remaining entry and 2 lookups
          iterations: 2 * (2 + (2 * 25)),
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 0,
        });
      });

      it('should charge the sub-query cost for local access when a remaining entry is not a pattern', async() => {
        const metadata = (cardinality: number): MetadataBindings => ({
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: cardinality },
          pageSize: 100,
          requestTime: 0,
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        });
        const pattern = FACTORY.createPattern(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o'));
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              { output: <any>{}, operation: pattern },
              { output: <any>{}, operation: pattern },
              { output: <any>{}, operation: FACTORY.createUnion([ pattern, pattern ]) },
            ],
            context: new ActionContext(),
          },
          { metadatas: [ metadata(2), metadata(3), metadata(201) ]},
        )).resolves.toPassTest({
          // 2 bindings, each adding 1 row per remaining entry and a sub-plan over both remaining entries
          iterations: 2 * (2 + (100 * 2)),
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 0,
        });
      });

      it('should charge the sub-query cost for local access when an entry shares no variable', async() => {
        const metadata = (cardinality: number, variable: string): MetadataBindings => ({
          state: new MetadataValidationState(),
          cardinality: { type: 'estimate', value: cardinality },
          pageSize: 100,
          requestTime: 0,
          variables: [{ variable: DF.variable(variable), canBeUndef: false }],
        });
        await expect(actor.getJoinCoefficients(
          {
            type: 'inner',
            entries: [
              { output: <any>{}, operation: FACTORY.createNop() },
              { output: <any>{}, operation: FACTORY.createNop() },
              { output: <any>{}, operation: FACTORY.createNop() },
            ],
            context: new ActionContext(),
          },
          { metadatas: [ metadata(2, 'a'), metadata(3, 'a'), metadata(201, 'b') ]},
        )).resolves.toPassTest({
          // 2 bindings, each adding 1 row for the entry sharing a, and a sub-plan over both remaining entries
          iterations: 2 * ((1 + (201 * (0.8 * 0.1))) + (100 * 2 * 2)),
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 0,
        });
      });
    });

    describe('createReusingOperationBinder', () => {
      const operations = [ FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b')) ];
      let operationBinder: jest.Mock;

      function row(a: string, x: string): Bindings {
        return BF.bindings([
          [ DF.variable('a'), DF.namedNode(a) ],
          [ DF.variable('x'), DF.namedNode(x) ],
        ]);
      }

      beforeEach(() => {
        operationBinder = jest.fn(async(boundOperations: Algebra.Operation[], bindings: Bindings) =>
          new ArrayIterator([
            BF.bindings([[ DF.variable('b'), DF.namedNode(`${bindings.get(DF.variable('a'))!.value}-b1`) ]]),
            BF.bindings([[ DF.variable('b'), DF.namedNode(`${bindings.get(DF.variable('a'))!.value}-b2`) ]]),
          ], { autoStart: false }));
      });

      it('reuses all results for bindings that agree on the variables of the operations', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const expected = [
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ];
        const stream1 = await binder(operations, row('ex:a1', 'ex:x1'));
        await expect(stream1).toEqualBindingsStream(expected);
        const stream2 = await binder(operations, row('ex:a1', 'ex:x2'));
        await expect(stream2).toEqualBindingsStream(expected);
        expect(operationBinder).toHaveBeenCalledTimes(1);
      });

      it('evaluates bindings that differ on a variable of the operations', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const stream3 = await binder(operations, row('ex:a1', 'ex:x1'));
        await expect(stream3).toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ]);
        const stream4 = await binder(operations, row('ex:a2', 'ex:x1'));
        await expect(stream4).toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a2-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a2-b2') ]]),
        ]);
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('awaits an identical bound operation that is being evaluated, and reuses its results', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const expected = [
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ];
        const firstPromise = binder(operations, row('ex:a1', 'ex:x1'));
        const secondPromise = binder(operations, row('ex:a1', 'ex:x2'));
        await expect(firstPromise).resolves.toEqualBindingsStream(expected);
        await expect(secondPromise).resolves.toEqualBindingsStream(expected);
        expect(operationBinder).toHaveBeenCalledTimes(1);
      });

      it('evaluates again if an awaited bound operation produces more results than the maximum', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1, 10_000);
        const expected = [
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ];
        const firstPromise = binder(operations, row('ex:a1', 'ex:x1'));
        const secondPromise = binder(operations, row('ex:a1', 'ex:x2'));
        const thirdPromise = binder(operations, row('ex:a1', 'ex:x3'));
        await expect(firstPromise).resolves.toEqualBindingsStream(expected);
        await expect(secondPromise).resolves.toEqualBindingsStream(expected);
        await expect(thirdPromise).resolves.toEqualBindingsStream(expected);
        expect(operationBinder).toHaveBeenCalledTimes(3);
      });

      it('evaluates again if an awaited bound operation is destroyed before all results are produced', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const firstPromise = binder(operations, row('ex:a1', 'ex:x1'));
        const secondPromise = binder(operations, row('ex:a1', 'ex:x2'));
        (await firstPromise).destroy();
        await expect(secondPromise).resolves.toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ]);
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('evaluates again if an awaited bound operation emits an error', async() => {
        const error = new Error('bound operation failed');
        operationBinder.mockImplementationOnce(async() => {
          const failing = new BufferedIterator<Bindings>({ autoStart: false });
          setImmediate(() => failing.destroy(error));
          return failing;
        });
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const firstPromise = binder(operations, row('ex:a1', 'ex:x1'));
        const secondPromise = binder(operations, row('ex:a1', 'ex:x2'));
        await expect((await firstPromise).toArray()).rejects.toThrow(error);
        await expect(secondPromise).resolves.toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ]);
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('evaluates again if an awaited bound operation can not be evaluated', async() => {
        const error = new Error('bound operation failed');
        operationBinder.mockRejectedValueOnce(error);
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const firstPromise = binder(operations, row('ex:a1', 'ex:x1'));
        const secondPromise = binder(operations, row('ex:a1', 'ex:x2'));
        await expect(firstPromise).rejects.toThrow(error);
        await expect(secondPromise).resolves.toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ]);
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('does not reuse results that were not all produced', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        (await binder(operations, row('ex:a1', 'ex:x1'))).destroy();
        await binder(operations, row('ex:a1', 'ex:x2'));
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('does not reuse results of a stream that was closed before all of them were read', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const first = await binder(operations, row('ex:a1', 'ex:x1'));
        expect(first.read()).toBeTruthy();
        first.close();
        await new Promise(resolve => setImmediate(resolve));
        expect(first.done).toBe(true);
        const second = await binder(operations, row('ex:a1', 'ex:x2'));
        await expect(second).toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ]);
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('does not reuse results for the same value of another variable', async() => {
        operationBinder = jest.fn(async() => new ArrayIterator<Bindings>([], { autoStart: false }));
        const operationsAC = [ FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('c')) ];
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operationsAC, operationBinder, 1_000, 10_000);
        await (await binder(operationsAC, BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]))).toArray();
        await (await binder(operationsAC, BF.bindings([[ DF.variable('c'), DF.namedNode('ex:a1') ]]))).toArray();
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('reuses empty results', async() => {
        operationBinder = jest.fn(async() => new ArrayIterator<Bindings>([], { autoStart: false }));
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1_000, 10_000);
        const first = await binder(operations, row('ex:a1', 'ex:x1'));
        await expect(first).toEqualBindingsStream([]);
        const second = await binder(operations, row('ex:a1', 'ex:x2'));
        await expect(second).toEqualBindingsStream([]);
        expect(operationBinder).toHaveBeenCalledTimes(1);
      });

      it('does not reuse results if a maximum is 0', async() => {
        for (const [ bindingsMax, bindingsTotalMax ] of [[ 0, 10 ], [ 10, 0 ]]) {
          operationBinder.mockClear();
          const binder = ActorRdfJoinMultiBind
            .createReusingOperationBinder(operations, operationBinder, bindingsMax, bindingsTotalMax);
          await (await binder(operations, row('ex:a1', 'ex:x1'))).toArray();
          await (await binder(operations, row('ex:a1', 'ex:x2'))).toArray();
          expect(operationBinder).toHaveBeenCalledTimes(2);
        }
      });

      it('does not reuse more results than the maximum per bound operation', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 1, 10_000);
        const stream6 = await binder(operations, row('ex:a1', 'ex:x1'));
        await expect(stream6).toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ]);
        const stream7 = await binder(operations, row('ex:a1', 'ex:x2'));
        await expect(stream7).toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b1') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:a1-b2') ]]),
        ]);
        expect(operationBinder).toHaveBeenCalledTimes(2);
      });

      it('forgets kept results when more than the total maximum would be kept', async() => {
        const binder = ActorRdfJoinMultiBind.createReusingOperationBinder(operations, operationBinder, 10, 3);
        await (await binder(operations, row('ex:a1', 'ex:x1'))).toArray();
        await (await binder(operations, row('ex:a2', 'ex:x1'))).toArray();
        await (await binder(operations, row('ex:a2', 'ex:x2'))).toArray();
        await (await binder(operations, row('ex:a1', 'ex:x2'))).toArray();
        expect(operationBinder).toHaveBeenCalledTimes(3);
      });
    });

    describe('createBindStream', () => {
      it('binds bindings that agree on the variables of the operations', async() => {
        const operationBinder = jest.fn(async(boundOperations: Algebra.Operation[], bindings: Bindings): Promise<any> =>
          new ArrayIterator([
            BF.bindings([[ DF.variable('b'), DF.namedNode(`${bindings.get(DF.variable('a'))!.value}-b`) ]]),
          ], { autoStart: false }));
        const stream = ActorRdfJoinMultiBind.createBindStream(
          'depth-first',
          new ArrayIterator<Bindings>([
            BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('x'), DF.namedNode('ex:x1') ]]),
            BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('x'), DF.namedNode('ex:x2') ]]),
            BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a2') ], [ DF.variable('x'), DF.namedNode('ex:x3') ]]),
          ], { autoStart: false }),
          [ FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b')) ],
          operationBinder,
          false,
          FACTORY,
          BF,
        );
        await expect(stream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
            [ DF.variable('x'), DF.namedNode('ex:x1') ],
            [ DF.variable('b'), DF.namedNode('ex:a1-b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
            [ DF.variable('x'), DF.namedNode('ex:x2') ],
            [ DF.variable('b'), DF.namedNode('ex:a1-b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
            [ DF.variable('x'), DF.namedNode('ex:x3') ],
            [ DF.variable('b'), DF.namedNode('ex:a2-b') ],
          ]),
        ], true);
      });

      it.each([ 'depth-first', 'breadth-first' ])(
        'evaluates bindings that agree on the variables of the operations once in %s order',
        async(bindOrder) => {
          const operationBinder = jest.fn(async(operations: Algebra.Operation[], bindings: Bindings): Promise<any> => {
            await new Promise(resolve => setImmediate(resolve));
            return new ArrayIterator([
              BF.bindings([[ DF.variable('b'), DF.namedNode(`${bindings.get(DF.variable('a'))!.value}-b`) ]]),
            ], { autoStart: false });
          });
          const stream = ActorRdfJoinMultiBind.createBindStream(
            <BindOrder> bindOrder,
            new ArrayIterator<Bindings>([
              BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('x'), DF.namedNode('ex:x1') ]]),
              BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('x'), DF.namedNode('ex:x2') ]]),
              BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a2') ], [ DF.variable('x'), DF.namedNode('ex:x3') ]]),
              BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('x'), DF.namedNode('ex:x4') ]]),
            ], { autoStart: false }),
            [ FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b')) ],
            operationBinder,
            false,
            FACTORY,
            BF,
          );
          await expect(stream).toEqualBindingsStream([ 'x1', 'x2', 'x3', 'x4' ].map(x => BF.bindings([
            [ DF.variable('a'), DF.namedNode(x === 'x3' ? 'ex:a2' : 'ex:a1') ],
            [ DF.variable('x'), DF.namedNode(`ex:${x}`) ],
            [ DF.variable('b'), DF.namedNode(x === 'x3' ? 'ex:a2-b' : 'ex:a1-b') ],
          ])), true);
          expect(operationBinder).toHaveBeenCalledTimes(2);
        },
      );

      it('throws when an unknown bind order is passed', () => {
        expect(() => ActorRdfJoinMultiBind.createBindStream(
          <any> 'unknown',
          new ArrayIterator<Bindings>([], { autoStart: false }),
          [],
          jest.fn(),
          false,
          FACTORY,
          BF,
        )).toThrow(`Received request for unknown bind order: unknown`);
      });
    });

    describe('sortJoinEntries', () => {
      it('sorts 2 entries', async() => {
        await expect(ActorRdfJoin.sortJoinEntries(
          mediatorJoinEntriesSort,
          [
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            },
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            },
          ],
          context,
        )).resolves.toPassTest([
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 2 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
        ]);
      });

      it('sorts 3 entries', async() => {
        await expect(ActorRdfJoin.sortJoinEntries(mediatorJoinEntriesSort, [
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: new MetadataValidationState(),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: new MetadataValidationState(),
              cardinality: { type: 'estimate', value: 2 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: new MetadataValidationState(),
              cardinality: { type: 'estimate', value: 5 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
        ], context)).resolves.toPassTest([
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 2 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 5 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
        ]);
      });

      it('sorts 3 equal entries', async() => {
        await expect(ActorRdfJoin.sortJoinEntries(
          mediatorJoinEntriesSort,
          [
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            },
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            },
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            },
          ],
          context,
        )).resolves.toPassTest([
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
        ]);
      });

      it('sorts entries containing undefs', async() => {
        await expect(ActorRdfJoin.sortJoinEntries(
          mediatorJoinEntriesSort,
          [
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            },
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                ],
              },
            },
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 1 },
                variables: [
                  { variable: DF.variable('a'), canBeUndef: true },
                ],
              },
            },
          ],
          context,
        )).resolves.toPassTest([
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 1 },
              variables: [
                { variable: DF.variable('a'), canBeUndef: true },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 2 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
          {
            output: <any> {},
            operation: <any> {},
            metadata: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 3 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
          },
        ]);
      });

      it('fails without overlapping variables, also when variables can be undefined', async() => {
        await expect(ActorRdfJoin.sortJoinEntries(
          mediatorJoinEntriesSort,
          [
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 3 },

                variables: [
                  { variable: DF.variable('a1'), canBeUndef: false },
                  { variable: DF.variable('b1'), canBeUndef: true },
                ],
              },
            },
            {
              output: <any> {},
              operation: <any> {},
              metadata: {
                state: new MetadataValidationState(),
                cardinality: { type: 'estimate', value: 2 },

                variables: [
                  { variable: DF.variable('a2'), canBeUndef: false },
                  { variable: DF.variable('b2'), canBeUndef: false },
                ],
              },
            },
          ],
          context,
        )).resolves.toFailTest('Bind join can only join entries with at least one common variable');
      });
    });

    describe('getOutput', () => {
      it('should handle two entries (depth-first)', async() => {
        const action: IActionRdfJoin = {
          context,
          type: 'inner',
          entries: [
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b2') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b3') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 300 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                    { variable: DF.variable('b'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('b')),
            },
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a2') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 1 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.namedNode('ex:o')),
            },
          ],
        };
        const { result, physicalPlanMetadata } = await actor.getOutput(action, await getSideData(action));

        // Validate output
        expect(result.type).toBe('bindings');
        await expect(result.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
        ]);
        await expect(result.metadata()).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 1 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        });

        // Validate physicalPlanMetadata
        expect(physicalPlanMetadata).toEqual({
          bindIndex: 1,
          bindOrder: 'depth-first',
        });

        // Validate mock calls
        expect(logSpy).toHaveBeenCalledWith(context, 'First entry for Bind Join: ', expect.any(Function));
        expect(logSpy.mock.calls[0][2]()).toEqual({
          entry: action.entries[1].operation,
          cardinality: { type: 'estimate', value: 1 },
        });
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledTimes(2);
        expect(mediatorQueryOperation.mediate).toHaveBeenNthCalledWith(1, {
          operation: FACTORY.createPattern(DF.namedNode('ex:a1'), DF.namedNode('ex:p1'), DF.variable('b')),
          context: new ActionContext({
            a: 'b',
            [KeysInitQuery.dataFactory.name]: DF,
            [KeysQueryOperation.joinLeftMetadata.name]: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 1 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
            [KeysQueryOperation.joinRightMetadatas.name]: [{
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 300 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
                { variable: DF.variable('b'), canBeUndef: false },
              ],
            }],
            [KeysQueryOperation.joinBindings.name]: BF.bindings([
              [ DF.variable('a'), DF.namedNode('ex:a1') ],
            ]),
          }),
        });
        expect(mediatorQueryOperation.mediate).toHaveBeenNthCalledWith(2, {
          operation: FACTORY.createPattern(DF.namedNode('ex:a2'), DF.namedNode('ex:p1'), DF.variable('b')),
          context: new ActionContext({
            a: 'b',
            [KeysInitQuery.dataFactory.name]: DF,
            [KeysQueryOperation.joinLeftMetadata.name]: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 1 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
            [KeysQueryOperation.joinRightMetadatas.name]: [{
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 300 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
                { variable: DF.variable('b'), canBeUndef: false },
              ],
            }],
            [KeysQueryOperation.joinBindings.name]: BF.bindings([
              [ DF.variable('a'), DF.namedNode('ex:a2') ],
            ]),
          }),
        });
      });

      it('should destroy the non-smallest stream', async() => {
        const action: IActionRdfJoin = {
          context,
          type: 'inner',
          entries: [
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b2') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b3') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 300 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                    { variable: DF.variable('b'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('b')),
            },
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a2') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 1 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.namedNode('ex:o')),
            },
          ],
        };
        const destroy0 = jest.spyOn(action.entries[0].output.bindingsStream, 'destroy');
        const destroy1 = jest.spyOn(action.entries[1].output.bindingsStream, 'destroy');
        const { result } = await actor.getOutput(action, await getSideData(action));

        // Validate output
        expect(result.type).toBe('bindings');
        await expect(result.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
        ]);
        await expect(result.metadata()).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 1 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        });

        expect(destroy0).toHaveBeenCalledWith();
        expect(destroy1).toHaveBeenCalledWith();
      });

      it('should handle two entries (breadth-first)', async() => {
        actor = new ActorRdfJoinMultiBind({
          name: 'actor',
          bus,
          bindOrder: 'breadth-first',
          selectivityModifier: 0.1,
          subQueryCost: 100,
          minMaxCardinalityRatio: 100,
          mediatorQueryOperation,
          mediatorJoinSelectivity,
          mediatorJoinEntriesSort,
          mediatorMergeBindingsContext,
        });

        const action: IActionRdfJoin = {
          context,
          type: 'inner',
          entries: [
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b2') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b3') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 300 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                    { variable: DF.variable('b'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('b')),
            },
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a2') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 1 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.namedNode('ex:o')),
            },
          ],
        };
        const { result } = await actor.getOutput(action, await getSideData(action));

        // Validate output
        expect(result.type).toBe('bindings');
        await expect(result.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
        ]);
        await expect(result.metadata()).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 1 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        });
      });

      it('should handle two entries without context', async() => {
        const action: IActionRdfJoin = {
          type: 'inner',
          entries: [
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b2') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b3') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 300 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                    { variable: DF.variable('b'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('b')),
            },
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a2') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 1 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.namedNode('ex:o')),
            },
          ],
          context,
        };
        const { result } = await actor.getOutput(action, await getSideData(action));

        // Validate output
        expect(result.type).toBe('bindings');
        await expect(result.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
        ]);
        await expect(result.metadata()).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 1 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        });
      });

      it('should handle three entries (depth-first)', async() => {
        const action: IActionRdfJoin = {
          context,
          type: 'inner',
          entries: [
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b2') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('b'), DF.namedNode('ex:b3') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 300 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                    { variable: DF.variable('b'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('b')),
            },
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('c'), DF.namedNode('ex:c1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('c'), DF.namedNode('ex:c2') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('c'), DF.namedNode('ex:c3') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 400 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                    { variable: DF.variable('c'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.variable('c')),
            },
            {
              output: <any> {
                bindingsStream: new ArrayIterator([
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a1') ],
                  ]),
                  BF.bindings([
                    [ DF.variable('a'), DF.namedNode('ex:a2') ],
                  ]),
                ], { autoStart: false }),
                metadata: () => Promise.resolve({
                  state: new MetadataValidationState(),
                  cardinality: { type: 'estimate', value: 1 },

                  variables: [
                    { variable: DF.variable('a'), canBeUndef: false },
                  ],
                }),
                type: 'bindings',
              },
              operation: FACTORY.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.namedNode('ex:o')),
            },
          ],
        };
        const { result } = await actor.getOutput(action, await getSideData(action));

        // Validate output
        expect(result.type).toBe('bindings');
        await expect(result.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a1') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound1') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound2') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
          BF.bindings([
            [ DF.variable('bound'), DF.namedNode('ex:bound3') ],
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
          ]),
        ]);
        await expect(result.metadata()).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 0.75 },

          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
            { variable: DF.variable('c'), canBeUndef: false },
          ],
        });

        // Validate mock calls
        expect(logSpy).toHaveBeenCalledWith(context, 'First entry for Bind Join: ', expect.any(Function));
        expect(logSpy.mock.calls[0][2]()).toEqual({
          entry: action.entries[2].operation,
          cardinality: { type: 'estimate', value: 1 },
        });
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledTimes(2);
        expect(mediatorQueryOperation.mediate).toHaveBeenNthCalledWith(1, {
          operation: FACTORY.createJoin([
            FACTORY.createPattern(DF.namedNode('ex:a1'), DF.namedNode('ex:p1'), DF.variable('b')),
            FACTORY.createPattern(DF.namedNode('ex:a1'), DF.namedNode('ex:p2'), DF.variable('c')),
          ]),
          context: new ActionContext({
            a: 'b',
            [KeysInitQuery.dataFactory.name]: DF,
            [KeysQueryOperation.joinLeftMetadata.name]: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 1 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
            [KeysQueryOperation.joinRightMetadatas.name]: [
              {
                state: expect.any(MetadataValidationState),
                cardinality: { type: 'estimate', value: 300 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                  { variable: DF.variable('b'), canBeUndef: false },
                ],
              },
              {
                state: expect.any(MetadataValidationState),
                cardinality: { type: 'estimate', value: 400 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                  { variable: DF.variable('c'), canBeUndef: false },
                ],
              },
            ],
            [KeysQueryOperation.joinBindings.name]: BF.bindings([
              [ DF.variable('a'), DF.namedNode('ex:a1') ],
            ]),
          }),
        });
        expect(mediatorQueryOperation.mediate).toHaveBeenNthCalledWith(2, {
          operation: FACTORY.createJoin([
            FACTORY.createPattern(DF.namedNode('ex:a2'), DF.namedNode('ex:p1'), DF.variable('b')),
            FACTORY.createPattern(DF.namedNode('ex:a2'), DF.namedNode('ex:p2'), DF.variable('c')),
          ]),
          context: new ActionContext({
            a: 'b',
            [KeysInitQuery.dataFactory.name]: DF,
            [KeysQueryOperation.joinLeftMetadata.name]: {
              state: expect.any(MetadataValidationState),
              cardinality: { type: 'estimate', value: 1 },

              variables: [
                { variable: DF.variable('a'), canBeUndef: false },
              ],
            },
            [KeysQueryOperation.joinRightMetadatas.name]: [
              {
                state: expect.any(MetadataValidationState),
                cardinality: { type: 'estimate', value: 300 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                  { variable: DF.variable('b'), canBeUndef: false },
                ],
              },
              {
                state: expect.any(MetadataValidationState),
                cardinality: { type: 'estimate', value: 400 },

                variables: [
                  { variable: DF.variable('a'), canBeUndef: false },
                  { variable: DF.variable('c'), canBeUndef: false },
                ],
              },
            ],
            [KeysQueryOperation.joinBindings.name]: BF.bindings([
              [ DF.variable('a'), DF.namedNode('ex:a2') ],
            ]),
          }),
        });
      });
    });
  });
});
