import type { IActionContext, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils } from '@comunica/utils-algebra';
import type { MediatorQueryOperationVariables } from './ActorQueryOperationVariables';
import type { TermType } from './TermTypes';
import { ANY_TERM_TYPES, intersectTermTypes, termTypesOf, uniteTermTypes } from './TermTypes';

/**
 * Indexes variables on their name.
 * @param variables The variables.
 * @return The variables by name.
 */
export function indexVariables(variables: MetadataVariable[]): Map<string, MetadataVariable> {
  return new Map(variables.map(variable => [ variable.variable.value, variable ]));
}

/**
 * Restricts the term types of a variable to those it also has to satisfy.
 * @param variable The variable.
 * @param termTypes The term types it also has to satisfy.
 * @return The variable with only the term types both admit, the same variable if all term types satisfy.
 */
export function narrowVariable(variable: MetadataVariable, termTypes: readonly TermType[]): MetadataVariable {
  if (ANY_TERM_TYPES.every(termType => termTypes.includes(termType))) {
    return variable;
  }
  return { ...variable, termTypes: intersectTermTypes([ termTypesOf(variable), termTypes ]) };
}

/**
 * Collects the variables of the given inputs, combining the entries of each variable name.
 * @param inputs The variables of each input.
 * @param combine Combines the entries of one variable, one per input, undefined for an input not having it in scope.
 * @return The combined variables, in order of first occurrence.
 */
function combineVariables(
  inputs: MetadataVariable[][],
  combine: (entries: (MetadataVariable | undefined)[]) => Omit<MetadataVariable, 'variable'>,
): MetadataVariable[] {
  const indexedInputs = inputs.map(indexVariables);
  const variables = indexVariables(inputs.flat());
  return [ ...variables.values() ].map(({ variable }) => ({
    variable,
    ...combine(indexedInputs.map(input => input.get(variable.value))),
  }));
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
        { canBeUndef: false, termTypes: intersectTermTypes(certainEntries.map(termTypesOf)) } :
        { canBeUndef: true, termTypes: uniteTermTypes(entries.map(termTypesOf)) };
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
    termTypes: uniteTermTypes(entries.map(termTypesOf)),
  }));
}

/**
 * Tightens variables with bounds that hold for them as well, such as static bounds for those found at runtime.
 * @param variables The variables to tighten.
 * @param bounds Variables that hold as well, where one of the same name exists.
 * @return The variables, certainly bound or restricted in term types wherever either says so.
 */
export function meetVariables(variables: MetadataVariable[], bounds: MetadataVariable[]): MetadataVariable[] {
  const boundsByName = indexVariables(bounds);
  return variables.map((variable) => {
    const bound = boundsByName.get(variable.variable.value);
    return bound ?
        { ...narrowVariable(variable, termTypesOf(bound)), canBeUndef: variable.canBeUndef && bound.canBeUndef } :
      variable;
  });
}

/**
 * The variables of an operation as the actors on the bus compute them.
 * @param mediator The mediator over the query operation variables bus.
 * @param operation The operation.
 * @param context The action context.
 * @return Its variables, or, where no actor handles it, those in scope, each possibly undefined.
 */
export async function mediateOperationVariables(
  mediator: MediatorQueryOperationVariables,
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<MetadataVariable[]> {
  const action = { operation, context };
  // Publishing rejects when no actor is subscribed for the operation type at all.
  const actor = await mediator.mediateActor(action).catch(() => {});
  if (!actor?.isPassed()) {
    return algebraUtils.inScopeVariables(operation).map(variable => ({ variable, canBeUndef: true }));
  }
  return (await actor.get().runObservable(action, actor.getSideData())).variables;
}
