import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
import { KeysExpressionEvaluator, KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { Bindings, BindingsStream, IActionContext, IQueryOperationResultBindings } from '@comunica/types';
import { Algebra, algebraUtils, isKnownOperation, isKnownSubType } from '@comunica/utils-algebra';
import { bindingsToCompactString } from '@comunica/utils-bindings-factory';
import { getExpressionVariables, getOperationSource, getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { BigSet } from 'big-collections';

/**
 * Evaluates EXISTS or NOT EXISTS for many bindings as a hash semi-join or anti-join:
 * its pattern is evaluated once, and its solutions are indexed by the variables they share with the bindings.
 */
export class ExistenceIndex {
  /**
   * The approximate number of solutions that can be indexed in the time of evaluating the pattern for one binding.
   */
  public static readonly EVALUATION_COST = 10;

  private constructor(
    private readonly variables: RDF.Variable[],
    private readonly not: boolean,
    private readonly index = new BigSet<string>(),
  ) {}

  /**
   * Create an index for the given filter expression.
   * @param expression The filter expression.
   * @param input The bindings that are filtered.
   * @param mediatorQueryOperation A mediator for evaluating the pattern.
   * @param context The action context.
   * @return An index, or undefined if the expression can not be evaluated with one,
   * or if indexing is expected to be slower than evaluating the expression for each binding.
   */
  public static async create(
    expression: Algebra.Expression,
    input: IQueryOperationResultBindings,
    mediatorQueryOperation: MediatorQueryOperation,
    context: IActionContext,
  ): Promise<ExistenceIndex | undefined> {
    if (!isKnownSubType(expression, Algebra.ExpressionTypes.EXISTENCE) ||
      context.has(KeysExpressionEvaluator.existenceResolver)) {
      return;
    }
    const pattern = expression.input;
    const boundVariables = ExistenceIndex.getJoinableVariables(pattern);
    if (!boundVariables) {
      return;
    }

    const { variables, cardinality } = await input.metadata();
    const patternVariables = algebraUtils.inScopeVariables(pattern);
    const sharedVariables = variables.filter(({ variable }) => patternVariables.some(other => other.equals(variable)));
    if (sharedVariables.some(({ variable, canBeUndef }) =>
      canBeUndef || !boundVariables.some(other => other.equals(variable)))) {
      return;
    }

    // All solutions are needed, irrespective of any limit on the filtered bindings
    context = context.delete(KeysQueryOperation.limitIndicator);
    const maxSolutions = cardinality.value * ExistenceIndex.EVALUATION_COST;
    if (!(await ExistenceIndex.getInputCardinality(pattern, mediatorQueryOperation, context) <= maxSolutions)) {
      return;
    }

    const index = new ExistenceIndex(sharedVariables.map(({ variable }) => variable), expression.not);
    const { bindingsStream } = getSafeBindings(await mediatorQueryOperation.mediate({ operation: pattern, context }));
    return await index.fill(bindingsStream, input.bindingsStream, maxSolutions) ? index : undefined;
  }

  /**
   * Determine if joining with the solutions of an operation is equivalent to substituting variables in this operation,
   * which is how EXISTS is defined.
   * @param operation The operation inside EXISTS.
   * @return The variables that are bound in all solutions of the operation, or undefined if it is not equivalent.
   */
  public static getJoinableVariables(operation: Algebra.Operation): RDF.Variable[] | undefined {
    if (isKnownOperation(operation, Algebra.Types.PATTERN)) {
      return algebraUtils.inScopeVariables(operation);
    }
    if (isKnownOperation(operation, Algebra.Types.JOIN)) {
      const inputs = operation.input.map(input => ExistenceIndex.getJoinableVariables(input));
      return inputs.includes(undefined) ? undefined : <RDF.Variable[]> inputs.flat();
    }
    // Patterns over multiple sources are unions of patterns
    if (isKnownOperation(operation, Algebra.Types.UNION) &&
      operation.input.every(input => isKnownOperation(input, Algebra.Types.PATTERN))) {
      const [ first, ...others ] = operation.input.map(input => algebraUtils.inScopeVariables(input));
      return first?.filter(variable => others.every(other => other.some(otherVar => otherVar.equals(variable))));
    }
    if (isKnownOperation(operation, Algebra.Types.FILTER) && !ExistenceIndex.hasExistence(operation.expression)) {
      // Substitution can bind variables in the expression that are not bound by the input
      const variables = ExistenceIndex.getJoinableVariables(operation.input);
      return variables && getExpressionVariables(operation.expression)
        .every(variable => variables.some(other => other.equals(variable))) ?
        variables :
        undefined;
    }
  }

  private static hasExistence(expression: Algebra.Expression): boolean {
    if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR) ||
      isKnownSubType(expression, Algebra.ExpressionTypes.NAMED)) {
      return expression.args.some(arg => ExistenceIndex.hasExistence(arg));
    }
    return isKnownSubType(expression, Algebra.ExpressionTypes.EXISTENCE);
  }

  /**
   * Estimate how many solutions are read from the sources to evaluate a joinable operation.
   */
  private static async getInputCardinality(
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
      .map(input => ExistenceIndex.getInputCardinality(input, mediatorQueryOperation, context)));
    return cardinalities.reduce((sum, cardinality) => sum + cardinality, 0);
  }

  /**
   * Index solutions of the pattern.
   * @param solutions The solutions of the pattern.
   * @param input The filtered bindings, which stop the indexing when destroyed.
   * @param maxSolutions The number of solutions after which indexing is given up.
   * @return If the index is complete.
   */
  private fill(solutions: BindingsStream, input: BindingsStream, maxSolutions: number): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const stop = (complete: boolean): void => {
        solutions.destroy();
        resolve(complete);
      };
      let count = 0;
      solutions.on('error', reject);
      solutions.on('end', () => resolve(true));
      solutions.on('data', (bindings: Bindings) => {
        if (++count > maxSolutions || input.destroyed) {
          stop(false);
          return;
        }
        this.index.add(bindingsToCompactString(bindings, this.variables));
        // Without shared variables, a single solution determines the result for all bindings
        if (this.variables.length === 0) {
          stop(true);
        }
      });
    });
  }

  /**
   * Evaluate the expression for the given bindings.
   * @param bindings The bindings to filter.
   */
  public evaluate(bindings: Bindings): boolean {
    return this.index.has(bindingsToCompactString(bindings, this.variables)) !== this.not;
  }
}
