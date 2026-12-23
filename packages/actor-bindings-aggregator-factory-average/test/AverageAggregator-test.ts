import { ActorFunctionFactoryTermAddition } from '@comunica/actor-function-factory-term-addition';
import { ActorFunctionFactoryTermDivision } from '@comunica/actor-function-factory-term-division';
import type { IBindingsAggregator } from '@comunica/bus-bindings-aggregator-factory';
import type { ActorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import type { MediatorFunctionFactory } from '@comunica/bus-function-factory';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActionContext } from '@comunica/types';
import { SparqlOperator } from '@comunica/utils-expression-evaluator';
import {
  createFuncMediator,
  BF,
  termDecimal,
  DF,
  termDouble,
  float,
  getMockEEActionContext,
  getMockEEFactory,
  termInt,
  makeAggregate,
} from '@comunica/utils-jest';
import type * as RDF from '@rdfjs/types';
import { AverageAggregator } from '../lib/AverageAggregator';

async function runAggregator(aggregator: IBindingsAggregator, input: RDF.Bindings[]): Promise<RDF.Term | undefined> {
  for (const bindings of input) {
    await aggregator.putBindings(bindings);
  }
  return aggregator.result();
}

async function createAggregator({ expressionEvaluatorFactory, context, distinct, mediatorFunctionFactory }: {
  expressionEvaluatorFactory: ActorExpressionEvaluatorFactory;
  context: IActionContext;
  distinct: boolean;
  mediatorFunctionFactory: MediatorFunctionFactory;
}): Promise<AverageAggregator> {
  return new AverageAggregator(
    await expressionEvaluatorFactory.run({
      algExpr: makeAggregate('avg', distinct).expression,
      context,
    }, undefined),
    distinct,
    context.getSafe(KeysInitQuery.dataFactory),
    await mediatorFunctionFactory.mediate({
      context,
      functionName: SparqlOperator.ADDITION,
      requireTermExpression: true,
    }),
    await mediatorFunctionFactory.mediate({
      context,
      functionName: SparqlOperator.DIVISION,
      requireTermExpression: true,
    }),
  );
}

describe('AverageAggregator', () => {
  let expressionEvaluatorFactory: ActorExpressionEvaluatorFactory;
  let mediatorFunctionFactory: MediatorFunctionFactory;
  let context: IActionContext;

  beforeEach(() => {
    mediatorFunctionFactory = createFuncMediator([
      args => new ActorFunctionFactoryTermAddition(args),
      args => new ActorFunctionFactoryTermDivision(args),
    ], {});
    expressionEvaluatorFactory = getMockEEFactory({
      mediatorFunctionFactory,
    });

    context = getMockEEActionContext();
  });

  describe('non distinctive avg', () => {
    let aggregator: IBindingsAggregator;

    beforeEach(async() => {
      aggregator = await createAggregator({
        mediatorFunctionFactory,
        expressionEvaluatorFactory,
        context,
        distinct: false,
      });
    });

    it('a list of bindings', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), float('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), termInt('3') ]]),
        BF.bindings([[ DF.variable('x'), termInt('4') ]]),
      ];

      await expect(runAggregator(aggregator, input)).resolves.toEqual(float('2.5E0'));
    });

    it('creates an empty aggregator for the same aggregate', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), float('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), termInt('3') ]]),
        BF.bindings([[ DF.variable('x'), termInt('4') ]]),
      ];

      await runAggregator(aggregator, input);
      await expect(runAggregator(aggregator.createEmpty!(), input)).resolves.toEqual(float('2.5E0'));
    });

    it('with respect to empty input', async() => {
      await expect(runAggregator(aggregator, [])).resolves.toEqual(termInt('0'));
    });

    it('with respect to type promotion and subtype substitution', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#byte')) ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), float('3') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('4', DF.namedNode('http://www.w3.org/2001/XMLSchema#nonNegativeInteger')) ]]),
      ];
      await expect(runAggregator(aggregator, input)).resolves.toEqual(float('2.5E0'));
    });

    it('with respect to type preservation', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), termInt('3') ]]),
        BF.bindings([[ DF.variable('x'), termInt('4') ]]),
      ];
      await expect(runAggregator(aggregator, input)).resolves.toEqual(termDecimal('2.5'));
    });

    it('with respect to type promotion 2', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), termDouble('1000') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2000') ]]),
        BF.bindings([[ DF.variable('x'), float('3000') ]]),
        BF.bindings([[ DF.variable('x'), termDouble('4000') ]]),
      ];
      await expect(runAggregator(aggregator, input)).resolves.toEqual(termDouble('2.5E3'));
    });
  });

  describe('distinctive avg', () => {
    let aggregator: IBindingsAggregator;

    beforeEach(async() => {
      aggregator = await createAggregator({
        mediatorFunctionFactory,
        expressionEvaluatorFactory,
        context,
        distinct: true,
      });
    });

    it('a list of bindings', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('1') ], [ DF.variable('y'), termInt('1') ]]),
      ];

      await expect(runAggregator(aggregator, input)).resolves.toEqual(termDecimal('1.5'));
    });

    it('with respect to empty input', async() => {
      await expect(runAggregator(aggregator, [])).resolves.toEqual(termInt('0'));
    });
  });
});
