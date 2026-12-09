import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import { namedOperators, SparqlOperator } from './Consts';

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
 * The named functions that give the same result each time they are evaluated, which are the XPath cast functions.
 */
const deterministicNamedOperators: ReadonlySet<string> = new Set(namedOperators);

/**
 * Check if the given expression is known to give the same result each time it is evaluated over the same solution.
 * Extension functions and expressions such as EXISTS are not known to be, so these are considered non-deterministic.
 * @param expression An expression.
 * @return If the expression is known to be deterministic.
 */
export function isExpressionDeterministic(expression: Algebra.Expression): boolean {
  if (isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
    return true;
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return !nonDeterministicOperators.has(expression.operator) && expression.args.every(isExpressionDeterministic);
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.NAMED)) {
    return deterministicNamedOperators.has(expression.name.value) && expression.args.every(isExpressionDeterministic);
  }
  return false;
}
