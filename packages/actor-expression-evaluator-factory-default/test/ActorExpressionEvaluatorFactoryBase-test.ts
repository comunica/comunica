import type { ActorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { AsyncExtensionFunction } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import {
  getMockEEActionContext,
  getMockEEFactory,
  getMockExpression,
} from '@comunica/utils-jest';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { ExpressionEvaluator } from '../lib';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const BF = new BindingsFactory(DF);

describe('ActorExpressionEvaluatorFactoryDefault', () => {
  describe('An ActorExpressionEvaluatorFactoryDefault instance', () => {
    let actor: ActorExpressionEvaluatorFactory;

    beforeEach(() => {
      actor = getMockEEFactory();
    });

    it('should test', async() => {
      await expect(actor.test({
        context: getMockEEActionContext(),
        algExpr: getMockExpression('1'),
      })).resolves.toPassTestVoid();
    });

    it('should run', async() => {
      await expect(actor.run({
        context: getMockEEActionContext(),
        algExpr: getMockExpression('1'),
      }, undefined)).resolves.toMatchObject({});
    });

    it('should run with extensionFunctions in context', async() => {
      const extensionFunctions: Record<string, AsyncExtensionFunction> = {};
      const context = getMockEEActionContext().merge(new ActionContext({
        [KeysInitQuery.extensionFunctions.name]: extensionFunctions,
      }));
      await expect(actor.run({
        context,
        algExpr: getMockExpression('1'),
      }, undefined)).resolves.toMatchObject({});
    });

    it('should evaluate variables synchronously', async() => {
      const evaluator = await actor.run({
        context: getMockEEActionContext(),
        algExpr: AF.createTermExpression(DF.variable('a')),
      }, undefined);
      expect(evaluator.evaluateSynchronously!(BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a') ]])))
        .toEqual(DF.namedNode('ex:a'));
      expect(() => evaluator.evaluateSynchronously!(BF.bindings())).toThrow('Unbound variable');
    });

    it('should evaluate terms synchronously', async() => {
      const evaluator = await actor.run({
        context: getMockEEActionContext(),
        algExpr: AF.createTermExpression(DF.namedNode('ex:a')),
      }, undefined);
      expect(evaluator.evaluateSynchronously!(BF.bindings())).toEqual(DF.namedNode('ex:a'));
    });

    it('should not evaluate synchronously if a subclass overrides evaluate', async() => {
      class CustomEvaluator extends ExpressionEvaluator {
        public override async evaluate(): Promise<RDF.Term> {
          return DF.namedNode('ex:custom');
        }
      }
      const { context, expr } = <ExpressionEvaluator> await actor.run({
        context: getMockEEActionContext(),
        algExpr: AF.createTermExpression(DF.variable('a')),
      }, undefined);
      const evaluator = new CustomEvaluator(context, expr, <any> {}, <any> {}, BF);
      expect(evaluator.evaluateSynchronously).toBeUndefined();
      expect(evaluator.evaluateAsEBVSynchronously).toBeDefined();
    });

    it('should not evaluate as EBV synchronously if a subclass overrides evaluateAsEBV', async() => {
      class CustomEvaluator extends ExpressionEvaluator {
        public override async evaluateAsEBV(): Promise<boolean> {
          return true;
        }
      }
      const { context, expr } = <ExpressionEvaluator> await actor.run({
        context: getMockEEActionContext(),
        algExpr: AF.createTermExpression(DF.variable('a')),
      }, undefined);
      const evaluator = new CustomEvaluator(context, expr, <any> {}, <any> {}, BF);
      expect(evaluator.evaluateSynchronously).toBeDefined();
      expect(evaluator.evaluateAsEBVSynchronously).toBeUndefined();
    });

    it('should not evaluate existence expressions synchronously', async() => {
      const evaluator = await actor.run({
        context: getMockEEActionContext(),
        algExpr: getMockExpression('EXISTS { ?s ?p ?o }'),
      }, undefined);
      expect(evaluator.evaluateSynchronously).toBeUndefined();
    });

    it('should throw when both extensionFunctionCreator and extensionFunctions are set', async() => {
      const context = getMockEEActionContext().merge(new ActionContext({
        [KeysInitQuery.extensionFunctionCreator.name]: async() => async() => undefined,
        [KeysInitQuery.extensionFunctions.name]: {},
      }));
      await expect(actor.run({
        context,
        algExpr: getMockExpression('1'),
      }, undefined)).rejects.toThrow(
        'Illegal simultaneous usage of extensionFunctionCreator and extensionFunctions in context',
      );
    });
  });
});
