import { ActorFunctionFactoryTermAddition } from '@comunica/actor-function-factory-term-addition';
import { TermFunctionEquality } from '@comunica/actor-function-factory-term-equality';
import { KeysExpressionEvaluator } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import * as Eval from '@comunica/utils-expression-evaluator';
import {
  createFuncMediator,
  getMockEEActionContext,
  getMockEEFactory,
  getMockExpression,
  getMockInternalEvaluator,
} from '@comunica/utils-jest';
import { TermFunctionLesserThan } from '../lib/TermFunctionLesserThan';

describe('lesser than', () => {
  it('compares blank nodes by label', () => {
    const op = new TermFunctionLesserThan(new TermFunctionEquality());
    const context = new ActionContext({ [KeysExpressionEvaluator.fullTermComparison.name]: true });
    expect(op.applyOnTerms(
      [ new Eval.BlankNode('a'), new Eval.BlankNode('b') ],
      getMockInternalEvaluator(undefined, context),
    )).toEqual(new Eval.BooleanLiteral(true));
  });

  describe('on sparql star triples', () => {
    it('allows Generalized RDF Triples', async() => {
      const op = new TermFunctionLesserThan(new TermFunctionEquality());
      const dg = new Eval.DefaultGraph();
      expect(op.applyOnTerms(
        [
          new Eval.Quad(
            new Eval.IntegerLiteral(2),
            new Eval.IntegerLiteral(2),
            new Eval.IntegerLiteral(2),
            dg,
          ),
          new Eval.Quad(
            new Eval.IntegerLiteral(2),
            new Eval.IntegerLiteral(3),
            new Eval.IntegerLiteral(2),
            dg,
          ),
        ],
        await getMockEEFactory({
          mediatorFunctionFactory: createFuncMediator([
            args => new ActorFunctionFactoryTermAddition(args),
          ], {}),
        }).run({
          algExpr: getMockExpression(),
          context: getMockEEActionContext(),
        }, undefined),
      )).toEqual(new Eval.BooleanLiteral(true));

      expect(op.applyOnTerms(
        [
          new Eval.Quad(
            new Eval.IntegerLiteral(2),
            new Eval.IntegerLiteral(2),
            new Eval.IntegerLiteral(2),
            dg,
          ),
          new Eval.Quad(
            new Eval.IntegerLiteral(3),
            new Eval.IntegerLiteral(2),
            new Eval.IntegerLiteral(2),
            dg,
          ),
        ],
        await getMockEEFactory({
          mediatorFunctionFactory: createFuncMediator([
            args => new ActorFunctionFactoryTermAddition(args),
          ], {}),
        }).run({
          algExpr: getMockExpression(),
          context: getMockEEActionContext(),
        }, undefined),
      )).toEqual(new Eval.BooleanLiteral(true));
    });
  });
});
