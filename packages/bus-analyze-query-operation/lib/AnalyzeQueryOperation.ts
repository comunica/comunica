import { ActionContextKey } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { getOperationSource } from '@comunica/utils-query-operation';
import type { MediatorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * Caches the values of the properties of each operation of a query, by property name,
 * so ancestors reuse what was computed for their inputs.
 * It is keyed on the operation object alone, so it assumes each operation is analyzed in a single context,
 * and it holds an entry only as long as its operation is in use, as it holds operations weakly.
 * A failed computation stays cached as a rejected promise.
 */
export const KEY_CONTEXT_ANALYSIS_CACHE = new ActionContextKey<
  Map<string, WeakMap<Algebra.Operation, Promise<unknown>>>
>('@comunica/bus-analyze-query-operation:cache');

/**
 * Gives the context a cache of property values, to share among all operations of a query, if it has none yet.
 * @param context The action context.
 * @return The context with a cache.
 */
export function withAnalysisCache(context: IActionContext): IActionContext {
  return context.has(KEY_CONTEXT_ANALYSIS_CACHE) ? context : context.set(KEY_CONTEXT_ANALYSIS_CACHE, new Map());
}

/**
 * Computes a property of an operation as the actors on the bus do, cached per operation within a query.
 * @param mediator The mediator over the analyze query operation bus.
 * @param property The property.
 * @param operation The operation.
 * @param context The action context, of which the cache is used if it has one.
 * @return Its value, or the value of an unknown operation where no actor computes it.
 */
export function analyzeQueryOperation<T>(
  mediator: MediatorAnalyzeQueryOperation,
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<T> {
  const cache = context.get(KEY_CONTEXT_ANALYSIS_CACHE);
  if (!cache) {
    return computeProperty(mediator, property, operation, context);
  }
  let values = cache.get(property.name);
  if (!values) {
    values = new WeakMap();
    cache.set(property.name, values);
  }
  let value = <Promise<T> | undefined> values.get(operation);
  if (!value) {
    value = computeProperty(mediator, property, operation, context);
    values.set(operation, value);
  }
  return value;
}

/**
 * Computes a property of an operation as the actors on the bus do, without caching.
 * @param mediator The mediator over the analyze query operation bus.
 * @param property The property.
 * @param operation The operation.
 * @param context The action context.
 * @return Its value where it is evaluated, or that of an unknown operation where no actor computes it.
 */
async function computeProperty<T>(
  mediator: MediatorAnalyzeQueryOperation,
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<T> {
  // A source evaluates the operation delegated to it in the query context merged with its own one.
  const sourceContext = getOperationSource(operation)?.context;
  const { value } = await mediator.mediate({
    operation,
    property,
    context: sourceContext ? context.merge(sourceContext) : context,
  });
  return property.inContext(value === undefined ? property.unknown(operation) : <T> value, operation, context);
}
