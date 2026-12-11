import type { MediatorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { ActorOptimizeQueryOperationFoldStaticExpressions } from '../lib';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const XSD = 'http://www.w3.org/2001/XMLSchema#';

const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
const TRUE = AF.createTermExpression(DF.literal('true', DF.namedNode(`${XSD}boolean`)));
const FALSE = AF.createTermExpression(DF.literal('false', DF.namedNode(`${XSD}boolean`)));

function term(value: RDF.Term): Algebra.Expression {
  return AF.createTermExpression(value);
}

function iri(value: string): Algebra.Expression {
  return term(DF.namedNode(`ex:${value}`));
}

function op(operator: string, ...args: Algebra.Expression[]): Algebra.Expression {
  return AF.createOperatorExpression(operator, args);
}

function isIriS(): Algebra.Expression {
  return op('isiri', term(DF.variable('s')));
}

/**
 * An evaluator of `sameTerm` and `strlen` alone, which raises an error for any other expression.
 * @param expression The expression.
 * @return The term it evaluates to.
 */
function evaluate(expression: Algebra.Expression): RDF.Term {
  const operator = <Algebra.OperatorExpression> expression;
  if (operator.operator === 'sameterm') {
    const [ left, right ] = operator.args.map(evaluate);
    return DF.literal(String(left.equals(right)), DF.namedNode(`${XSD}boolean`));
  }
  if (operator.operator === 'strlen') {
    return DF.literal(String(evaluate(operator.args[0]).value.length), DF.namedNode(`${XSD}integer`));
  }
  if (expression.subType === 'term') {
    return (<Algebra.TermExpression> expression).term;
  }
  throw new Error(`Cannot evaluate ${operator.operator}`);
}

describe('ActorOptimizeQueryOperationFoldStaticExpressions', () => {
  let actor: ActorOptimizeQueryOperationFoldStaticExpressions;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    mediatorExpressionEvaluatorFactory = <any> {
      mediate: jest.fn(async({ algExpr }: { algExpr: Algebra.Expression }) =>
        ({ evaluate: async() => evaluate(algExpr) })),
    };
    actor = new ActorOptimizeQueryOperationFoldStaticExpressions({
      name: 'actor',
      bus: new Bus({ name: 'bus' }),
      mediatorExpressionEvaluatorFactory,
    });
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
  });

  async function foldFilter(expression: Algebra.Expression): Promise<Algebra.Expression> {
    const { operation } = await actor.run({ operation: AF.createFilter(pattern, expression), context });
    return (<Algebra.Filter> operation).expression;
  }

  it('should be an ActorOptimizeQueryOperation', () => {
    expect(actor).toBeInstanceOf(ActorOptimizeQueryOperation);
  });

  it('should always test', async() => {
    await expect(actor.test({ operation: AF.createNop(), context })).resolves.toPassTestVoid();
  });

  describe('run', () => {
    it('should return an operation without expressions as it is', async() => {
      const operation = AF.createBgp([ pattern ]);
      await expect(actor.run({ operation, context })).resolves.toEqual({ operation, context });
      expect(mediatorExpressionEvaluatorFactory.mediate).not.toHaveBeenCalled();
    });

    it('should fold a static expression in a BIND', async() => {
      const { operation } = await actor.run({
        operation: AF.createExtend(pattern, DF.variable('x'), op('strlen', term(DF.literal('ab')))),
        context,
      });
      expect(operation).toEqual(AF.createExtend(
        pattern,
        DF.variable('x'),
        term(DF.literal('2', DF.namedNode(`${XSD}integer`))),
      ));
    });

    it('should fold a static comparison of terms in a FILTER', async() => {
      await expect(foldFilter(op('sameterm', iri('a'), iri('b')))).resolves.toEqual(FALSE);
    });

    it('should fold nested static expressions bottom-up', async() => {
      await expect(foldFilter(op(
        'sameterm',
        op('strlen', term(DF.literal('ab'))),
        op('strlen', term(DF.literal('cd'))),
      ))).resolves.toEqual(TRUE);
      expect(mediatorExpressionEvaluatorFactory.mediate).toHaveBeenCalledTimes(3);
    });

    it('should fold static triple terms', async() => {
      const triple = DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'));
      await expect(foldFilter(op('sameterm', term(triple), term(triple)))).resolves.toEqual(TRUE);
    });

    it('should not fold triple terms with variables', async() => {
      const triple = DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.variable('o'));
      const expression = op('sameterm', term(triple), term(triple));
      await expect(foldFilter(expression)).resolves.toEqual(expression);
      expect(mediatorExpressionEvaluatorFactory.mediate).not.toHaveBeenCalled();
    });

    it('should fold a conjunction with a false operand', async() => {
      await expect(foldFilter(op('&&', isIriS(), op('sameterm', iri('a'), iri('b'))))).resolves.toEqual(FALSE);
    });

    it('should fold a disjunction with a true operand', async() => {
      await expect(foldFilter(op('||', op('sameterm', iri('a'), iri('a')), isIriS()))).resolves.toEqual(TRUE);
    });

    it('should keep a conjunction with a true operand and a disjunction with a false one', async() => {
      await expect(foldFilter(op('&&', isIriS(), op('sameterm', iri('a'), iri('a'))))).resolves
        .toEqual(op('&&', isIriS(), TRUE));
      await expect(foldFilter(op('||', isIriS(), op('sameterm', iri('a'), iri('b'))))).resolves
        .toEqual(op('||', isIriS(), FALSE));
    });

    it('should keep a conjunction with operands that are no boolean constants', async() => {
      const expression = op(
        '&&',
        isIriS(),
        term(DF.literal('false')),
        term(DF.literal('maybe', DF.namedNode(`${XSD}boolean`))),
        iri('a'),
      );
      await expect(foldFilter(expression)).resolves.toEqual(expression);
    });

    it('should keep a static expression that raises an error, as an error is not false everywhere', async() => {
      const expression = op('/', term(DF.literal('1', DF.namedNode(`${XSD}integer`))), term(DF.literal('0')));
      await expect(foldFilter(expression)).resolves.toEqual(expression);
      expect(mediatorExpressionEvaluatorFactory.mediate).toHaveBeenCalledTimes(1);
    });

    it('should not evaluate an expression that gives another value in each evaluation', async() => {
      const expression = op('strlen', op('struuid'));
      await expect(foldFilter(expression)).resolves.toEqual(expression);
      expect(mediatorExpressionEvaluatorFactory.mediate).not.toHaveBeenCalled();
    });

    it('should not evaluate NOW', async() => {
      const expression = op('str', op('now'));
      await expect(foldFilter(expression)).resolves.toEqual(expression);
      expect(mediatorExpressionEvaluatorFactory.mediate).not.toHaveBeenCalled();
    });

    it('should not evaluate named functions', async() => {
      const expression = AF.createNamedExpression(DF.namedNode(`${XSD}integer`), [ term(DF.literal('1')) ]);
      await expect(foldFilter(expression)).resolves.toEqual(expression);
      expect(mediatorExpressionEvaluatorFactory.mediate).not.toHaveBeenCalled();
    });
  });

  describe('foldsToConstantTerm', () => {
    it('should be true for an operator over constant terms', () => {
      expect(ActorOptimizeQueryOperationFoldStaticExpressions
        .foldsToConstantTerm(op('sameterm', iri('a'), iri('b')))).toBe(true);
    });

    it('should be false for an operator over a variable', () => {
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.foldsToConstantTerm(isIriS())).toBe(false);
    });

    it('should be false for a term', () => {
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.foldsToConstantTerm(iri('a'))).toBe(false);
    });
  });

  describe('isStaticTerm', () => {
    it('should be false for a variable', () => {
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.isStaticTerm(DF.variable('x'))).toBe(false);
    });

    it('should be true for a named node', () => {
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.isStaticTerm(DF.namedNode('ex:a'))).toBe(true);
    });

    it('should look inside nested triple terms', () => {
      const inner = DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.variable('o'));
      expect(ActorOptimizeQueryOperationFoldStaticExpressions
        .isStaticTerm(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), inner))).toBe(false);
      expect(ActorOptimizeQueryOperationFoldStaticExpressions
        .isStaticTerm(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.literal('o')))).toBe(true);
    });
  });

  describe('booleanConstantOf', () => {
    it('should read true and false', () => {
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.booleanConstantOf(TRUE)).toBe(true);
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.booleanConstantOf(FALSE)).toBe(false);
    });

    it('should be undefined for anything else', () => {
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.booleanConstantOf(isIriS())).toBeUndefined();
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.booleanConstantOf(iri('a'))).toBeUndefined();
      expect(ActorOptimizeQueryOperationFoldStaticExpressions.booleanConstantOf(term(DF.literal('true'))))
        .toBeUndefined();
      expect(ActorOptimizeQueryOperationFoldStaticExpressions
        .booleanConstantOf(term(DF.literal('1', DF.namedNode(`${XSD}boolean`))))).toBeUndefined();
    });
  });
});
