import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IActionContext, IQuerySourceWrapper } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import { ActorOptimizeQueryOperationDistinctTermsPushdown } from '../lib';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorOptimizeQueryOperationDistinctTermsPushdown', () => {
  let bus: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
  });

  describe('An ActorOptimizeQueryOperationDistinctTermsPushdown instance', () => {
    let actor: ActorOptimizeQueryOperationDistinctTermsPushdown;
    let context: IActionContext;

    beforeEach(() => {
      actor = new ActorOptimizeQueryOperationDistinctTermsPushdown({ name: 'actor', bus });
      context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    });

    it('should not change operations without DISTINCT operations', async() => {
      const algebraFactory = new AlgebraFactory();
      const operation = algebraFactory.createProject(
        algebraFactory.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        [ DF.variable('s') ],
      );
      const action = { operation, context: new ActionContext() };
      const result = await actor.run(action);
      expect(result.operation).toBe(operation);
      expect(result.context).toBe(action.context);
    });

    it('should test', async() => {
      await expect(actor.test({ operation: <any> undefined, context })).resolves.toPassTestVoid();
    });

    describe('run', () => {
      it('should not optimize a non-distinct operation', async() => {
        const operation = AF.createProject(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          [ DF.variable('s') ],
        );
        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(operation);
      });

      it('should not optimize a distinct without project', async() => {
        const operation = AF.createDistinct(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
        );
        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(operation);
      });

      it('should not optimize a distinct-project without pattern', async() => {
        const operation = AF.createDistinct(
          AF.createProject(
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
              AF.createPattern(DF.variable('s'), DF.variable('p2'), DF.variable('o2')),
            ]),
            [ DF.variable('s') ],
          ),
        );
        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(operation);
      });

      it('should not optimize when pattern has no source', async() => {
        const operation = AF.createDistinct(
          AF.createProject(
            AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            [ DF.variable('s') ],
          ),
        );
        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(operation);
      });

      it('should not optimize when source does not support DistinctTerms', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.PATTERN,
              },
            })),
          },
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );
        const operation = AF.createDistinct(
          AF.createProject(pattern, [ DF.variable('s') ]),
        );

        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(operation);
        expect(source.source.getSelectorShape).toHaveBeenCalledWith(expect.anything());
      });

      it('should not optimize when projected variable cannot be mapped to pattern term', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.namedNode('o')),
          source,
        );
        // Variable 'p' is not in the pattern (it's a named node)
        const operation = AF.createDistinct(
          AF.createProject(pattern, [ DF.variable('p') ]),
        );

        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(operation);
        // The selector shape is only requested once the rewrite is known to be applicable,
        // and the optimization already fails at variable mapping
        expect(source.source.getSelectorShape).not.toHaveBeenCalled();
      });

      it('should optimize DISTINCT(PROJECT(PATTERN)) with supporting source', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );
        const operation = AF.createDistinct(
          AF.createProject(pattern, [ DF.variable('s'), DF.variable('p') ]),
        );

        const { operation: operationOut } = await actor.run({ operation, context });

        expect(operationOut).toMatchObject({
          type: 'distinctterms',
          variables: [ DF.variable('s'), DF.variable('p') ],
          terms: { s: 'subject', p: 'predicate' },
        });
        expect(source.source.getSelectorShape).toHaveBeenCalledWith(expect.anything());
      });

      it.each([
        [
          'a repeated variable',
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('s')),
        ],
        [
          'a triple term with variables',
          AF.createPattern(
            DF.variable('s'),
            DF.variable('p'),
            DF.quad(DF.variable('a'), DF.namedNode('p'), DF.namedNode('o')),
          ),
        ],
        [
          'a graph variable that is not projected',
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g')),
        ],
      ])('should not optimize patterns with %s', async(_, pattern) => {
        const source: IQuerySourceWrapper = <any> { source: { getSelectorShape: jest.fn() }};
        const operation = AF.createDistinct(
          AF.createProject(assignOperationSource(pattern, source), [ DF.variable('s') ]),
        );

        const { operation: operationOut } = await actor.run({ operation, context });

        expect(operationOut).toEqual(operation);
        expect(source.source.getSelectorShape).not.toHaveBeenCalled();
      });

      it('should request the selector shape once for multiple distincts over the same source', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
        };

        const createDistinct = (variable: string): Algebra.Distinct => AF.createDistinct(
          AF.createProject(
            assignOperationSource(
              AF.createPattern(DF.variable(variable), DF.variable('p'), DF.variable('o')),
              source,
            ),
            [ DF.variable(variable) ],
          ),
        );
        const operation = AF.createJoin([ createDistinct('s1'), createDistinct('s2') ]);

        const { operation: operationOut } = await actor.run({ operation, context });

        expect(operationOut).toMatchObject({
          type: 'join',
          input: [
            { type: 'distinctterms', variables: [ DF.variable('s1') ]},
            { type: 'distinctterms', variables: [ DF.variable('s2') ]},
          ],
        });
        expect(source.source.getSelectorShape).toHaveBeenCalledTimes(1);
      });

      it('should optimize and map all quad positions', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g')),
          source,
        );
        const operation = AF.createDistinct(
          AF.createProject(pattern, [ DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g') ]),
        );

        const { operation: operationOut } = await actor.run({ operation, context });

        expect(operationOut).toMatchObject({
          type: 'distinctterms',
          variables: [ DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g') ],
          terms: { s: 'subject', p: 'predicate', o: 'object', g: 'graph' },
        });
      });

      it('should optimize with source context', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
          context: new ActionContext({ sourceKey: 'sourceValue' }),
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );
        const operation = AF.createDistinct(
          AF.createProject(pattern, [ DF.variable('s') ]),
        );

        const { operation: operationOut } = await actor.run({ operation, context });

        expect(operationOut.type).toBe('distinctterms');
        expect(source.source.getSelectorShape).toHaveBeenCalledWith(expect.anything());
      });

      it('should rewrite JOIN with single input before optimization', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );

        // DISTINCT(PROJECT(JOIN([PATTERN])))
        const operation = AF.createDistinct(
          AF.createProject(
            AF.createJoin([ pattern ]),
            [ DF.variable('s') ],
          ),
        );

        const { operation: operationOut } = await actor.run({ operation, context });

        // Should optimize because JOIN with single input is rewritten to just PATTERN
        expect(operationOut).toMatchObject({
          type: 'distinctterms',
          variables: [ DF.variable('s') ],
          terms: { s: 'subject' },
        });
        expect(source.source.getSelectorShape).toHaveBeenCalledWith(expect.anything());
      });

      it('should not optimize JOIN with multiple inputs', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
        };

        const pattern1 = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );
        const pattern2 = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p2'), DF.variable('o2')),
          source,
        );

        // DISTINCT(PROJECT(JOIN([PATTERN, PATTERN])))
        const operation = AF.createDistinct(
          AF.createProject(
            AF.createJoin([ pattern1, pattern2 ]),
            [ DF.variable('s') ],
          ),
        );

        const { operation: operationOut } = await actor.run({ operation, context });

        // Should not optimize because JOIN has multiple inputs
        expect(operationOut).toEqual(operation);
      });

      it('should preserve original operation when distinct is nested deeply', async() => {
        const source: IQuerySourceWrapper = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: {
                operationType: 'type',
                type: 'distinctterms',
              },
            })),
          },
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );

        const distinctOp = AF.createDistinct(
          AF.createProject(pattern, [ DF.variable('s') ]),
        );

        // Wrap it in another operation
        const operation = AF.createSlice(distinctOp, 0, 10);

        const { operation: operationOut } = await actor.run({ operation, context });

        // Should optimize the nested distinct
        expect(operationOut.type).toBe(Algebra.Types.SLICE);
        expect((<any>operationOut).input.type).toBe('distinctterms');
      });
    });

    describe('run for groups', () => {
      const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'));
      const countDistinct = AF.createBoundAggregate(
        DF.variable('c'),
        'count',
        AF.createTermExpression(DF.variable('s')),
        true,
      );
      let source: IQuerySourceWrapper;

      beforeEach(() => {
        source = <any> {
          source: {
            getSelectorShape: jest.fn(async() => ({
              type: 'operation',
              operation: { operationType: 'type', type: 'distinctterms' },
            })),
          },
        };
      });

      it.each([
        [ 'a pattern', (input: Algebra.Operation) => input ],
        [ 'a join with a single pattern', (input: Algebra.Operation) => AF.createJoin([ input ], false) ],
      ])('should count the distinct terms of %s', async(_, wrap) => {
        const operation = AF.createGroup(wrap(assignOperationSource(pattern, source)), [], [ countDistinct ]);
        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(AF.createGroup(
          assignOperationSource(AF.createDistinctTerms(
            [ DF.variable('s') ],
            { s: 'subject' },
            { predicate: DF.namedNode('p'), graph: DF.defaultGraph() },
          ), source),
          [],
          [ AF.createBoundAggregate(DF.variable('c'), 'count', AF.createWildcardExpression(), false) ],
        ));
      });

      it.each([
        [ 'groups', [ DF.variable('o') ], [ countDistinct ]],
        [ 'multiple aggregates', [], [ countDistinct, countDistinct ]],
        [ 'other aggregators', [], [{ ...countDistinct, aggregator: 'sum' }]],
        [ 'counts that are not distinct', [], [{ ...countDistinct, distinct: false }]],
        [ 'counts of a wildcard', [], [{ ...countDistinct, expression: AF.createWildcardExpression() }]],
        [
          'counts of a constant',
          [],
          [{ ...countDistinct, expression: AF.createTermExpression(DF.literal('1')) }],
        ],
        [
          'counts of a variable that is not in the pattern',
          [],
          [{ ...countDistinct, expression: AF.createTermExpression(DF.variable('x')) }],
        ],
      ])('should not optimize %s', async(_, variables, aggregates) => {
        const operation = AF.createGroup(
          assignOperationSource(pattern, source),
          variables,
          <Algebra.BoundAggregate[]> aggregates,
        );
        const { operation: operationOut } = await actor.run({ operation, context });
        expect(operationOut).toEqual(operation);
      });
    });

    describe('getSources', () => {
      it('should collect sources from a single pattern', () => {
        const source: IQuerySourceWrapper = <any> {
          source: {},
        };
        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );

        const sources = actor.getSources(pattern);
        expect(sources).toHaveLength(1);
        expect(sources[0]).toBe(source);
      });

      it('should collect sources from multiple patterns', () => {
        const source1: IQuerySourceWrapper = <any> {
          source: { id: 1 },
        };
        const source2: IQuerySourceWrapper = <any> {
          source: { id: 2 },
        };

        const pattern1 = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source1,
        );
        const pattern2 = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p2'), DF.variable('o2')),
          source2,
        );

        const operation = AF.createJoin([ pattern1, pattern2 ]);

        const sources = actor.getSources(operation);
        expect(sources).toHaveLength(2);
        expect(sources).toContainEqual(source1);
        expect(sources).toContainEqual(source2);
      });

      it('should deduplicate sources', () => {
        const source: IQuerySourceWrapper = <any> {
          source: {},
        };

        const pattern1 = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );
        const pattern2 = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p2'), DF.variable('o2')),
          source,
        );

        const operation = AF.createJoin([ pattern1, pattern2 ]);

        const sources = actor.getSources(operation);
        expect(sources).toHaveLength(1);
        expect(sources[0]).toBe(source);
      });

      it('should return empty array when no sources are present', () => {
        const operation = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));

        const sources = actor.getSources(operation);
        expect(sources).toHaveLength(0);
      });

      it('should collect sources from nested operations', () => {
        const source: IQuerySourceWrapper = <any> {
          source: {},
        };

        const pattern = assignOperationSource(
          AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
          source,
        );

        const operation = AF.createProject(
          AF.createDistinct(
            AF.createFilter(
              pattern,
              AF.createTermExpression(DF.variable('s')),
            ),
          ),
          [ DF.variable('s') ],
        );

        const sources = actor.getSources(operation);
        expect(sources).toHaveLength(1);
        expect(sources[0]).toBe(source);
      });
    });
  });
});
