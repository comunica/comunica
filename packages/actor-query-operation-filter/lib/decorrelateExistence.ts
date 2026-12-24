import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
import type { MediatorRdfJoin } from '@comunica/bus-rdf-join';
import { KeysExpressionEvaluator, KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { IActionContext, IQueryOperationResultBindings } from '@comunica/types';
import { Algebra, AlgebraFactory, algebraUtils, isKnownOperation, isKnownSubType } from '@comunica/utils-algebra';
import { getExpressionVariables, getOperationSource, getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';

/**
 * The approximate number of solutions that can be joined in the time of evaluating a pattern for one binding.
 */
const EVALUATION_COST = 10;

/**
 * Determine the variables through which the pattern of an EXISTS or NOT EXISTS expression is correlated with the
 * filtered bindings.
 * @param expression The filter expression.
 * @param input The bindings that are filtered.
 * @param context The action context.
 * @return The correlated variables, or undefined if the expression can not be decorrelated into a join.
 */
export async function getCorrelatedVariables(
  expression: Algebra.Expression,
  input: IQueryOperationResultBindings,
  context: IActionContext,
): Promise<RDF.Variable[] | undefined> {
  if (!isKnownSubType(expression, Algebra.ExpressionTypes.EXISTENCE) ||
    context.has(KeysExpressionEvaluator.existenceResolver)) {
    return;
  }
  const certainVariables = getCertainVariablesIfDecorrelatable(expression.input);
  if (!certainVariables) {
    return;
  }
  const patternVariables = algebraUtils.inScopeVariables(expression.input);
  const correlatedVariables = (await input.metadata()).variables
    .filter(({ variable }) => patternVariables.some(other => other.equals(variable)));
  if (correlatedVariables.every(({ variable, canBeUndef }) =>
    !canBeUndef && certainVariables.some(other => other.equals(variable)))) {
    return correlatedVariables.map(({ variable }) => variable);
  }
}

/**
 * Decorrelate a filter over EXISTS into a semi-join, which is an inner join with the distinct solutions of its pattern
 * projected onto the correlated variables, or a filter over NOT EXISTS into an anti-join, which is MINUS.
 * @param operation The filter operation.
 * @param input The bindings that are filtered.
 * @param correlatedVariables The correlated variables, which must not be empty for MINUS to be an anti-join.
 * @param mediatorQueryOperation A mediator for evaluating the pattern.
 * @param mediatorJoin A mediator for joining.
 * @param context The action context.
 * @return The filtered bindings,
 * or undefined if joining is expected to be slower than evaluating the expression for each binding.
 */
export async function decorrelateExistence(
  operation: Algebra.Filter,
  input: IQueryOperationResultBindings,
  correlatedVariables: RDF.Variable[],
  mediatorQueryOperation: MediatorQueryOperation,
  mediatorJoin: MediatorRdfJoin,
  context: IActionContext,
): Promise<IQueryOperationResultBindings | undefined> {
  const expression = <Algebra.ExistenceExpression> operation.expression;
  // Most bindings are usually kept by NOT EXISTS, so only few are read if there is a limit
  const limit = expression.not ? context.get(KeysQueryOperation.limitIndicator) : undefined;
  const maxSolutions = EVALUATION_COST *
    Math.min((await input.metadata()).cardinality.value, limit ?? Number.POSITIVE_INFINITY);
  // All solutions of the pattern are needed, irrespective of any limit on the filtered bindings
  const patternContext = context.delete(KeysQueryOperation.limitIndicator);
  if (await getInputCardinality(expression.input, mediatorQueryOperation, patternContext) > maxSolutions) {
    return;
  }

  const algebraFactory = new AlgebraFactory(context.getSafe(KeysInitQuery.dataFactory));
  const pattern = expression.not ?
    expression.input :
    algebraFactory.createDistinct(algebraFactory.createProject(expression.input, correlatedVariables));
  const output = getSafeBindings(await mediatorQueryOperation.mediate({ operation: pattern, context: patternContext }));
  if ((await output.metadata()).cardinality.value > maxSolutions) {
    output.bindingsStream.destroy();
    return;
  }

  return await mediatorJoin.mediate({
    type: expression.not ? 'minus' : 'inner',
    entries: [{ output: input, operation: operation.input }, { output, operation: pattern }],
    context,
  });
}

/**
 * Estimate how many solutions are read from the sources to evaluate an operation that can be decorrelated.
 */
async function getInputCardinality(
  operation: Algebra.Operation,
  mediatorQueryOperation: MediatorQueryOperation,
  context: IActionContext,
): Promise<number> {
  if (isKnownOperation(operation, Algebra.Types.PATTERN) || getOperationSource(operation)) {
    const output = getSafeBindings(await mediatorQueryOperation
      .mediate({ operation, context: context.delete(KeysInitQuery.physicalQueryPlanLogger) }));
    const { cardinality } = await output.metadata();
    output.bindingsStream.destroy();
    return cardinality.value;
  }
  const inputs = [ (<Algebra.Join | Algebra.Union | Algebra.Filter> operation).input ].flat();
  const cardinalities = await Promise.all(inputs
    .map(input => getInputCardinality(input, mediatorQueryOperation, context)));
  return cardinalities.reduce((sum, cardinality) => sum + cardinality, 0);
}

/**
 * Determine if joining with the solutions of an operation is equivalent to evaluating it in correlation with each
 * binding, which is how EXISTS is defined.
 * @param operation The operation inside EXISTS.
 * @return The certain variables of the operation, which are bound in all its solutions,
 * or undefined if it can not be decorrelated.
 */
export function getCertainVariablesIfDecorrelatable(operation: Algebra.Operation): RDF.Variable[] | undefined {
  if (isKnownOperation(operation, Algebra.Types.PATTERN)) {
    return algebraUtils.inScopeVariables(operation);
  }
  if (isKnownOperation(operation, Algebra.Types.JOIN)) {
    const inputs = operation.input.map(input => getCertainVariablesIfDecorrelatable(input));
    return inputs.includes(undefined) ? undefined : <RDF.Variable[]> inputs.flat();
  }
  // Patterns over multiple sources are unions of patterns
  if (isKnownOperation(operation, Algebra.Types.UNION) &&
    operation.input.every(input => isKnownOperation(input, Algebra.Types.PATTERN))) {
    const [ first, ...others ] = operation.input.map(input => algebraUtils.inScopeVariables(input));
    return first?.filter(variable => others.every(other => other.some(otherVar => otherVar.equals(variable))));
  }
  if (isKnownOperation(operation, Algebra.Types.FILTER) && !hasExistence(operation.expression)) {
    // In correlated evaluation, the expression can also use variables of the filtered bindings
    const variables = getCertainVariablesIfDecorrelatable(operation.input);
    return variables && getExpressionVariables(operation.expression)
      .every(variable => variables.some(other => other.equals(variable))) ?
      variables :
      undefined;
  }
}

function hasExistence(expression: Algebra.Expression): boolean {
  if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR) ||
    isKnownSubType(expression, Algebra.ExpressionTypes.NAMED)) {
    return expression.args.some(arg => hasExistence(arg));
  }
  return isKnownSubType(expression, Algebra.ExpressionTypes.EXISTENCE);
}
