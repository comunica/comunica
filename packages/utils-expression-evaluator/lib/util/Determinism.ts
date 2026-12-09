import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import { SparqlOperator } from './Consts';

/**
 * The SPARQL operators that can give a different result each time they are evaluated.
 */
export const nonDeterministicOperators: ReadonlySet<string> = new Set([
  SparqlOperator.RAND,
  SparqlOperator.UUID,
  SparqlOperator.STRUUID,
  SparqlOperator.BNODE,
]);

/**
 * Check if the given expression contains no non-deterministic operators, such as RAND.
 * Extension functions are assumed to be deterministic.
 * @param expression An expression.
 * @return If the expression gives the same result each time it is evaluated over the same solution.
 */
export function isExpressionDeterministic(expression: Algebra.Expression): boolean {
  if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return !nonDeterministicOperators.has(expression.operator) && expression.args.every(isExpressionDeterministic);
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.NAMED)) {
    return expression.args.every(isExpressionDeterministic);
  }
  return true;
}
