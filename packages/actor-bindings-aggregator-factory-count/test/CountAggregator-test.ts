import type { IBindingsAggregator } from '@comunica/bus-bindings-aggregator-factory';
import type { ActorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import type { IActionContext, IExpressionEvaluator } from '@comunica/types';
import { ExpressionError } from '@comunica/utils-expression-evaluator';
import {
  BF,
  DF,
  getMockEEActionContext,
  getMockEEFactory,
  termInt,
  makeAggregate,
} from '@comunica/utils-jest';
import type * as RDF from '@rdfjs/types';
import { CountAggregator } from '../lib';

async function runAggregator(aggregator: IBindingsAggregator, input: RDF.Bindings[]): Promise<RDF.Term | undefined> {
  for (const bindings of input) {
    await aggregator.putBindings(bindings);
  }
  return aggregator.result();
}

interface ICreateAggregatorArgs {
  expressionEvaluatorFactory: ActorExpressionEvaluatorFactory;
  context: IActionContext;
  distinct: boolean;
}

async function createEvaluator({ expressionEvaluatorFactory, context, distinct }: ICreateAggregatorArgs):
Promise<IExpressionEvaluator> {
  return expressionEvaluatorFactory.run({
    algExpr: makeAggregate('count', distinct).expression,
    context,
  }, undefined);
}

async function createAggregator(args: ICreateAggregatorArgs): Promise<CountAggregator> {
  return new CountAggregator(await createEvaluator(args), args.distinct);
}

describe('CountAggregator', () => {
  let expressionEvaluatorFactory: ActorExpressionEvaluatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    expressionEvaluatorFactory = getMockEEFactory();

    context = getMockEEActionContext();
  });

  describe('non distinctive count', () => {
    let aggregator: IBindingsAggregator;

    beforeEach(async() => {
      aggregator = await createAggregator({ expressionEvaluatorFactory, context, distinct: false });
    });

    it('a list of bindings', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), termInt('3') ]]),
        BF.bindings([[ DF.variable('x'), termInt('4') ]]),
      ];

      await expect(runAggregator(aggregator, input)).resolves.toEqual(termInt('4'));
    });

    it('creates an empty aggregator for the same aggregate', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), termInt('3') ]]),
        BF.bindings([[ DF.variable('x'), termInt('4') ]]),
      ];

      await runAggregator(aggregator, input);
      await expect(runAggregator(aggregator.createEmpty!(), input)).resolves.toEqual(termInt('4'));
    });

    it('with respect to empty input', async() => {
      await expect(runAggregator(aggregator, [])).resolves.toEqual(termInt('0'));
    });
  });

  describe('distinctive count', () => {
    let aggregator: IBindingsAggregator;

    beforeEach(async() => {
      aggregator = await createAggregator({ expressionEvaluatorFactory, context, distinct: true });
    });

    it('a list of bindings', async() => {
      const input = [
        BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('2') ]]),
        BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        BF.bindings([[ DF.variable('x'), termInt('1') ], [ DF.variable('y'), termInt('1') ]]),
      ];

      await expect(runAggregator(aggregator, input)).resolves.toEqual(termInt('2'));
    });

    it('with respect to empty input', async() => {
      await expect(runAggregator(aggregator, [])).resolves.toEqual(termInt('0'));
    });
  });

  describe('erroring expression', () => {
    const expressionError = new ExpressionError('expression error');
    const input = [
      BF.bindings([[ DF.variable('x'), termInt('1') ]]),
      BF.bindings([[ DF.variable('x'), termInt('2') ]]),
    ];
    let evaluateSpy: jest.SpyInstance;
    let aggregator: IBindingsAggregator;

    beforeEach(async() => {
      const evaluator = await createEvaluator({ expressionEvaluatorFactory, context, distinct: false });
      evaluateSpy = jest.spyOn(evaluator, 'evaluate');
      aggregator = new CountAggregator(evaluator, false);
    });

    it('skips the solutions with an expression error', async() => {
      evaluateSpy.mockRejectedValueOnce(expressionError);
      await expect(runAggregator(aggregator, input)).resolves.toEqual(termInt('1'));
    });

    it('counts zero when every solution has an expression error', async() => {
      evaluateSpy.mockRejectedValue(expressionError);
      await expect(runAggregator(aggregator, input)).resolves.toEqual(termInt('0'));
    });

    it('leaves the result unbound on a non-expression error', async() => {
      evaluateSpy.mockRejectedValueOnce(new Error('programming error'));
      await expect(runAggregator(aggregator, input)).resolves.toBeUndefined();
    });
  });
});
