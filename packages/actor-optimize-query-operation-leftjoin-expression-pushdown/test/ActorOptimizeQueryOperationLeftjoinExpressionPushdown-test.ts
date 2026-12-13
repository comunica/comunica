import { withAnalysisMediator } from '@comunica/bus-analyze-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory, algebraUtils } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { ActorOptimizeQueryOperationLeftjoinExpressionPushdown } from '..';
import '@comunica/utils-jest';

const AF = new AlgebraFactory();
const DF = new DataFactory();

describe('ActorOptimizeQueryOperationLeftjoinExpressionPushdown', () => {
  let bus: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
  });

  describe('An ActorOptimizeQueryOperationLeftjoinExpressionPushdown instance', () => {
    let actor: ActorOptimizeQueryOperationLeftjoinExpressionPushdown;

    beforeEach(() => {
      actor = new ActorOptimizeQueryOperationLeftjoinExpressionPushdown({ name: 'actor', bus });
    });

    it('should not change operations without left join operations', async() => {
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
      it('for an operation without leftjoin', async() => {
        const operationIn = AF.createNop();
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(operationIn);
      });

      it('for an operation with leftjoin that overlaps only left', async() => {
        const operationIn = AF.createLeftJoin(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s1'), DF.variable('p1') ],
          ),
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s2'), DF.variable('p2') ],
          ),
          AF.createTermExpression(DF.variable('s1')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(operationIn);
      });

      it('for an operation with leftjoin that overlaps only right', async() => {
        const operationIn = AF.createLeftJoin(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s1'), DF.variable('p1') ],
          ),
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s2'), DF.variable('p2') ],
          ),
          AF.createTermExpression(DF.variable('s2')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        const filter = algebraUtils.withMetadata(AF.createFilter(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s2'), DF.variable('p2') ],
          ),
          AF.createTermExpression(DF.variable('s2')),
        ));
        filter.metadata.isHoistedLeftJoinFilter = true;
        expect(operationOut).toEqual(AF.createLeftJoin(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s1'), DF.variable('p1') ],
          ),
          filter,
        ));
      });

      it('for an operation with leftjoin with a named expression that overlaps only right', async() => {
        const expression = AF.createNamedExpression(DF.namedNode('ex:f'), [
          AF.createTermExpression(DF.variable('s2')),
        ]);
        const operationIn = AF.createLeftJoin(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s1'), DF.variable('p1') ],
          ),
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s2'), DF.variable('p2') ],
          ),
          expression,
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        const filter = algebraUtils.withMetadata(AF.createFilter(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s2'), DF.variable('p2') ],
          ),
          expression,
        ));
        filter.metadata.isHoistedLeftJoinFilter = true;
        expect(operationOut).toEqual(AF.createLeftJoin(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s1'), DF.variable('p1') ],
          ),
          filter,
        ));
      });

      it('for an operation with leftjoin that overlaps left and right', async() => {
        const operationIn = AF.createLeftJoin(
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s1'), DF.variable('p1') ],
          ),
          AF.createProject(
            AF.createBgp([]),
            [ DF.variable('s1'), DF.variable('p2') ],
          ),
          AF.createTermExpression(DF.variable('s1')),
        );
        const { operation: operationOut } = await actor.run({
          context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
          operation: operationIn,
        });
        expect(operationOut).toEqual(operationIn);
      });

      it('for an operation with leftjoin that the analysis in the context finds to overlap only right', async() => {
        const left = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'));
        const right = AF.createPattern(DF.variable('s'), DF.namedNode('q'), DF.variable('o'));
        const expression = AF.createTermExpression(DF.variable('o'));
        const mediator: any = {
          mediate: async({ operation }: { operation: Algebra.Operation }) => ({
            value: algebraUtils.areOperationsEqual(operation, left) ?
                [{ variable: DF.variable('s'), canBeUndef: false }] :
              undefined,
          }),
        };
        const { operation: operationOut } = await actor.run({
          context: withAnalysisMediator(new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }), mediator),
          operation: AF.createLeftJoin(left, right, expression),
        });
        const filter = algebraUtils.withMetadata(AF.createFilter(right, expression));
        filter.metadata.isHoistedLeftJoinFilter = true;
        expect(operationOut).toEqual(AF.createLeftJoin(left, filter));
      });
    });

    describe('for a filter over a left join', () => {
      const s = DF.variable('s');
      const o = DF.variable('o');
      const x = DF.variable('x');
      const left = AF.createPattern(s, DF.namedNode('p'), o);
      const right = AF.createPattern(s, DF.namedNode('q'), x);
      const needsX = AF.createOperatorExpression('bound', [ AF.createTermExpression(x) ]);

      function analysisContext(variablesPerOperation: [Algebra.Operation, MetadataVariable[]][]): ActionContext {
        const mediator: any = {
          mediate: async({ operation }: { operation: Algebra.Operation }) => ({
            value: variablesPerOperation
              .find(([ analyzed ]) => algebraUtils.areOperationsEqual(operation, analyzed))?.[1],
          }),
        };
        const context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
        return <ActionContext> withAnalysisMediator(context, mediator);
      }

      function variables(certain: RDF.Variable[], possible: RDF.Variable[] = []): MetadataVariable[] {
        return [
          ...certain.map(variable => ({ variable, canBeUndef: false })),
          ...possible.map(variable => ({ variable, canBeUndef: true })),
        ];
      }

      it('rewrites the left join into an inner join if the filter needs a variable only the right binds', async() => {
        const leftJoin = AF.createLeftJoin(left, right, AF.createTermExpression(o));
        const filter = AF.createFilter(leftJoin, needsX);
        const context = analysisContext([
          [ filter, variables([ s, o, x ]) ],
          [ leftJoin, variables([ s, o ], [ x ]) ],
          [ left, variables([ s, o ]) ],
        ]);
        const { operation } = await actor.run({ context, operation: filter });
        expect(operation).toEqual(AF.createFilter(
          AF.createFilter(AF.createJoin([ left, right ], false), AF.createTermExpression(o)),
          needsX,
        ));
      });

      it('rewrites a left join without expression into a join', async() => {
        const leftJoin = AF.createLeftJoin(left, right);
        const filter = AF.createFilter(leftJoin, needsX);
        const context = analysisContext([
          [ filter, variables([ s, o, x ]) ],
          [ leftJoin, variables([ s, o ], [ x ]) ],
          [ left, variables([ s, o ]) ],
        ]);
        const { operation } = await actor.run({ context, operation: filter });
        expect(operation).toEqual(AF.createFilter(AF.createJoin([ left, right ], false), needsX));
      });

      it('keeps the left join if the left may bind the variable the filter needs', async() => {
        const leftJoin = AF.createLeftJoin(left, right);
        const filter = AF.createFilter(leftJoin, needsX);
        const context = analysisContext([
          [ filter, variables([ s, o, x ]) ],
          [ leftJoin, variables([ s, o ], [ x ]) ],
          [ left, variables([ s, o ], [ x ]) ],
        ]);
        const { operation } = await actor.run({ context, operation: filter });
        expect(operation).toEqual(filter);
      });

      it('keeps a left join delegated to a source', async() => {
        const leftJoin = assignOperationSource(AF.createLeftJoin(left, right), <any> { source: {}});
        const filter = AF.createFilter(leftJoin, needsX);
        const context = analysisContext([
          [ filter, variables([ s, o, x ]) ],
          [ leftJoin, variables([ s, o ], [ x ]) ],
          [ left, variables([ s, o ]) ],
        ]);
        const { operation } = await actor.run({ context, operation: filter });
        expect(operation).toEqual(filter);
      });

      it('keeps the left join without an analysis', () => {
        const leftJoin = AF.createLeftJoin(left, right);
        expect(ActorOptimizeQueryOperationLeftjoinExpressionPushdown
          .requiresRightVariable(AF.createFilter(leftJoin, needsX), leftJoin)).toBe(false);
      });
    });

    describe('variablesIntersect', () => {
      it('should check if two lists of variables share a variable', () => {
        expect(actor.variablesIntersect([ DF.variable('a') ], [ DF.variable('b'), DF.variable('a') ])).toBe(true);
        expect(actor.variablesIntersect([ DF.variable('a') ], [ DF.variable('b') ])).toBe(false);
      });
    });
  });
});
