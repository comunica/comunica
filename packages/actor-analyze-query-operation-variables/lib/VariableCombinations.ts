import {
  indexVariables,
  intersectTermTypes,
  termTypesOfVariable,
  uniteTermTypes,
  withTermTypes,
} from '@comunica/bus-analyze-query-operation';
import type { BoundTermType, MetadataVariable } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';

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
 * Sets a variable among variables, replacing the one of the same name in place.
 * @param variables The variables.
 * @param variable The variable to set.
 * @return The variables with it, appended if none had its name.
 */
export function overrideVariable(variables: MetadataVariable[], variable: MetadataVariable): MetadataVariable[] {
  const overridden = variables.map(entry => entry.variable.equals(variable.variable) ? variable : entry);
  return overridden.includes(variable) ? overridden : [ ...variables, variable ];
}
