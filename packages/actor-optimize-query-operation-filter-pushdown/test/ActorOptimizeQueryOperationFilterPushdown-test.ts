import { QuerySourceSparql } from '@comunica/actor-query-source-identify-hypermedia-sparql';
import { analyzeVariableNamesWithin } from '@comunica/bus-analyze-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import { Algebra, AlgebraFactory, algebraUtils } from '@comunica/utils-algebra';
import { assignOperationSource, getExpressionVariables } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import { ActorOptimizeQueryOperationFilterPushdown } from '../lib/ActorOptimizeQueryOperationFilterPushdown';
import '@comunica/utils-jest';

const AF = new AlgebraFactory();
const DF = new DataFactory();

describe('ActorOptimizeQueryOperationFilterPushdown', () => {
  let bus: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
  });

  describe('An ActorOptimizeQueryOperationFilterPushdown instance', () => {
    let actor: ActorOptimizeQueryOperationFilterPushdown;

    beforeEach(() => {
      actor = new ActorOptimizeQueryOperationFilterPushdown({
        name: 'actor',
        bus,
        aggressivePushdown: true,
        maxIterations: 10,
        splitConjunctive: true,
        mergeConjunctive: true,
        pushIntoLeftJoins: false,
        pushEqualityIntoPatterns: true,
      });
    });

    it('should not change operations without FILTER operations', async() => {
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
      await expect(actor.test({ context: new ActionContext(), operation: AF.createNop() })).resolves.toPassTestVoid();
    });

    describe('run', () => {
      it('for an operation without filter', async() => {
        const operationIn = AF.createNop();
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(operationIn);
      });

      it('for an operation with filter', async() => {
        const operationIn = AF.createFilter(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s'), DF.variable('p') ],
          ),
          AF.createTermExpression(DF.variable('s')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(AF.createProject(
          AF.createFilter(
            AF.createBgp([]),
            AF.createTermExpression(DF.variable('s')),
          ),
          [ DF.variable('s'), DF.variable('p') ],
        ));
      });

      it('for an operation with filter with aggressivePushdown false', async() => {
        actor = new ActorOptimizeQueryOperationFilterPushdown({
          name: 'actor',
          bus,
          aggressivePushdown: false,
          maxIterations: 10,
          splitConjunctive: true,
          mergeConjunctive: true,
          pushIntoLeftJoins: false,
          pushEqualityIntoPatterns: true,
        });

        const operationIn = AF.createFilter(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s'), DF.variable('p') ],
          ),
          AF.createTermExpression(DF.variable('s')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(operationIn);
      });

      it('for an operation with filter with source annotation without context', async() => {
        const src1 = <any> {
          source: {
            getSelectorShape() {
              return {};
            },
          },
        };
        const operationIn = AF.createFilter(
          AF.createProject(
            AF.createBgp([
              assignOperationSource(AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')), src1),
            ]),
            [ DF.variable('s'), DF.variable('p') ],
          ),
          AF.createTermExpression(DF.variable('s')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(AF.createProject(
          AF.createFilter(
            AF.createBgp([
              assignOperationSource(AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')), src1),
            ]),
            AF.createTermExpression(DF.variable('s')),
          ),
          [ DF.variable('s'), DF.variable('p') ],
        ));
      });

      it('for an operation with filter with source annotation with context', async() => {
        const src1 = <any> {
          source: {
            getSelectorShape() {
              return {};
            },
          },
          context: new ActionContext({ a: 'b' }),
        };
        const operationIn = AF.createFilter(
          AF.createProject(
            AF.createBgp([
              assignOperationSource(AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')), src1),
            ]),
            [ DF.variable('s'), DF.variable('p') ],
          ),
          AF.createTermExpression(DF.variable('s')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(AF.createProject(
          AF.createFilter(
            AF.createBgp([
              assignOperationSource(AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')), src1),
            ]),
            AF.createTermExpression(DF.variable('s')),
          ),
          [ DF.variable('s'), DF.variable('p') ],
        ));
      });

      it('for an operation with conjunctive filter', async() => {
        const operationIn = AF.createFilter(
          AF.createJoin([
            AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
            AF.createPattern(DF.variable('s2'), DF.namedNode('p'), DF.namedNode('o')),
          ]),
          AF.createOperatorExpression(
            '&&',
            [
              AF.createTermExpression(DF.variable('s1')),
              AF.createTermExpression(DF.variable('s2')),
            ],
          ),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(AF.createJoin([
          AF.createFilter(
            AF.createPattern(DF.variable('s2'), DF.namedNode('p'), DF.namedNode('o')),
            AF.createTermExpression(DF.variable('s2')),
          ),
          AF.createFilter(
            AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
            AF.createTermExpression(DF.variable('s1')),
          ),
        ]));
      });

      it('for an operation with conjunctive filter with splitConjunctive false', async() => {
        actor = new ActorOptimizeQueryOperationFilterPushdown({
          name: 'actor',
          bus,
          aggressivePushdown: true,
          maxIterations: 10,
          splitConjunctive: false,
          mergeConjunctive: true,
          pushIntoLeftJoins: false,
          pushEqualityIntoPatterns: true,
        });

        const operationIn = AF.createFilter(
          AF.createJoin([
            AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
            AF.createPattern(DF.variable('s2'), DF.namedNode('p'), DF.namedNode('o')),
          ]),
          AF.createOperatorExpression(
            '&&',
            [
              AF.createTermExpression(DF.variable('s1')),
              AF.createTermExpression(DF.variable('s2')),
            ],
          ),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(operationIn);
      });

      it('for an operation with nested filters', async() => {
        const operationIn = AF.createFilter(
          AF.createFilter(
            AF.createFilter(
              AF.createPattern(DF.variable('s1'), DF.variable('s2'), DF.variable('s3')),
              AF.createTermExpression(DF.variable('s3')),
            ),
            AF.createTermExpression(DF.variable('s2')),
          ),
          AF.createTermExpression(DF.variable('s1')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(AF.createFilter(
          AF.createPattern(DF.variable('s1'), DF.variable('s2'), DF.variable('s3')),
          AF.createOperatorExpression('&&', [
            AF.createTermExpression(DF.variable('s1')),
            AF.createOperatorExpression('&&', [
              AF.createTermExpression(DF.variable('s2')),
              AF.createTermExpression(DF.variable('s3')),
            ]),
          ]),
        ));
      });

      it('for an operation with nested filters with mergeConjunctive false', async() => {
        actor = new ActorOptimizeQueryOperationFilterPushdown({
          name: 'actor',
          bus,
          aggressivePushdown: true,
          maxIterations: 10,
          splitConjunctive: true,
          mergeConjunctive: false,
          pushIntoLeftJoins: false,
          pushEqualityIntoPatterns: true,
        });

        const operationIn = AF.createFilter(
          AF.createFilter(
            AF.createFilter(
              AF.createPattern(DF.variable('s1'), DF.variable('s2'), DF.variable('s3')),
              AF.createTermExpression(DF.variable('s3')),
            ),
            AF.createTermExpression(DF.variable('s2')),
          ),
          AF.createTermExpression(DF.variable('s1')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        // Filters that can not be pushed down are kept as they are
        expect(operationOut).toEqual(operationIn);
      });

      it('keeps the metadata of filters that are not pushed down', async() => {
        const operationIn = algebraUtils.withMetadata(AF.createFilter(
          AF.createJoin([
            AF.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
            AF.createPattern(DF.variable('c'), DF.namedNode('p'), DF.variable('d')),
          ]),
          AF.createOperatorExpression('=', [
            AF.createTermExpression(DF.variable('b')),
            AF.createTermExpression(DF.variable('d')),
          ]),
        ));
        operationIn.metadata.isHoistedLeftJoinFilter = true;
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: AF.createLeftJoin(
            AF.createPattern(DF.variable('a'), DF.namedNode('q'), DF.variable('c')),
            operationIn,
          ),
        });
        expect((<Algebra.LeftJoin> operationOut).input[1]).toEqual(operationIn);
        expect((<Algebra.LeftJoin> operationOut).input[1].metadata).toEqual({ isHoistedLeftJoinFilter: true });
      });

      it('keeps the metadata of filters that other filters are pushed through or merged into', async() => {
        const inner = algebraUtils.withMetadata(AF.createFilter(
          AF.createPattern(DF.variable('s1'), DF.variable('s2'), DF.variable('s3')),
          AF.createTermExpression(DF.variable('s3')),
        ));
        inner.metadata.x = 'y';
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: AF.createFilter(
            AF.createJoin([
              inner,
              AF.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
            ]),
            AF.createTermExpression(DF.variable('s1')),
          ),
        });
        expect(operationOut).toEqual(AF.createJoin([
          Object.assign(AF.createFilter(
            AF.createPattern(DF.variable('s1'), DF.variable('s2'), DF.variable('s3')),
            AF.createOperatorExpression('&&', [
              AF.createTermExpression(DF.variable('s3')),
              AF.createTermExpression(DF.variable('s1')),
            ]),
          ), { metadata: { x: 'y' }}),
          AF.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
        ]));
      });
    });

    describe('shouldAttemptPushDown', () => {
      beforeEach(() => {
        actor = new ActorOptimizeQueryOperationFilterPushdown({
          name: 'actor',
          bus,
          aggressivePushdown: false,
          maxIterations: 10,
          splitConjunctive: true,
          mergeConjunctive: true,
          pushIntoLeftJoins: true,
          pushEqualityIntoPatterns: true,
        });
      });

      it('returns true if aggressivePushdown is true', () => {
        actor = new ActorOptimizeQueryOperationFilterPushdown({
          name: 'actor',
          bus,
          aggressivePushdown: true,
          maxIterations: 10,
          splitConjunctive: true,
          mergeConjunctive: true,
          pushIntoLeftJoins: true,
          pushEqualityIntoPatterns: true,
        });
        const op = AF.createFilter(null!, null!);
        expect(actor.shouldAttemptPushDown(op, [], new Map())).toBeTruthy();
      });

      it('returns true if the filter is extremely selective (1)', () => {
        const op = AF.createFilter(AF.createNop(), AF.createOperatorExpression(
          '=',
          [
            AF.createTermExpression(DF.variable('s')),
            AF.createTermExpression(DF.namedNode('iri')),
          ],
        ));
        expect(actor.shouldAttemptPushDown(op, [], new Map())).toBeTruthy();
      });

      it('returns true if the filter is extremely selective (2)', () => {
        const op = AF.createFilter(AF.createNop(), AF.createOperatorExpression(
          '=',
          [
            AF.createTermExpression(DF.namedNode('iri')),
            AF.createTermExpression(DF.variable('s')),
          ],
        ));
        expect(actor.shouldAttemptPushDown(op, [], new Map())).toBeTruthy();
      });

      it('returns false if comunica supports the extensionFunction, but a source doesnt', async() => {
        const op = AF.createFilter(
          AF.createNop(),
          AF.createNamedExpression(DF.namedNode('https://example.com/functions#mock'), [
            AF.createTermExpression(DF.variable('a')),
            AF.createTermExpression(DF.variable('b')),
          ]),
        );
        const src = <any> {};
        const shapes = new Map();
        shapes.set(src, {
          type: 'operation',
          operation: { operationType: 'wildcard' },
          joinBindings: true,
        });
        const extensionFunctions = {
          'https://example.com/functions#mock': async(args: any) => args[0],
        };
        expect(actor.shouldAttemptPushDown(op, [ src ], shapes, extensionFunctions)).toBeFalsy();
      });

      it('returns true if both comunica and all sources support the extensionFunction', async() => {
        const op = AF.createFilter(
          AF.createNop(),
          AF.createNamedExpression(DF.namedNode('https://example.com/functions#mock'), [
            AF.createTermExpression(DF.variable('a')),
            AF.createTermExpression(DF.variable('b')),
          ]),
        );
        const src: IQuerySourceWrapper = {
          source: new QuerySourceSparql(
            'https://example.com/src',
            'https://example.com/src',
            new ActionContext(),
            <any> {},
            <any> {},
            'values',
            <any> {},
            <any> {},
            <any> {},
            false,
            64,
            10,
            true,
            true,
            0,
            false,
            { extensionFunctions: [ 'https://example.com/functions#mock' ]},
          ),
        };
        const extensionFunctions = {
          'https://example.com/functions#mock': async(args: any) => args[0],
        };
        const context = new ActionContext().set(KeysInitQuery.extensionFunctions, extensionFunctions);
        const shapes = new Map();
        shapes.set(src, await src.source.getSelectorShape(context));
        expect(actor.shouldAttemptPushDown(op, [ src ], shapes, extensionFunctions)).toBeTruthy();
      });

      it('returns true if comunica and some sources support the extensionFunction, but not all sources', async() => {
        const op = AF.createFilter(
          AF.createNop(),
          AF.createNamedExpression(DF.namedNode('https://example.com/functions#mock'), [
            AF.createTermExpression(DF.variable('a')),
            AF.createTermExpression(DF.variable('b')),
          ]),
        );
        const src1: IQuerySourceWrapper = {
          source: new QuerySourceSparql(
            'https://example.com/src',
            'https://example.com/src',
            new ActionContext(),
            <any> {},
            <any> {},
            'values',
            <any> {},
            <any> {},
            <any> {},
            false,
            64,
            10,
            true,
            true,
            0,
            false,
            { extensionFunctions: [ 'https://example.com/functions#mock' ]},
          ),
        };
        const src2 = <any> {};
        const extensionFunctions = {
          'https://example.com/functions#mock': async(args: any) => args[0],
        };
        const context = new ActionContext().set(KeysInitQuery.extensionFunctions, extensionFunctions);
        const shapes = new Map();
        shapes.set(src1, await src1.source.getSelectorShape(context));
        shapes.set(src2, {
          type: 'operation',
          operation: { operationType: 'wildcard' },
          joinBindings: true,
        });
        expect(actor.shouldAttemptPushDown(op, [ src1, src2 ], shapes, extensionFunctions)).toBeTruthy();
      });

      it('returns true if federated with filter support for one', () => {
        const src1 = <any> {};
        const src2 = <any> {};
        const op = AF.createFilter(
          AF.createJoin([
            assignOperationSource(
              AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
              src1,
            ),
            assignOperationSource(
              AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
              src2,
            ),
          ]),
          AF.createTermExpression(DF.variable('v')),
        );
        const shapes = new Map();
        shapes.set(src1, {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.NOP,
          },
        });
        shapes.set(src2, {
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.FILTER,
              },
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.JOIN,
              },
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.PATTERN,
              },
            },
          ],
        });
        expect(actor.shouldAttemptPushDown(op, [ src1, src2 ], shapes)).toBeTruthy();
      });

      it('returns false if federated with filter support for none', () => {
        const src1 = <any> {};
        const src2 = <any> {};
        const op = AF.createFilter(
          AF.createJoin([
            assignOperationSource(
              AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
              src1,
            ),
            assignOperationSource(
              AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
              src2,
            ),
          ]),
          AF.createTermExpression(DF.variable('v')),
        );
        const shapes = new Map();
        shapes.set(src1, {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.NOP,
          },
        });
        shapes.set(src2, {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.NOP,
          },
        });
        expect(actor.shouldAttemptPushDown(op, [ src1, src2 ], shapes)).toBeFalsy();
      });

      it('returns false otherwise', () => {
        const src1 = <any> {};
        const op = AF.createFilter(
          AF.createJoin([
            assignOperationSource(
              AF.createPattern(DF.variable('s1'), DF.namedNode('p'), DF.namedNode('o')),
              src1,
            ),
            assignOperationSource(
              AF.createPattern(DF.variable('s2'), DF.namedNode('p'), DF.namedNode('o')),
              src1,
            ),
          ]),
          AF.createTermExpression(DF.variable('v')),
        );
        const shapes = new Map();
        shapes.set(src1, {
          type: 'operation',
          operation: {
            operationType: 'type',
            type: Algebra.Types.PATTERN,
          },
        });
        expect(actor.shouldAttemptPushDown(op, [], shapes)).toBeFalsy();
      });
    });

    describe('getExpressionVariables', () => {
      it('returns undefined for aggregates', async() => {
        expect(() => getExpressionVariables(
          AF.createAggregateExpression('sum', AF.createTermExpression(DF.namedNode('s')), true),
        )).toThrow(`Getting expression variables is not supported for aggregate`);
      });

      it('returns undefined for wildcard', async() => {
        expect(() => getExpressionVariables(
          AF.createWildcardExpression(),
        )).toThrow(`Getting expression variables is not supported for wildcard`);
      });

      it('returns undefined for existence', async() => {
        expect(getExpressionVariables(
          AF.createExistenceExpression(false, AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.variable('o'))),
        )).toEqual([
          DF.variable('p'),
          DF.variable('o'),
        ]);
      });

      it('returns empty array for a named expression', async() => {
        expect(getExpressionVariables(
          AF.createNamedExpression(DF.namedNode('s'), []),
        )).toEqual([]);
      });

      it('returns variables from a named expression', async() => {
        expect(getExpressionVariables(
          AF.createNamedExpression(DF.namedNode('http://example.org/function'), [
            AF.createTermExpression(DF.variable('label')),
          ]),
        )).toEqual([ DF.variable('label') ]);
      });

      it('deduplicates variables from a named expression', async() => {
        expect(getExpressionVariables(
          AF.createNamedExpression(DF.namedNode('http://example.org/function'), [
            AF.createTermExpression(DF.variable('label')),
            AF.createTermExpression(DF.variable('label')),
          ]),
        )).toEqual([ DF.variable('label') ]);
      });

      it('collects variables from nested expressions in a named expression', async() => {
        expect(getExpressionVariables(
          AF.createNamedExpression(DF.namedNode('http://example.org/function'), [
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('a')),
              AF.createTermExpression(DF.variable('b')),
            ]),
            AF.createTermExpression(DF.variable('a')),
          ]),
        )).toEqual([ DF.variable('a'), DF.variable('b') ]);
      });

      it('returns a variable for a term expression with a variable', async() => {
        expect(getExpressionVariables(
          AF.createTermExpression(DF.variable('s')),
        )).toEqual([ DF.variable('s') ]);
      });

      it('returns an empty array for a term expression with a named node', async() => {
        expect(getExpressionVariables(
          AF.createTermExpression(DF.namedNode('s')),
        )).toEqual([]);
      });

      it('returns for an operator expression with variables', async() => {
        expect(getExpressionVariables(
          AF.createOperatorExpression('+', [
            AF.createTermExpression(DF.variable('a')),
            AF.createTermExpression(DF.variable('b')),
          ]),
        )).toEqual([ DF.variable('a'), DF.variable('b') ]);
      });

      it('returns for an operator expression with duplicate variables', async() => {
        expect(getExpressionVariables(
          AF.createOperatorExpression('+', [
            AF.createTermExpression(DF.variable('a')),
            AF.createTermExpression(DF.variable('a')),
          ]),
        )).toEqual([ DF.variable('a') ]);
      });

      it('returns for a nested operator expression with variables', async() => {
        expect(getExpressionVariables(
          AF.createOperatorExpression('+', [
            AF.createTermExpression(DF.variable('a')),
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('b')),
              AF.createTermExpression(DF.variable('c')),
            ]),
          ]),
        )).toEqual([ DF.variable('a'), DF.variable('b'), DF.variable('c') ]);
      });

      it('returns for a nested operator expression with mixed terms', async() => {
        expect(getExpressionVariables(
          AF.createOperatorExpression('+', [
            AF.createTermExpression(DF.blankNode('a')),
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.namedNode('b')),
              AF.createTermExpression(DF.variable('c')),
            ]),
          ]),
        )).toEqual([ DF.variable('c') ]);
      });
    });

    describe('bindsSharedVariables', () => {
      it('should check if a join entry binds the variables that other entries bind', () => {
        const optional = AF.createLeftJoin(
          AF.createPattern(DF.variable('x'), DF.namedNode('q'), DF.variable('c')),
          AF.createPattern(DF.variable('c'), DF.namedNode('r'), DF.variable('d')),
        );
        const pattern = AF.createPattern(DF.variable('x'), DF.namedNode('p'), DF.variable('d'));
        expect(actor.bindsSharedVariables([ pattern, optional ], 0, [ DF.variable('d') ])).toBe(true);
        expect(actor.bindsSharedVariables([ pattern, optional ], 1, [ DF.variable('d') ])).toBe(false);
      });

      it('should accept variables that no join entry binds', () => {
        const pattern = AF.createPattern(DF.variable('x'), DF.namedNode('p'), DF.variable('y'));
        expect(actor.bindsSharedVariables([ pattern ], 0, [ DF.variable('d') ])).toBe(true);
      });
    });

    describe('getPushableJoinEntries', () => {
      it('should use the syntax of the entries by default', () => {
        const pattern = AF.createPattern(DF.variable('x'), DF.namedNode('p'), DF.variable('y'));
        const other = AF.createPattern(DF.variable('x'), DF.namedNode('q'), DF.variable('z'));
        expect(actor.getPushableJoinEntries([ pattern ], [ pattern, other ], [ DF.variable('y') ]))
          .toEqual([ pattern ]);
      });
    });

    describe('getOverlappingOperations', () => {
      it('should split entries by their in-scope variables by default', () => {
        const pattern = AF.createPattern(DF.variable('x'), DF.namedNode('p'), DF.variable('y'));
        const other = AF.createPattern(DF.variable('z'), DF.namedNode('p'), DF.variable('w'));
        expect((<any> actor).getOverlappingOperations(AF.createJoin([ pattern, other ]), [ DF.variable('y') ]))
          .toEqual({ fullyOverlapping: [ pattern ], partiallyOverlapping: [], notOverlapping: [ other ]});
      });
    });

    describe('filterPushdown', () => {
      function filterPushdown(
        expression: Algebra.Expression,
        operation: Algebra.Operation,
      ) {
        return actor.filterPushdown(
          expression,
          getExpressionVariables(expression),
          operation,
          AF,
          new ActionContext(),
        );
      }

      describe('for an operation containing a SERVICE clause with a variable target', () => {
        const servicePattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('v'));

        it('is not pushed down into a join', async() => {
          const service = AF.createService(servicePattern, DF.variable('e'));
          const other = AF.createPattern(DF.variable('a'), DF.variable('b'), DF.variable('v'));
          const join = AF.createJoin([ service, other ]);
          const expression = AF.createTermExpression(DF.variable('v'));
          expect(filterPushdown(expression, join)).toEqual([ false, AF.createFilter(join, expression) ]);
        });

        it('is not pushed down into a union', async() => {
          const service = AF.createService(servicePattern, DF.variable('e'));
          const other = AF.createPattern(DF.variable('a'), DF.variable('b'), DF.variable('v'));
          const union = AF.createUnion([ service, other ]);
          const expression = AF.createTermExpression(DF.variable('v'));
          expect(filterPushdown(expression, union)).toEqual([ false, AF.createFilter(union, expression) ]);
        });

        it('is pushed down when the SERVICE target is an IRI', async() => {
          const service = AF.createService(servicePattern, DF.namedNode('http://example.org/sparql'));
          const join = AF.createJoin([ service ]);
          const expression = AF.createTermExpression(DF.variable('v'));
          expect(filterPushdown(expression, join)[0]).toBe(true);
        });
      });

      describe('for an extend operation', () => {
        it('is pushed down when variables do not overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.namedNode('s')),
            AF.createExtend(AF.createBgp([]), DF.variable('v'), AF.createTermExpression(DF.namedNode('o'))),
          )).toEqual([ true, AF.createExtend(
            AF.createFilter(AF.createBgp([]), AF.createTermExpression(DF.namedNode('s'))),
            DF.variable('v'),
            AF.createTermExpression(DF.namedNode('o')),
          ) ]);
        });

        it('is not pushed down when variables overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('v')),
            AF.createExtend(AF.createBgp([]), DF.variable('v'), AF.createTermExpression(DF.namedNode('o'))),
          )).toEqual([ false, AF.createFilter(
            AF.createExtend(
              AF.createBgp([]),
              DF.variable('v'),
              AF.createTermExpression(DF.namedNode('o')),
            ),
            AF.createTermExpression(DF.variable('v')),
          ) ]);
        });

        it('is replaced with a no-op for FILTER(false)', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.literal('false')),
            AF.createExtend(AF.createBgp([]), DF.variable('v'), AF.createTermExpression(DF.namedNode('o'))),
          )).toEqual([ true, AF.createUnion([]) ]);
        });
      });

      describe('for a filter operation', () => {
        it('is not pushed down when variables do not overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('a')),
            AF.createFilter(AF.createBgp([]), AF.createTermExpression(DF.variable('b'))),
          )).toEqual([ false, AF.createFilter(
            AF.createFilter(AF.createBgp([]), AF.createTermExpression(DF.variable('a'))),
            AF.createTermExpression(DF.variable('b')),
          ) ]);
        });

        it('is pushed down without going deeper when variables overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('a')),
            AF.createFilter(
              AF.createBgp([]),
              AF.createOperatorExpression('id', [ AF.createTermExpression(DF.variable('a')) ]),
            ),
          )).toEqual([ false, AF.createFilter(
            AF.createFilter(AF.createBgp([]), AF.createTermExpression(DF.variable('a'))),
            AF.createOperatorExpression('id', [ AF.createTermExpression(DF.variable('a')) ]),
          ) ]);
        });

        it('is pushed down deeper when variables overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('a')),
            AF.createFilter(
              AF.createJoin([
                AF.createPattern(DF.variable('a'), DF.variable('a'), DF.variable('a')),
                AF.createPattern(DF.variable('b'), DF.variable('b'), DF.variable('b')),
              ]),
              AF.createOperatorExpression('id', [ AF.createTermExpression(DF.variable('a')) ]),
            ),
          )).toEqual([ true, AF.createFilter(
            AF.createJoin([
              AF.createFilter(
                AF.createPattern(DF.variable('a'), DF.variable('a'), DF.variable('a')),
                AF.createTermExpression(DF.variable('a')),
              ),
              AF.createPattern(DF.variable('b'), DF.variable('b'), DF.variable('b')),
            ]),
            AF.createOperatorExpression('id', [ AF.createTermExpression(DF.variable('a')) ]),
          ) ]);
        });

        it('is replaced with a no-op  for FILTER(false)', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.literal('false')),
            AF.createFilter(AF.createBgp([]), AF.createTermExpression(DF.variable('b'))),
          )).toEqual([ true, AF.createUnion([]) ]);
        });

        it('is not pushed down for existence expressions', async() => {
          expect(filterPushdown(
            AF.createExistenceExpression(false, AF.createNop()),
            AF.createJoin([
              AF.createPattern(DF.variable('a'), DF.variable('a'), DF.variable('a')),
              AF.createPattern(DF.variable('b'), DF.variable('b'), DF.variable('b')),
            ]),
          )).toEqual([ false, AF.createFilter(
            AF.createJoin([
              AF.createPattern(DF.variable('a'), DF.variable('a'), DF.variable('a')),
              AF.createPattern(DF.variable('b'), DF.variable('b'), DF.variable('b')),
            ]),
            AF.createExistenceExpression(false, AF.createNop()),
          ) ]);
        });
      });

      describe('for a join operation', () => {
        it('pushes a named function filter only into the join operand binding its argument', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), [
            AF.createTermExpression(DF.variable('label')),
          ]);
          const personPattern = AF.createPattern(
            DF.variable('person'),
            DF.namedNode('http://example.org/type'),
            DF.namedNode('http://example.org/Painter'),
          );
          const labelPattern = AF.createPattern(
            DF.variable('person'),
            DF.namedNode('http://example.org/label'),
            DF.variable('label'),
          );

          expect(filterPushdown(
            expression,
            AF.createJoin([ personPattern, labelPattern ]),
          )).toEqual([ true, AF.createJoin([
            AF.createFilter(labelPattern, expression),
            personPattern,
          ]) ]);
        });

        it('is pushed down into an entry that appears twice', async() => {
          const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.namedNode('o'));
          const expression = AF.createTermExpression(DF.variable('s'));
          expect(filterPushdown(expression, AF.createJoin([ pattern, pattern ]))).toEqual([ true, AF.createJoin([
            AF.createFilter(pattern, expression),
            AF.createFilter(pattern, expression),
          ]) ]);
        });

        it('is pushed down for fully-overlapping variables', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ true, AF.createJoin([
            AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createTermExpression(DF.variable('s')),
            ),
            AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
              AF.createTermExpression(DF.variable('s')),
            ),
          ]) ]);
        });

        it('is not pushed down for partially-overlapping variables', async() => {
          expect(filterPushdown(
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('s')),
              AF.createTermExpression(DF.variable('x')),
            ]),
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ false, AF.createFilter(
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('s')),
              AF.createTermExpression(DF.variable('x')),
            ]),
          ) ]);
        });

        it('is replaced with a no-op for FILTER(false)', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.literal('false')),
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ true, AF.createUnion([]) ]);
        });

        it('is kept for non-overlapping variables', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('a')),
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.namedNode('p1'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ false, AF.createFilter(
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.namedNode('p1'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
            AF.createTermExpression(DF.variable('a')),
          ) ]);
        });

        it('is only pushed down into fully-overlapping entries if others overlap partially or not', async() => {
          expect(filterPushdown(
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('s')),
              AF.createTermExpression(DF.variable('x')),
            ]),
            AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
              AF.createPattern(DF.variable('s'), DF.variable('x'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('a'), DF.variable('b'), DF.namedNode('o1')),
            ]),
          )).toEqual([ true, AF.createJoin([
            // Fully overlapping
            AF.createJoin([
              AF.createFilter(
                AF.createPattern(DF.variable('s'), DF.variable('x'), DF.namedNode('o1')),
                AF.createOperatorExpression('+', [
                  AF.createTermExpression(DF.variable('s')),
                  AF.createTermExpression(DF.variable('x')),
                ]),
              ),
            ]),
            // Partially overlapping, which would see ?x as unbound
            AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            // Not overlapping
            AF.createPattern(DF.variable('a'), DF.variable('b'), DF.namedNode('o1')),
          ]) ]);
        });

        it('is not pushed down into entries that may not bind variables that other entries bind', async() => {
          const pattern = AF.createPattern(DF.variable('x'), DF.namedNode('p'), DF.variable('d'));
          const optional = AF.createLeftJoin(
            AF.createPattern(DF.variable('x'), DF.namedNode('q'), DF.variable('c')),
            AF.createPattern(DF.variable('c'), DF.namedNode('r'), DF.variable('d')),
          );
          const expression = AF.createTermExpression(DF.variable('d'));
          expect(filterPushdown(expression, AF.createJoin([ pattern, optional ])))
            .toEqual([ true, AF.createJoin([ AF.createFilter(pattern, expression), optional ]) ]);
        });

        it('is pushed down into entries that the analysis finds to bind the variables', async() => {
          const pattern = AF.createPattern(DF.variable('x'), DF.namedNode('p'), DF.variable('d'));
          const branch1 = AF.createPattern(DF.variable('x'), DF.namedNode('q'), DF.variable('d'));
          const branch2 = AF.createPattern(DF.variable('x'), DF.namedNode('r'), DF.variable('d'));
          const union = AF.createUnion([ branch1, branch2 ]);
          const join = AF.createJoin([ pattern, union ]);
          const mediator: any = {
            mediate: async(action: object) =>
              ({ ...action, value: [{ variable: DF.variable('d'), canBeUndef: false }]}),
          };
          const context = new ActionContext();
          const expression = AF.createTermExpression(DF.variable('d'));
          expect(actor.filterPushdown(
            expression,
            [ DF.variable('d') ],
            join,
            AF,
            context,
            await analyzeVariableNamesWithin(mediator, join, context),
          )).toEqual([ true, AF.createJoin([
            AF.createFilter(pattern, expression),
            AF.createUnion([ AF.createFilter(branch1, expression), AF.createFilter(branch2, expression) ]),
          ]) ]);
        });

        it('is pushed down into an entry if the analysis finds that no other entry binds the variables', async() => {
          const optional = AF.createLeftJoin(
            AF.createPattern(DF.variable('x'), DF.namedNode('q'), DF.variable('c')),
            AF.createPattern(DF.variable('c'), DF.namedNode('r'), DF.variable('d')),
          );
          const values = AF.createValues([ DF.variable('x'), DF.variable('d') ], [{ x: DF.namedNode('a') }]);
          const join = AF.createJoin([ optional, values ]);
          const mediator: any = {
            mediate: async({ operation }: { operation: Algebra.Operation }) => ({
              value: operation === values ?
                  [{ variable: DF.variable('x'), canBeUndef: false }] :
                  [{ variable: DF.variable('d'), canBeUndef: true }],
            }),
          };
          const context = new ActionContext();
          const expression = AF.createTermExpression(DF.variable('d'));
          expect(actor.filterPushdown(
            expression,
            [ DF.variable('d') ],
            join,
            AF,
            context,
            await analyzeVariableNamesWithin(mediator, join, context),
          )).toEqual([ true, AF.createJoin([ AF.createJoin([ AF.createFilter(optional, expression) ]), values ]) ]);
        });

        it('is kept over the overlapping entries if none binds the variables that other entries bind', async() => {
          const optional1 = AF.createLeftJoin(
            AF.createPattern(DF.variable('x'), DF.namedNode('q'), DF.variable('c')),
            AF.createPattern(DF.variable('c'), DF.namedNode('r'), DF.variable('d')),
          );
          const optional2 = AF.createLeftJoin(
            AF.createPattern(DF.variable('x'), DF.namedNode('p'), DF.variable('e')),
            AF.createPattern(DF.variable('e'), DF.namedNode('s'), DF.variable('d')),
          );
          const pattern = AF.createPattern(DF.variable('y'), DF.namedNode('t'), DF.variable('z'));
          const expression = AF.createTermExpression(DF.variable('d'));
          expect(filterPushdown(expression, AF.createJoin([ optional1, pattern, optional2 ])))
            .toEqual([ true, AF.createJoin([
              AF.createFilter(AF.createJoin([ optional1, optional2 ], false), expression),
              pattern,
            ]) ]);
        });

        it('is not pushed down for for empty joins', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createJoin([]),
          )).toEqual([ false, AF.createFilter(
            AF.createJoin([]),
            AF.createTermExpression(DF.variable('s')),
          ) ]);
        });

        it('is not pushed down for expressions without variables', async() => {
          const expression = AF.createOperatorExpression('<', [
            AF.createOperatorExpression('rand', []),
            AF.createTermExpression(DF.literal('0.5', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal'))),
          ]);
          const join = AF.createJoin([
            AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
          ]);
          expect(filterPushdown(expression, join)).toEqual([ false, AF.createFilter(join, expression) ]);
        });

        it('is not pushed down for named expressions without arguments', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), []);
          const join = AF.createJoin([
            AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
          ]);
          expect(filterPushdown(expression, join)).toEqual([ false, AF.createFilter(join, expression) ]);
        });
      });

      describe('for a nop operation', () => {
        it('is kept for expressions with variables', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createNop(),
          )).toEqual([ false, AF.createFilter(AF.createNop(), AF.createTermExpression(DF.variable('s'))) ]);
        });

        it('is kept for expressions without variables', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), []);
          expect(filterPushdown(
            expression,
            AF.createNop(),
          )).toEqual([ false, AF.createFilter(AF.createNop(), expression) ]);
        });
      });

      describe('for a project operation', () => {
        it('is pushed down when variables overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createProject(
              AF.createBgp([]),
              [ DF.variable('s'), DF.variable('p') ],
            ),
          )).toEqual([ true, AF.createProject(
            AF.createFilter(
              AF.createBgp([]),
              AF.createTermExpression(DF.variable('s')),
            ),
            [ DF.variable('s'), DF.variable('p') ],
          ) ]);
        });

        it('is replaced with a no-op for FILTER(false)', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.literal('false')),
            AF.createProject(
              AF.createBgp([]),
              [ DF.variable('s'), DF.variable('p') ],
            ),
          )).toEqual([ true, AF.createUnion([]) ]);
        });

        it('is kept when variables do not overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createProject(
              AF.createBgp([]),
              [ DF.variable('a') ],
            ),
          )).toEqual([ false, AF.createFilter(
            AF.createProject(
              AF.createBgp([]),
              [ DF.variable('a') ],
            ),
            AF.createTermExpression(DF.variable('s')),
          ) ]);
        });

        it('is kept when only some variables are projected', async() => {
          const expression = AF.createOperatorExpression('+', [
            AF.createTermExpression(DF.variable('s')),
            AF.createTermExpression(DF.variable('a')),
          ]);
          const project = AF.createProject(AF.createBgp([]), [ DF.variable('a') ]);
          expect(filterPushdown(expression, project)).toEqual([ false, AF.createFilter(project, expression) ]);
        });

        it('is pushed down for expressions without variables', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), []);
          expect(filterPushdown(
            expression,
            AF.createProject(
              AF.createBgp([]),
              [ DF.variable('a') ],
            ),
          )).toEqual([ true, AF.createProject(
            AF.createFilter(AF.createBgp([]), expression),
            [ DF.variable('a') ],
          ) ]);
        });

        it('is pushed down for named expressions using projected variables', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), [
            AF.createTermExpression(DF.variable('a')),
          ]);
          expect(filterPushdown(
            expression,
            AF.createProject(
              AF.createBgp([]),
              [ DF.variable('a') ],
            ),
          )).toEqual([ true, AF.createProject(
            AF.createFilter(AF.createBgp([]), expression),
            [ DF.variable('a') ],
          ) ]);
        });
      });

      describe('for a union operation', () => {
        it('is pushed down into all entries for expressions without variables', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), []);
          expect(filterPushdown(
            expression,
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ true, AF.createUnion([
            AF.createFilter(AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')), expression),
            AF.createFilter(AF.createPattern(DF.variable('a'), DF.namedNode('p2'), DF.namedNode('o2')), expression),
          ]) ]);
        });

        it('is pushed down for fully-overlapping variables', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ true, AF.createUnion([
            AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createTermExpression(DF.variable('s')),
            ),
            AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
              AF.createTermExpression(DF.variable('s')),
            ),
          ]) ]);
        });

        it('is not pushed down for partially-overlapping variables', async() => {
          expect(filterPushdown(
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('s')),
              AF.createTermExpression(DF.variable('x')),
            ]),
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ false, AF.createFilter(
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('s')),
              AF.createTermExpression(DF.variable('x')),
            ]),
          ) ]);
        });

        it('is replaced with a no-op for FILTER(false)', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.literal('false')),
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ true, AF.createUnion([]) ]);
        });

        it('is kept for non-overlapping variables', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('a')),
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.namedNode('p1'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
          )).toEqual([ false, AF.createFilter(
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.namedNode('p1'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ]),
            AF.createTermExpression(DF.variable('a')),
          ) ]);
        });

        it('is pushed down for fully-, partially-, and not-overlapping variables', async() => {
          expect(filterPushdown(
            AF.createOperatorExpression('+', [
              AF.createTermExpression(DF.variable('s')),
              AF.createTermExpression(DF.variable('x')),
            ]),
            AF.createUnion([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
              AF.createPattern(DF.variable('s'), DF.variable('x'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('a'), DF.variable('b'), DF.namedNode('o1')),
            ]),
          )).toEqual([ true, AF.createUnion([
            // Fully overlapping
            AF.createUnion([
              AF.createFilter(
                AF.createPattern(DF.variable('s'), DF.variable('x'), DF.namedNode('o1')),
                AF.createOperatorExpression('+', [
                  AF.createTermExpression(DF.variable('s')),
                  AF.createTermExpression(DF.variable('x')),
                ]),
              ),
            ]),
            // Partially and not overlapping
            AF.createFilter(
              AF.createUnion([
                AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
                AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
                AF.createPattern(DF.variable('a'), DF.variable('b'), DF.namedNode('o1')),
              ]),
              AF.createOperatorExpression('+', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.variable('x')),
              ]),
            ),
          ]) ]);
        });
      });

      describe('for a values operation', () => {
        it('is kept when variables overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createValues(
              [ DF.variable('s'), DF.variable('p') ],
              [],
            ),
          )).toEqual([ false, AF.createFilter(
            AF.createValues(
              [ DF.variable('s'), DF.variable('p') ],
              [],
            ),
            AF.createTermExpression(DF.variable('s')),
          ) ]);
        });

        it('is replaced with a no-op for FILTER(false)', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.literal('false')),
            AF.createValues(
              [ DF.variable('s'), DF.variable('p') ],
              [],
            ),
          )).toEqual([ true, AF.createUnion([]) ]);
        });

        it('is kept when variables do not overlap', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createValues(
              [ DF.variable('a') ],
              [],
            ),
          )).toEqual([ false, AF.createFilter(
            AF.createValues(
              [ DF.variable('a') ],
              [],
            ),
            AF.createTermExpression(DF.variable('s')),
          ) ]);
        });

        it('is kept for expressions without variables', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), []);
          expect(filterPushdown(
            expression,
            AF.createValues(
              [ DF.variable('a') ],
              [],
            ),
          )).toEqual([ false, AF.createFilter(
            AF.createValues(
              [ DF.variable('a') ],
              [],
            ),
            expression,
          ) ]);
        });

        it('is kept for named expressions using its variables', async() => {
          const expression = AF.createNamedExpression(DF.namedNode('http://example.org/function'), [
            AF.createTermExpression(DF.variable('a')),
          ]);
          expect(filterPushdown(
            expression,
            AF.createValues(
              [ DF.variable('a') ],
              [],
            ),
          )).toEqual([ false, AF.createFilter(
            AF.createValues(
              [ DF.variable('a') ],
              [],
            ),
            expression,
          ) ]);
        });
      });

      describe('for a left-join operation', () => {
        describe('with pushIntoLeftJoins false', () => {
          it('is not pushed down', async() => {
            expect(filterPushdown(
              AF.createTermExpression(DF.variable('s')),
              AF.createLeftJoin(
                AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
                AF.createPattern(DF.variable('so'), DF.namedNode('p2'), DF.namedNode('o2')),
              ),
            )).toEqual([ false, AF.createFilter(
              AF.createLeftJoin(
                AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
                AF.createPattern(DF.variable('so'), DF.namedNode('p2'), DF.namedNode('o2')),
              ),
              AF.createTermExpression(DF.variable('s')),
            ) ]);
          });
        });

        describe('with pushIntoLeftJoins true', () => {
          beforeEach(() => {
            actor = new ActorOptimizeQueryOperationFilterPushdown({
              name: 'actor',
              bus,
              aggressivePushdown: true,
              maxIterations: 10,
              splitConjunctive: true,
              mergeConjunctive: true,
              pushIntoLeftJoins: true,
              pushEqualityIntoPatterns: true,
            });
          });

          it('is pushed down when right variables do no intersect', async() => {
            expect(filterPushdown(
              AF.createTermExpression(DF.variable('s')),
              AF.createLeftJoin(
                AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
                AF.createPattern(DF.variable('so'), DF.namedNode('p2'), DF.namedNode('o2')),
              ),
            )).toEqual([ true, AF.createLeftJoin(
              AF.createFilter(
                AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
                AF.createTermExpression(DF.variable('s')),
              ),
              AF.createPattern(DF.variable('so'), DF.namedNode('p2'), DF.namedNode('o2')),
            ) ]);
          });

          it('is pushed down when the intersecting right variables are certainly bound on the left', async() => {
            expect(filterPushdown(
              AF.createTermExpression(DF.variable('s')),
              AF.createLeftJoin(
                AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
                AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
              ),
            )).toEqual([ true, AF.createLeftJoin(
              AF.createFilter(
                AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
                AF.createTermExpression(DF.variable('s')),
              ),
              AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2')),
            ) ]);
          });

          it('is not pushed down when right variables intersect variables the left may not bind', async() => {
            const left = AF.createLeftJoin(
              AF.createPattern(DF.variable('x'), DF.variable('p'), DF.namedNode('o1')),
              AF.createPattern(DF.variable('x'), DF.namedNode('p1'), DF.variable('s')),
            );
            const right = AF.createPattern(DF.variable('s'), DF.namedNode('p2'), DF.namedNode('o2'));
            const expression = AF.createTermExpression(DF.variable('s'));
            expect(filterPushdown(expression, AF.createLeftJoin(left, right)))
              .toEqual([ false, AF.createFilter(AF.createLeftJoin(left, right), expression) ]);
          });
        });
      });

      describe('for a pattern operation', () => {
        describe('with pushEqualityIntoPatterns true', () => {
          it('is pushed down for ?s=<s>', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            )).toEqual([ true, AF.createJoin([
              AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createValues(
                [ DF.variable('s') ],
                [{ s: DF.namedNode('s') }],
              ),
            ]) ]);
          });

          it('is pushed down for ?s=<s>, and keeps source annotations', async() => {
            const src1 = <any> {};
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
              assignOperationSource(AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')), src1),
            )).toEqual([ true, AF.createJoin([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o1')), src1),
              AF.createValues(
                [ DF.variable('s') ],
                [{ s: DF.namedNode('s') }],
              ),
            ]) ]);
          });

          it('is pushed down for ?s=<s> into quoted triple', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
              AF.createPattern(
                DF.quad(DF.variable('s'), DF.variable('s'), DF.variable('s')),
                DF.variable('p'),
                DF.namedNode('o1'),
              ),
            )).toEqual([ true, AF.createJoin([
              AF.createPattern(
                DF.quad(DF.namedNode('s'), DF.namedNode('s'), DF.namedNode('s')),
                DF.variable('p'),
                DF.namedNode('o1'),
              ),
              AF.createValues(
                [ DF.variable('s') ],
                [{ s: DF.namedNode('s') }],
              ),
            ]) ]);
          });

          it('is pushed down for <s>=?s', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.namedNode('s')),
                AF.createTermExpression(DF.variable('s')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            )).toEqual([ true, AF.createJoin([
              AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createValues(
                [ DF.variable('s') ],
                [{ s: DF.namedNode('s') }],
              ),
            ]) ]);
          });

          it('is pushed down for ?s=_:s', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.blankNode('s')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            )).toEqual([ true, AF.createJoin([
              AF.createPattern(DF.blankNode('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createValues(
                [ DF.variable('s') ],
                [{ s: <any> DF.blankNode('s') }],
              ),
            ]) ]);
          });

          it('is pushed down for ?o="o"', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createTermExpression(DF.literal('o')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            )).toEqual([ true, AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.literal('o')),
              AF.createValues(
                [ DF.variable('o') ],
                [{ o: DF.literal('o') }],
              ),
            ]) ]);
          });

          it('is pushed down for "o"=?o', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.literal('o')),
                AF.createTermExpression(DF.variable('o')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            )).toEqual([ true, AF.createJoin([
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.literal('o')),
              AF.createValues(
                [ DF.variable('o') ],
                [{ o: DF.literal('o') }],
              ),
            ]) ]);
          });

          it('is not pushed down for ?sother=<sother>', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('sother')),
                AF.createTermExpression(DF.namedNode('sother')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            )).toEqual([ false, AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('sother')),
                AF.createTermExpression(DF.namedNode('sother')),
              ]),
            ) ]);
          });

          it('is not pushed down for ?o="01"^xsd:number', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createTermExpression(DF.literal('o', DF.namedNode('http://www.w3.org/2001/XMLSchema#number'))),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            )).toEqual([ false, AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createTermExpression(DF.literal('o', DF.namedNode('http://www.w3.org/2001/XMLSchema#number'))),
              ]),
            ) ]);
          });

          it('is not pushed down for "01"^xsd:number=?o', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.literal('o', DF.namedNode('http://www.w3.org/2001/XMLSchema#number'))),
                AF.createTermExpression(DF.variable('o')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            )).toEqual([ false, AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.literal('o', DF.namedNode('http://www.w3.org/2001/XMLSchema#number'))),
                AF.createTermExpression(DF.variable('o')),
              ]),
            ) ]);
          });

          it('is not pushed down for ?o=("a" + "b")', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createOperatorExpression('+', [
                  AF.createTermExpression(DF.literal('a')),
                  AF.createTermExpression(DF.literal('b')),
                ]),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            )).toEqual([ false, AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createOperatorExpression('+', [
                  AF.createTermExpression(DF.literal('a')),
                  AF.createTermExpression(DF.literal('b')),
                ]),
              ]),
            ) ]);
          });

          it('is not pushed down for ("a" + "b")=?o', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createOperatorExpression('+', [
                  AF.createTermExpression(DF.literal('a')),
                  AF.createTermExpression(DF.literal('b')),
                ]),
                AF.createTermExpression(DF.variable('o')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            )).toEqual([ false, AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
              AF.createOperatorExpression('=', [
                AF.createOperatorExpression('+', [
                  AF.createTermExpression(DF.literal('a')),
                  AF.createTermExpression(DF.literal('b')),
                ]),
                AF.createTermExpression(DF.variable('o')),
              ]),
            ) ]);
          });
        });

        describe('with pushEqualityIntoPatterns false', () => {
          beforeEach(() => {
            actor = new ActorOptimizeQueryOperationFilterPushdown({
              name: 'actor',
              bus,
              aggressivePushdown: true,
              maxIterations: 10,
              splitConjunctive: true,
              mergeConjunctive: true,
              pushIntoLeftJoins: true,
              pushEqualityIntoPatterns: false,
            });
          });

          it('is pushed down for ?s=<s>', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
            )).toEqual([ false, AF.createFilter(
              AF.createPattern(DF.variable('s'), DF.variable('p'), DF.namedNode('o1')),
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
            ) ]);
          });
        });
      });

      describe('for a path operation', () => {
        describe('with pushEqualityIntoPatterns true', () => {
          it('is pushed down for ?s=<s>', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.namedNode('o1')),
            )).toEqual([ true, AF.createJoin([
              AF.createPath(DF.namedNode('s'), AF.createNps([]), DF.namedNode('o1')),
              AF.createValues(
                [ DF.variable('s') ],
                [{ s: DF.namedNode('s') }],
              ),
            ]) ]);
          });

          it('is pushed down for <s>=?s', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.namedNode('s')),
                AF.createTermExpression(DF.variable('s')),
              ]),
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.namedNode('o1')),
            )).toEqual([ true, AF.createJoin([
              AF.createPath(DF.namedNode('s'), AF.createNps([]), DF.namedNode('o1')),
              AF.createValues(
                [ DF.variable('s') ],
                [{ s: DF.namedNode('s') }],
              ),
            ]) ]);
          });

          it('is pushed down for ?o="o"', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createTermExpression(DF.literal('o')),
              ]),
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.variable('o')),
            )).toEqual([ true, AF.createJoin([
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.literal('o')),
              AF.createValues(
                [ DF.variable('o') ],
                [{ o: DF.literal('o') }],
              ),
            ]) ]);
          });

          it('is pushed down for "o"=?o', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.literal('o')),
                AF.createTermExpression(DF.variable('o')),
              ]),
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.variable('o')),
            )).toEqual([ true, AF.createJoin([
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.literal('o')),
              AF.createValues(
                [ DF.variable('o') ],
                [{ o: DF.literal('o') }],
              ),
            ]) ]);
          });

          it('is not pushed down for ?o="01"^xsd:number', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createTermExpression(DF.literal('o', DF.namedNode('http://www.w3.org/2001/XMLSchema#number'))),
              ]),
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.variable('o')),
            )).toEqual([ false, AF.createFilter(
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.variable('o')),
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('o')),
                AF.createTermExpression(DF.literal('o', DF.namedNode('http://www.w3.org/2001/XMLSchema#number'))),
              ]),
            ) ]);
          });
        });

        describe('with pushEqualityIntoPatterns false', () => {
          beforeEach(() => {
            actor = new ActorOptimizeQueryOperationFilterPushdown({
              name: 'actor',
              bus,
              aggressivePushdown: true,
              maxIterations: 10,
              splitConjunctive: true,
              mergeConjunctive: true,
              pushIntoLeftJoins: true,
              pushEqualityIntoPatterns: false,
            });
          });

          it('is not pushed down for ?s=<s>', async() => {
            expect(filterPushdown(
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.namedNode('o1')),
            )).toEqual([ false, AF.createFilter(
              AF.createPath(DF.variable('s'), AF.createNps([]), DF.namedNode('o1')),
              AF.createOperatorExpression('=', [
                AF.createTermExpression(DF.variable('s')),
                AF.createTermExpression(DF.namedNode('s')),
              ]),
            ) ]);
          });
        });
      });

      describe('for other operations', () => {
        it('is not pushed down', async() => {
          expect(filterPushdown(
            AF.createTermExpression(DF.variable('s')),
            AF.createMinus(
              AF.createNop(),
              AF.createNop(),
            ),
          )).toEqual([ false, AF.createFilter(
            AF.createMinus(
              AF.createNop(),
              AF.createNop(),
            ),
            AF.createTermExpression(DF.variable('s')),
          ) ]);
        });
      });
    });

    describe('variablesIntersect', () => {
      it('returns false for non-overlapping', async() => {
        expect(actor.variablesIntersect(
          [ DF.variable('a1') ],
          [ DF.variable('a2') ],
        )).toBeFalsy();
        expect(actor.variablesIntersect(
          [ DF.variable('a1'), DF.variable('b1') ],
          [ DF.variable('a2'), DF.variable('b2') ],
        )).toBeFalsy();
        expect(actor.variablesIntersect(
          [],
          [ DF.variable('a2'), DF.variable('b2') ],
        )).toBeFalsy();
        expect(actor.variablesIntersect(
          [ DF.variable('a1'), DF.variable('b1') ],
          [],
        )).toBeFalsy();
        expect(actor.variablesIntersect(
          [],
          [],
        )).toBeFalsy();
      });

      it('returns true for equality', async() => {
        expect(actor.variablesIntersect(
          [ DF.variable('a') ],
          [ DF.variable('a') ],
        )).toBeTruthy();
        expect(actor.variablesIntersect(
          [ DF.variable('a'), DF.variable('b') ],
          [ DF.variable('a'), DF.variable('b') ],
        )).toBeTruthy();
      });

      it('returns true for subsets', async() => {
        expect(actor.variablesIntersect(
          [ DF.variable('a') ],
          [ DF.variable('a'), DF.variable('b') ],
        )).toBeTruthy();
        expect(actor.variablesIntersect(
          [ DF.variable('a'), DF.variable('b') ],
          [ DF.variable('a'), DF.variable('c'), DF.variable('b') ],
        )).toBeTruthy();
      });

      it('returns true for one common element', async() => {
        expect(actor.variablesIntersect(
          [ DF.variable('a'), DF.variable('c') ],
          [ DF.variable('a'), DF.variable('b') ],
        )).toBeTruthy();
        expect(actor.variablesIntersect(
          [ DF.variable('a'), DF.variable('b'), DF.variable('c') ],
          [ DF.variable('d'), DF.variable('a'), DF.variable('f') ],
        )).toBeTruthy();
      });
    });

    describe('variablesSubSetOf', () => {
      it('returns false for non-overlapping', async() => {
        expect(actor.variablesSubSetOf(
          [ DF.variable('a1') ],
          [ DF.variable('a2') ],
        )).toBeFalsy();
        expect(actor.variablesSubSetOf(
          [ DF.variable('a1'), DF.variable('b1') ],
          [ DF.variable('a2'), DF.variable('b2') ],
        )).toBeFalsy();
        expect(actor.variablesSubSetOf(
          [ DF.variable('a1'), DF.variable('b1') ],
          [],
        )).toBeFalsy();
      });

      it('returns true for equality', async() => {
        expect(actor.variablesSubSetOf(
          [ DF.variable('a') ],
          [ DF.variable('a') ],
        )).toBeTruthy();
        expect(actor.variablesSubSetOf(
          [ DF.variable('a'), DF.variable('b') ],
          [ DF.variable('a'), DF.variable('b') ],
        )).toBeTruthy();
      });

      it('returns true for subsets', async() => {
        expect(actor.variablesSubSetOf(
          [ DF.variable('a') ],
          [ DF.variable('a'), DF.variable('b') ],
        )).toBeTruthy();
        expect(actor.variablesSubSetOf(
          [ DF.variable('a'), DF.variable('b') ],
          [ DF.variable('a'), DF.variable('c'), DF.variable('b') ],
        )).toBeTruthy();
        expect(actor.variablesSubSetOf(
          [],
          [ DF.variable('a2'), DF.variable('b2') ],
        )).toBeTruthy();
        expect(actor.variablesSubSetOf(
          [],
          [],
        )).toBeTruthy();
      });

      it('returns false for only one common element', async() => {
        expect(actor.variablesSubSetOf(
          [ DF.variable('a'), DF.variable('c') ],
          [ DF.variable('a'), DF.variable('b') ],
        )).toBeFalsy();
        expect(actor.variablesSubSetOf(
          [ DF.variable('a'), DF.variable('b'), DF.variable('c') ],
          [ DF.variable('d'), DF.variable('a'), DF.variable('f') ],
        )).toBeFalsy();
      });
    });
  });
});
