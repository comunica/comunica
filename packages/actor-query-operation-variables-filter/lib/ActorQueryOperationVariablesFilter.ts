import type {
  IActorQueryOperationVariablesTypedMediatedArgs,
  TermType,
} from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  ANY_TERM_TYPES,
  ExpressionAnalysis,
  intersectTermTypes,
  narrowVariable,
  uniteTermTypes,
} from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * The term type each term type test asserts.
 */
const TERM_TYPE_TESTS: Record<string, TermType> = {
  isiri: 'NamedNode',
  isuri: 'NamedNode',
  isblank: 'BlankNode',
  isliteral: 'Literal',
  istriple: 'Quad',
};

/**
 * A comunica Filter Query Operation Variables Actor.
 * A filter only drops solutions: a variable its condition only holds for when bound is certainly bound,
 * to the term types the condition confines it to, and one it only holds for when unbound is never bound.
 */
export class ActorQueryOperationVariablesFilter extends ActorQueryOperationVariablesTypedMediated<Algebra.Filter> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.FILTER ]);
  }

  protected async getVariables(operation: Algebra.Filter, context: IActionContext): Promise<MetadataVariable[]> {
    const inputVariables = await this.getInputVariables(operation.input, context);
    const implied = termTypesImpliedBy(operation.expression, new ExpressionAnalysis(inputVariables, context));
    const unbound = variablesImpliedUnboundBy(operation.expression);
    return inputVariables.map((variable) => {
      const name = variable.variable.value;
      if (unbound.has(name)) {
        return { ...variable, canBeUndef: true, termTypes: []};
      }
      const termTypes = implied.get(name);
      return termTypes ? { ...narrowVariable(variable, termTypes), canBeUndef: false } : variable;
    });
  }
}

/**
 * The variables a condition only holds for when they are bound, each with the term types it confines them to.
 * @param expression The condition.
 * @param expressions The analysis of expressions over the input solutions.
 * @return The term types of those variables by name.
 */
export function termTypesImpliedBy(
  expression: Algebra.Expression,
  expressions: ExpressionAnalysis,
): Map<string, readonly TermType[]> {
  if (expression.subType !== Algebra.ExpressionTypes.OPERATOR) {
    return new Map();
  }
  const { operator, args } = <Algebra.OperatorExpression> expression;
  if (operator === '||') {
    // An erroring disjunct does not fail the disjunction where another one holds,
    // so only what every disjunct implies holds, to the term types of any of them.
    const disjuncts = args.map(arg => termTypesImpliedBy(arg, expressions));
    return new Map([ ...disjuncts[0].keys() ]
      .filter(name => disjuncts.every(disjunct => disjunct.has(name)))
      .map(name => [ name, uniteTermTypes(disjuncts.map(disjunct => disjunct.get(name)!)) ]));
  }
  // Every conjunct holds, as does a condition on each of its arguments.
  const implications = operator === '&&' ?
    args.map(arg => termTypesImpliedBy(arg, expressions)) :
    args.map((arg, index) => {
      const name = variableNameOf(arg);
      const termTypes = termTypesConfinedBy(operator, args, index, expressions);
      return new Map(name && termTypes ? [[ name, termTypes ]] : []);
    });
  const implied = new Map<string, readonly TermType[]>();
  for (const [ name, termTypes ] of implications.flatMap(implication => [ ...implication ])) {
    implied.set(name, intersectTermTypes([ termTypes, implied.get(name) ?? ANY_TERM_TYPES ]));
  }
  return implied;
}

/**
 * The term types an operator confines an argument to where it holds.
 * @param operator The operator, such as `isIRI` or `sameTerm`.
 * @param args Its arguments.
 * @param index The position of the argument.
 * @param expressions The analysis of expressions over the input solutions.
 * @return The term types, undefined where the operator does not confine the argument.
 */
function termTypesConfinedBy(
  operator: string,
  args: Algebra.Expression[],
  index: number,
  expressions: ExpressionAnalysis,
): readonly TermType[] | undefined {
  if (operator === 'bound') {
    return ANY_TERM_TYPES;
  }
  if (operator === 'sameterm') {
    return expressions.termTypesOf(args[1 - index]);
  }
  return operator in TERM_TYPE_TESTS ? [ TERM_TYPE_TESTS[operator] ] : undefined;
}

/**
 * The variables a condition only holds for when they are unbound, as `!BOUND(?x)` does.
 * @param expression The condition.
 * @return The names of those variables.
 */
export function variablesImpliedUnboundBy(expression: Algebra.Expression): Set<string> {
  if (expression.subType !== Algebra.ExpressionTypes.OPERATOR) {
    return new Set();
  }
  const { operator, args } = <Algebra.OperatorExpression> expression;
  if (operator === '&&') {
    return new Set(args.flatMap(arg => [ ...variablesImpliedUnboundBy(arg) ]));
  }
  const negated = operator === '!' ? <Algebra.OperatorExpression> args[0] : undefined;
  const names = negated?.operator === 'bound' ? negated.args.map(variableNameOf) : [];
  return new Set(names.filter(name => name !== undefined));
}

/**
 * The name of the variable an expression consists of.
 * @param expression The expression.
 * @return The name, undefined if the expression is no variable.
 */
function variableNameOf(expression: Algebra.Expression): string | undefined {
  const { term } = <Partial<Algebra.TermExpression>> expression;
  return term?.termType === 'Variable' ? term.value : undefined;
}
