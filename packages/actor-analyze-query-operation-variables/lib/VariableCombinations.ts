import type { MetadataVariable } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';

/**
 * Indexes variables on their name.
 * @param variables The variables.
 * @return The variables by name.
 */
export function indexVariables(variables: MetadataVariable[]): Map<string, MetadataVariable> {
  return new Map(variables.map(variable => [ variable.variable.value, variable ]));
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
 * @param selectedVariables The variables to select, such as those of a projection, possibly repeated, as in
 * `GROUP BY ?x ?x`.
 * @return The selected variables, each once.
 */
export function projectVariables(
  inputVariables: MetadataVariable[],
  selectedVariables: RDF.Variable[],
): MetadataVariable[] {
  const inputByName = indexVariables(inputVariables);
  return uniqTerms(selectedVariables).map(variable => inputByName.get(variable.value) ?? neverBoundVariable(variable));
}

/**
 * Sets a variable among variables, replacing the one of the same name in place.
 * @param variables The variables.
 * @param variable The variable to set.
 * @return The variables with it, appended if none had its name.
 */
export function overrideVariable(variables: MetadataVariable[], variable: MetadataVariable): MetadataVariable[] {
  const index = variables.findIndex(entry => entry.variable.equals(variable.variable));
  return index < 0 ? [ ...variables, variable ] : variables.with(index, variable);
}
