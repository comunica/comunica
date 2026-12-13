import { ActionContext, ActionContextKey } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { getOperationSource } from '@comunica/utils-query-operation';
import type { MediatorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * Cached values of properties by property name, each by operation: a value, or a function computing it on first use,
 * which gives undefined where the value is to be computed as usual.
 */
export type AnalysisCache = Map<
  string,
  WeakMap<Algebra.Operation, Promise<unknown> | (() => Promise<unknown> | undefined)>
>;

/**
 * Caches the values of the properties of each operation of a query, by property name,
 * so ancestors reuse what was computed for their inputs.
 * It is keyed on the operation object alone, so a context that changes what an operation is analyzed as,
 * such as that of a source, comes with a cache of its own.
 * It holds an entry only as long as its operation is in use, as it holds operations weakly.
 * A failed computation stays cached as a rejected promise.
 * An entry can also be a function that computes the value on first use, such as from that of another operation.
 * @example ```ts
 * { variables: WeakMap, otherProperty: WeakMap }
 * ```
 */
export const KEY_CONTEXT_ANALYSIS_CACHE = new ActionContextKey<AnalysisCache>(
  '@comunica/bus-analyze-query-operation:cache',
);

/**
 * The mediator over the analyze query operation bus, for analyzing operations from actors that are not given one.
 */
export const KEY_CONTEXT_ANALYSIS_MEDIATOR = new ActionContextKey<MediatorAnalyzeQueryOperation>(
  '@comunica/bus-analyze-query-operation:mediator',
);

/**
 * Gives the context a cache of property values, to share among all operations of a query, if it has none yet.
 * @param context The action context.
 * @return The context with a cache.
 */
export function withAnalysisCache(context: IActionContext): IActionContext {
  return context.has(KEY_CONTEXT_ANALYSIS_CACHE) ? context : context.set(KEY_CONTEXT_ANALYSIS_CACHE, new Map());
}

/**
 * Lets actors analyze operations through the context, with a cache shared among all operations of a query.
 * @param context The action context.
 * @param mediator The mediator over the analyze query operation bus.
 * @return The context with the mediator and a cache.
 */
export function withAnalysisMediator(context: IActionContext, mediator: MediatorAnalyzeQueryOperation): IActionContext {
  return withAnalysisCache(context.set(KEY_CONTEXT_ANALYSIS_MEDIATOR, mediator));
}

/**
 * Computes a property of an operation through the mediator in the context, as `analyzeQueryOperation` does.
 * @param property The property.
 * @param operation The operation.
 * @param context The action context.
 * @return Its value, or undefined if the context has no mediator.
 */
export function analyzeQueryOperationInContext<T extends NonNullable<unknown> | null>(
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<T> | undefined {
  const mediator = context.get(KEY_CONTEXT_ANALYSIS_MEDIATOR);
  return mediator && analyzeQueryOperation(mediator, property, operation, context);
}

/**
 * Computes a property of an operation as the actors on the bus do, cached per operation within a query.
 * @param mediator The mediator over the analyze query operation bus.
 * @param property The property.
 * @param operation The operation.
 * @param context The action context, of which the cache is used if it has one.
 * @return Its value, or the value of an unknown operation where no actor computes it.
 */
export function analyzeQueryOperation<T extends NonNullable<unknown> | null>(
  mediator: MediatorAnalyzeQueryOperation,
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<T> {
  const cache = context.get(KEY_CONTEXT_ANALYSIS_CACHE);
  if (!cache) {
    return computeProperty(mediator, property, operation, context);
  }
  const values = getCachedValues(cache, property);
  const cached = <Promise<T> | (() => Promise<T> | undefined) | undefined> values.get(operation);
  if (cached instanceof Promise) {
    return cached;
  }
  const value = cached?.() ?? computeProperty(mediator, property, operation, context);
  values.set(operation, value);
  return value;
}

/**
 * Lets the cache in the context compute a property of an operation on first use with the given function,
 * unless the cache already has a value for it.
 * @param property The property.
 * @param operation The operation.
 * @param computeValue Computes its value, or gives undefined to compute it as usual.
 * @param context The action context, of which the cache is used if it has one.
 */
export function cacheQueryOperationProperty<T extends NonNullable<unknown> | null>(
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  computeValue: () => Promise<T> | undefined,
  context: IActionContext,
): void {
  const cache = context.get(KEY_CONTEXT_ANALYSIS_CACHE);
  if (cache) {
    const values = getCachedValues(cache, property);
    if (!values.has(operation)) {
      values.set(operation, computeValue);
    }
  }
}

/**
 * The cached values of a property, created if the cache has none yet.
 * @param cache The cache.
 * @param property The property.
 * @return The cached values of the property, by operation.
 */
function getCachedValues(
  cache: AnalysisCache,
  property: IQueryOperationProperty<NonNullable<unknown> | null>,
): WeakMap<Algebra.Operation, Promise<unknown> | (() => Promise<unknown> | undefined)> {
  let values = cache.get(property.name);
  if (!values) {
    values = new WeakMap();
    cache.set(property.name, values);
  }
  return values;
}

/**
 * Computes a property of an operation as the actors on the bus do, without caching.
 * @param mediator The mediator over the analyze query operation bus.
 * @param property The property.
 * @param operation The operation.
 * @param context The action context.
 * @return Its value where it is evaluated, or that of an unknown operation where no actor computes it.
 */
async function computeProperty<T extends NonNullable<unknown> | null>(
  mediator: MediatorAnalyzeQueryOperation,
  property: IQueryOperationProperty<T>,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<T> {
  const sourceContext = getOperationSource(operation)?.context;
  const { value } = await mediator.mediate({
    operation,
    property,
    context: sourceContext && sourceContext.keys().length > 0 ? inSourceContext(context, sourceContext) : context,
  });
  return value === undefined ? property.unknown(operation) : <T> value;
}

/**
 * The context an operation delegated to a source is analyzed in: the query context merged with that of the source,
 * as the source evaluates it there. Where that changes the context, it gets a cache of its own,
 * as the cache is keyed on the operation alone, and the operations within it may be analyzed apart from it as well.
 * @param context The action context.
 * @param sourceContext The context of the source.
 * @return The context to analyze the operation in.
 */
function inSourceContext(context: IActionContext, sourceContext: IActionContext): IActionContext {
  // Merging copies the context once, so the fresh cache is merged in along with the source context.
  return context.has(KEY_CONTEXT_ANALYSIS_CACHE) ?
    context.merge(sourceContext, new ActionContext({ [KEY_CONTEXT_ANALYSIS_CACHE.name]: new Map() })) :
    context.merge(sourceContext);
}
