import { ActionContext, ActionContextKey } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { getOperationSource } from '@comunica/utils-query-operation';
import type { MediatorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * Caches the values of the properties of each operation of a query, by property name,
 * so ancestors reuse what was computed for their inputs.
 * It is keyed on the operation object alone, so a context that changes what an operation is analyzed as,
 * such as that of a source, comes with a cache of its own.
 * It holds an entry only as long as its operation is in use, as it holds operations weakly.
 * A failed computation stays cached as a rejected promise.
 * @example ```ts
 * { variables: WeakMap, otherProperty: WeakMap }
 * ```
 */
export const KEY_CONTEXT_ANALYSIS_CACHE = new ActionContextKey<
  Map<string, WeakMap<Algebra.Operation, Promise<unknown>>>
>('@comunica/bus-analyze-query-operation:cache');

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
 * Where there is a cache, the property may derive the value from that of another operation instead.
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
  let values = cache.get(property.name);
  if (!values) {
    values = new WeakMap();
    cache.set(property.name, values);
  }
  let value = <Promise<T> | undefined> values.get(operation);
  if (!value) {
    value = property.derive?.(operation, other => analyzeQueryOperation(mediator, property, other, context)) ??
      computeProperty(mediator, property, operation, context);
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
