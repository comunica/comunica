import type { MetadataVariable, TermTypeSet } from '@comunica/types';
import { TermTypeBit } from '@comunica/types';
import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import type { IExpressionScope } from './ExpressionAnalysis';
import { expressionScope, termTypesOfExpression } from './ExpressionAnalysis';
import { ANY_TERM_TYPES } from './TermTypes';
import { narrowVariable, neverBoundVariable } from './VariableCombinations';
import type { IVariablesRuleArgs } from './VariablesRules';

/**
 * The term types each test of a single term requires it to have, any for BOUND.
 */
const TERM_TYPE_TESTS = new Map<string, TermTypeSet>([
  [ 'bound', ANY_TERM_TYPES ],
  [ 'isiri', TermTypeBit.NamedNode ],
  [ 'isuri', TermTypeBit.NamedNode ],
  [ 'isblank', TermTypeBit.BlankNode ],
  [ 'isliteral', TermTypeBit.Literal ],
  [ 'istriple', TermTypeBit.Quad ],
]);

/**
 * The variables of a filter: those its condition requires bound become certainly bound,
 * narrowed to the term types it allows, and those it requires unbound become never bound.
 * @param operation The filter.
 * @param args The arguments of the rule.
 * @return The variables of its input, tightened by its condition.
 */
export async function variablesOfFilter(operation: Algebra.Filter, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const inputVariables = await args.variablesOf(operation.input);
  const requiredBound = variablesRequiredBoundBy(operation.expression, expressionScope(inputVariables, args.context));
  const requiredUnbound = variablesRequiredUnboundBy(operation.expression);
  return inputVariables.map((variable) => {
    const name = variable.variable.value;
    if (requiredUnbound.has(name)) {
      return neverBoundVariable(variable.variable);
    }
    const termTypes = requiredBound.get(name);
    return termTypes === undefined ? variable : { ...narrowVariable(variable, termTypes), canBeUndef: false };
  });
}

/**
 * The variables a condition only holds for when they are bound, each with the term types it allows them.
 * @param expression The condition.
 * @param scope What the condition is evaluated over.
 * @return The term types of those variables by name.
 */
function variablesRequiredBoundBy(
  expression: Algebra.Expression,
  scope: IExpressionScope,
): Map<string, TermTypeSet> {
  if (!isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return new Map();
  }
  const { operator, args } = expression;
  if (operator === '||') {
    // An erroring disjunct does not fail the disjunction where another one holds,
    // so only what every disjunct requires holds, to the term types of any of them.
    const disjuncts = args.map(arg => variablesRequiredBoundBy(arg, scope));
    return new Map([ ...disjuncts[0].keys() ]
      .filter(name => disjuncts.every(disjunct => disjunct.has(name)))
      .map(name => [ name, disjuncts.reduce((termTypes, disjunct) => termTypes | disjunct.get(name)!, 0) ]));
  }
  // Every conjunct holds, as does a condition on each of its arguments.
  const requirements: [string, TermTypeSet][] = operator === '&&' ?
    args.flatMap(arg => [ ...variablesRequiredBoundBy(arg, scope) ]) :
    args.flatMap((arg, index) => {
      const name = variableNameOf(arg);
      // A term type test allows the term types it tests for, sameTerm those of its other argument.
      const termTypes = operator === 'sameterm' && args.length === 2 ?
        termTypesOfExpression(args[1 - index], scope) :
        TERM_TYPE_TESTS.get(operator);
      return name && termTypes !== undefined ? [[ name, termTypes ]] : [];
    });
  const requiredBound = new Map<string, TermTypeSet>();
  for (const [ name, termTypes ] of requirements) {
    requiredBound.set(name, termTypes & (requiredBound.get(name) ?? ANY_TERM_TYPES));
  }
  return requiredBound;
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
