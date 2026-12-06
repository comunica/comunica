import type { MetadataVariable } from '@comunica/types';
import { Algebra, algebraUtils, isKnownSubType } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';

/**
 * Get all variables inside the given expression.
 * @param expression An expression.
 * @return An array of variables, which can be empty.
 */
export function getExpressionVariables(expression: Algebra.Expression): RDF.Variable[] {
  if (isKnownSubType(expression, Algebra.ExpressionTypes.EXISTENCE)) {
    return algebraUtils.inScopeVariables(expression.input);
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.NAMED)) {
    return uniqTerms(expression.args.flatMap(arg => getExpressionVariables(arg)));
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return uniqTerms(expression.args.flatMap(arg => getExpressionVariables(arg)));
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
    if (expression.term.termType === 'Variable') {
      return [ expression.term ];
    }
    return [];
  }
  throw new Error(`Getting expression variables is not supported for ${expression.subType}`);
}

/**
 * Determine if evaluating the given expression may error, which leaves a variable bound to it (e.g. by BIND) unbound.
 * @param expression An expression.
 * @param getInputVariables Obtains the variables of the operation on which the expression is evaluated,
 * only called for variable expressions.
 * @return False for constant non-quoted terms and for input variables that are always bound, true otherwise.
 */
export function canExpressionBeUndef(
  expression: Algebra.Expression,
  getInputVariables: () => MetadataVariable[],
): boolean {
  if (!isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
    return true;
  }
  const { term } = expression;
  if (term.termType === 'Variable') {
    return getInputVariables().find(inputVariable => inputVariable.variable.equals(term))?.canBeUndef ?? true;
  }
  // Quoted triples may contain variables, whose evaluation can fail.
  return term.termType === 'Quad';
}

/**
 * Get the variables that the given expression requires to be bound to be true,
 * via BOUND calls that are the expression or are within its top-level conjunctions.
 * @param expression An expression.
 * @return An array of variables, which can be empty.
 */
export function getExpressionBoundVariables(expression: Algebra.Expression): RDF.Variable[] {
  if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    if (expression.operator === '&&') {
      return uniqTerms(expression.args.flatMap(arg => getExpressionBoundVariables(arg)));
    }
    const [ arg ] = expression.args;
    if (expression.operator === 'bound' && isKnownSubType(arg, Algebra.ExpressionTypes.TERM) &&
      arg.term.termType === 'Variable') {
      return [ arg.term ];
    }
  }
  return [];
}
