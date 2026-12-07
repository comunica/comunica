import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContextKey } from '@comunica/core';
import type { BoundTermType, IActionContext, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils } from '@comunica/utils-algebra';
import { getOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';
import type { MediatorQueryOperationVariables } from './ActorQueryOperationVariables';
import { admitsAnyTermType, intersectTermTypes, termTypesOfVariable, uniteTermTypes } from './TermTypes';

/**
 * Caches the variables of each operation of a query, so ancestors reuse what was computed for their inputs.
 */
export const KEY_CONTEXT_OPERATION_VARIABLES_CACHE = new ActionContextKey<
  WeakMap<Algebra.Operation, Promise<MetadataVariable[]>>
>('@comunica/bus-query-operation-variables:cache');

/**
 * Indexes variables on their name.
 * @param variables The variables.
 * @return The variables by name.
 */
export function indexVariables(variables: MetadataVariable[]): Map<string, MetadataVariable> {
  return new Map(variables.map(variable => [ variable.variable.value, variable ]));
}

/**
 * Sets the term types of a variable, leaving them out where they admit any term type.
 * @param variable The variable.
 * @param termTypes The term types it can be bound to.
 * @return The variable with those term types.
 */
export function withTermTypes(variable: MetadataVariable, termTypes: readonly BoundTermType[]): MetadataVariable {
  const { termTypes: _, ...untypedVariable } = variable;
  return admitsAnyTermType(termTypes) ? untypedVariable : { ...untypedVariable, termTypes: [ ...termTypes ]};
}

/**
 * Restricts the term types of a variable to those it also has to satisfy.
 * @param variable The variable.
 * @param termTypes The term types it also has to satisfy.
 * @return The variable with only the term types both admit.
 */
export function narrowVariable(variable: MetadataVariable, termTypes: readonly BoundTermType[]): MetadataVariable {
  return withTermTypes(variable, intersectTermTypes([ termTypesOfVariable(variable), termTypes ]));
}

/**
 * A variable that is in scope but never bound, such as a projected variable its input does not bind.
 * @param variable The variable.
 * @return The variable, possibly undefined and of no term type.
 */
export function neverBoundVariable(variable: RDF.Variable): MetadataVariable {
  return { variable, canBeUndef: true, termTypes: []};
}

/**
 * Selects variables from those of an input, of which those the input does not bind are never bound.
 * @param inputVariables The variables of the input.
 * @param selectedVariables The variables to select, such as those of a projection.
 * @return The selected variables.
 */
export function projectVariables(
  inputVariables: MetadataVariable[],
  selectedVariables: RDF.Variable[],
): MetadataVariable[] {
  const inputByName = indexVariables(inputVariables);
  return selectedVariables.map(variable => inputByName.get(variable.value) ?? neverBoundVariable(variable));
}

/**
 * Collects the variables of the given inputs, combining the entries of each variable name.
 * @param inputs The variables of each input.
 * @param combine Combines the entries of one variable, one per input, undefined for an input not having it in scope.
 * @return The combined variables, in order of first occurrence.
 */
function combineVariables(
  inputs: MetadataVariable[][],
  combine: (entries: (MetadataVariable | undefined)[]) => { canBeUndef: boolean; termTypes: readonly BoundTermType[] },
): MetadataVariable[] {
  const indexedInputs = inputs.map(indexVariables);
  return uniqTerms(inputs.flat().map(entry => entry.variable)).map((variable) => {
    const { canBeUndef, termTypes } = combine(indexedInputs.map(input => input.get(variable.value)));
    return withTermTypes({ variable, canBeUndef }, termTypes);
  });
}

/**
 * The variables of the join of the given inputs, which merges a solution of each.
 * A variable is certainly bound where an input binds it certainly, which then decides its term types.
 * @param inputs The variables of each input.
 * @return The variables of their join.
 */
export function joinedVariables(inputs: MetadataVariable[][]): MetadataVariable[] {
  return combineVariables(inputs, (entries) => {
    const certainEntries = entries.filter(entry => entry?.canBeUndef === false);
    return certainEntries.length > 0 ?
        { canBeUndef: false, termTypes: intersectTermTypes(certainEntries.map(termTypesOfVariable)) } :
        { canBeUndef: true, termTypes: uniteTermTypes(entries.map(termTypesOfVariable)) };
  });
}

/**
 * The variables of the union of the given inputs, which takes each solution from one of them.
 * A variable is certainly bound only where every input binds it certainly, and takes the term types of any.
 * @param inputs The variables of each input.
 * @return The variables of their union.
 */
export function unitedVariables(inputs: MetadataVariable[][]): MetadataVariable[] {
  return combineVariables(inputs, entries => ({
    canBeUndef: entries.some(entry => entry?.canBeUndef !== false),
    termTypes: uniteTermTypes(entries.map(termTypesOfVariable)),
  }));
}

/**
 * Tightens variables with those computed statically for the same operation, which hold for them as well.
 * @param variables The variables to tighten, such as those in the metadata of a query operation output.
 * @param staticVariables The variables of that operation as the query operation variables bus computes them.
 * @return The variables, certainly bound or restricted in term types wherever either says so.
 */
export function tightenVariables(
  variables: MetadataVariable[],
  staticVariables: MetadataVariable[],
): MetadataVariable[] {
  const staticByName = indexVariables(staticVariables);
  return variables.map((variable) => {
    const staticVariable = staticByName.get(variable.variable.value);
    if (!staticVariable) {
      return variable;
    }
    const canBeUndef = variable.canBeUndef && staticVariable.canBeUndef;
    return { ...narrowVariable(variable, termTypesOfVariable(staticVariable)), canBeUndef };
  });
}

/**
 * The variables of an operation as the actors on the bus compute them, cached per operation within a query.
 * @param mediator The mediator over the query operation variables bus.
 * @param operation The operation.
 * @param context The action context, of which the cache is used if it has one.
 * @return Its variables, or, where no actor handles it, those in scope, each possibly undefined.
 */
export function mediateOperationVariables(
  mediator: MediatorQueryOperationVariables,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<MetadataVariable[]> {
  const cache = context.get(KEY_CONTEXT_OPERATION_VARIABLES_CACHE);
  let variables = cache?.get(operation);
  if (!variables) {
    variables = computeOperationVariables(mediator, operation, context);
    cache?.set(operation, variables);
  }
  return variables;
}

/**
 * The variables of an operation as the actors on the bus compute them, without caching.
 * @param mediator The mediator over the query operation variables bus.
 * @param operation The operation.
 * @param context The action context.
 * @return Its variables, or, where no actor handles it, those in scope, each possibly undefined.
 */
async function computeOperationVariables(
  mediator: MediatorQueryOperationVariables,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<MetadataVariable[]> {
  if (isDelegatedToSilentSource(operation)) {
    return inScopeVariablesPossiblyUndefined(operation);
  }
  const action = { operation, context };
  // Publishing rejects when no actor is subscribed for the operation type at all.
  const actor = await mediator.mediateActor(action).catch(() => {});
  if (!actor?.isPassed()) {
    return inScopeVariablesPossiblyUndefined(operation);
  }
  return (await actor.get().runObservable(action, actor.getSideData())).variables;
}

/**
 * The variables in scope of an operation, each possibly undefined and of any term type.
 * @param operation The operation.
 * @return Its variables, about which nothing is known.
 */
function inScopeVariablesPossiblyUndefined(operation: Algebra.Operation): MetadataVariable[] {
  return algebraUtils.inScopeVariables(operation).map(variable => ({ variable, canBeUndef: true }));
}

/**
 * Whether an operation is delegated to the target of a SERVICE SILENT clause,
 * which yields a single empty solution instead of the solutions of the operation when it fails.
 * @param operation The operation.
 * @return Whether no variable of the operation is certainly bound.
 */
export function isDelegatedToSilentSource(operation: Algebra.Operation): boolean {
  return Boolean(getOperationSource(operation)?.context?.get(KeysQueryOperation.silent));
}
