import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { getOperationSource } from '@comunica/utils-query-operation';
import type { MediatorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * Computes a property of an operation as the actors on the bus do.
 * @param mediator The mediator over the analyze query operation bus.
 * @param property The property.
 * @param operation The operation.
 * @param context The action context.
 * @param inputValues The values of the property for inputs of the operation, taken instead of analyzing those.
 * @return Its value where it is evaluated, or that of an unknown operation where no actor computes it.
 */
export async function analyzeQueryOperation<T extends NonNullable<unknown> | null>(
  mediator: MediatorAnalyzeQueryOperation,
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  context: IActionContext,
  inputValues?: Map<Algebra.Operation, T>,
): Promise<T> {
  const sourceContext = getOperationSource(operation)?.context;
  const { value } = await mediator.mediate({
    operation,
    property,
    inputValues,
    // The source evaluates the operation in its own context
    context: sourceContext && sourceContext.keys().length > 0 ? context.merge(sourceContext) : context,
  });
  return value === undefined ? property.unknown(operation) : <T> value;
}
