import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContextKey } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { getOperationSource } from '@comunica/utils-query-operation';
import type { MediatorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * Caches the values of the properties of each operation of a query, by property name,
 * so ancestors reuse what was computed for their inputs.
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
  let values = cache?.get(property.name);
  if (cache && !values) {
    values = new WeakMap();
    cache.set(property.name, values);
  }
  let value = <Promise<T> | undefined> values?.get(operation);
  if (!value) {
    value = computeProperty(mediator, property, operation, context);
    values?.set(operation, value);
  }
  return value;
}

/**
 * Computes a property of an operation as the actors on the bus do, without caching.
 * @param mediator The mediator over the analyze query operation bus.
 * @param property The property.
 * @param operation The operation.
 * @param context The action context.
 * @return Its value, or the value of an unknown operation where no actor computes it.
 */
async function computeProperty<T>(
  mediator: MediatorAnalyzeQueryOperation,
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<T> {
  if (isDelegatedToSilentSource(operation)) {
    return property.unknown(operation);
  }
  const { value } = await mediator.mediate({ operation, property, context });
  return value === undefined ? property.unknown(operation) : <T> value;
}

/**
 * Whether an operation is delegated to the target of a SERVICE SILENT clause,
 * which yields a single empty solution instead of the solutions of the operation when it fails.
 * @param operation The operation.
 * @return Whether nothing is known about the solutions of the operation.
 */
export function isDelegatedToSilentSource(operation: Algebra.Operation): boolean {
  return Boolean(getOperationSource(operation)?.context?.get(KeysQueryOperation.silent));
}
