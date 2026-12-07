import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  ANY_TERM_TYPES,
  ExpressionAnalysis,
  intersectTermTypes,
  narrowVariable,
  neverBoundVariable,
  uniteTermTypes,
} from '@comunica/bus-query-operation-variables';
import type { BoundTermType, IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra, isKnownSubType } from '@comunica/utils-algebra';

/**
 * The term type each term type test requires.
 */
const TERM_TYPE_TESTS = new Map<string, readonly BoundTermType[]>([
  [ 'isiri', [ 'NamedNode' ]],
  [ 'isuri', [ 'NamedNode' ]],
  [ 'isblank', [ 'BlankNode' ]],
  [ 'isliteral', [ 'Literal' ]],
  [ 'istriple', [ 'Quad' ]],
]);

/**
 * A comunica Filter Query Operation Variables Actor.
 * Variables the condition requires bound become certainly bound, narrowed to the term types it allows;
 * those it requires unbound become never bound.
 */
export class ActorQueryOperationVariablesFilter extends ActorQueryOperationVariablesTypedMediated<Algebra.Filter> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.FILTER ]);
  }

  protected async getVariables(operation: Algebra.Filter, context: IActionContext): Promise<MetadataVariable[]> {
    const inputVariables = await this.getInputVariables(operation.input, context);
    const requiredBound = variablesRequiredBoundBy(
      operation.expression,
      new ExpressionAnalysis(inputVariables, context),
    );
    const requiredUnbound = variablesRequiredUnboundBy(operation.expression);
    return inputVariables.map((variable) => {
      const name = variable.variable.value;
      if (requiredUnbound.has(name)) {
        return neverBoundVariable(variable.variable);
      }
      const termTypes = requiredBound.get(name);
      return termTypes ? { ...narrowVariable(variable, termTypes), canBeUndef: false } : variable;
    });
  }
}

/**
 * The variables a condition only holds for when they are bound, each with the term types it allows them.
 * @param expression The condition.
 * @param expressionAnalysis The analysis of expressions over the input solutions.
 * @return The term types of those variables by name.
 */
function variablesRequiredBoundBy(
  expression: Algebra.Expression,
  expressionAnalysis: ExpressionAnalysis,
): Map<string, readonly BoundTermType[]> {
  if (!isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return new Map();
  }
  const { operator, args } = expression;
  if (operator === '||') {
    // An erroring disjunct does not fail the disjunction where another one holds,
    // so only what every disjunct requires holds, to the term types of any of them.
    const disjuncts = args.map(arg => variablesRequiredBoundBy(arg, expressionAnalysis));
    return new Map([ ...disjuncts[0].keys() ]
      .filter(name => disjuncts.every(disjunct => disjunct.has(name)))
      .map(name => [ name, uniteTermTypes(disjuncts.map(disjunct => disjunct.get(name)!)) ]));
  }
  // Every conjunct holds, as does a condition on each of its arguments.
  const requirements: [string, readonly BoundTermType[]][] = operator === '&&' ?
    args.flatMap(arg => [ ...variablesRequiredBoundBy(arg, expressionAnalysis) ]) :
    args.flatMap((arg, index) => {
      const name = variableNameOf(arg);
      const termTypes = termTypesAllowedBy(operator, args, index, expressionAnalysis);
      return name && termTypes ? [[ name, termTypes ]] : [];
    });
  const requiredBound = new Map<string, readonly BoundTermType[]>();
  for (const [ name, termTypes ] of requirements) {
    requiredBound.set(name, intersectTermTypes([ termTypes, requiredBound.get(name) ?? ANY_TERM_TYPES ]));
  }
  return requiredBound;
}

/**
 * The term types an operator allows an argument where it holds.
 * @param operator The operator, such as `isIRI` or `sameTerm`.
 * @param args Its arguments.
 * @param index The position of the argument.
 * @param expressionAnalysis The analysis of expressions over the input solutions.
 * @return The term types, undefined where the operator does not require the argument to be bound.
 */
function termTypesAllowedBy(
  operator: string,
  args: Algebra.Expression[],
  index: number,
  expressionAnalysis: ExpressionAnalysis,
): readonly BoundTermType[] | undefined {
  if (operator === 'bound') {
    return ANY_TERM_TYPES;
  }
  if (operator === 'sameterm') {
    return expressionAnalysis.termTypesOf(args[1 - index]);
  }
  return TERM_TYPE_TESTS.get(operator);
}

/**
 * The variables a condition only holds for when they are unbound, as `!BOUND(?x)` does.
 * @param expression The condition.
 * @return The names of those variables.
 */
function variablesRequiredUnboundBy(expression: Algebra.Expression): Set<string> {
  if (!isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return new Set();
  }
  const { operator, args } = expression;
  if (operator === '&&') {
    return new Set(args.flatMap(arg => [ ...variablesRequiredUnboundBy(arg) ]));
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
  return isKnownSubType(expression, Algebra.ExpressionTypes.TERM) && expression.term.termType === 'Variable' ?
    expression.term.value :
    undefined;
}
