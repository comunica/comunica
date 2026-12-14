import type { MetadataVariable, TermTypeSet } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';
import { ANY_TERM_TYPES, termTypesOfVariable } from './TermTypes';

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
  return { variable, canBeUndef: true, termTypes: 0 };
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

/**
 * Sets the term types of a variable, leaving them out where they admit any term type.
 * @param variable The variable.
 * @param termTypes The term types it can be bound to.
 * @return The variable with those term types.
 */
export function withTermTypes(variable: MetadataVariable, termTypes: TermTypeSet): MetadataVariable {
  const { termTypes: _, ...untypedVariable } = variable;
  return termTypes === ANY_TERM_TYPES ? untypedVariable : { ...untypedVariable, termTypes };
}

/**
 * Restricts the term types of a variable to those it also has to satisfy.
 * @param variable The variable.
 * @param termTypes The term types it also has to satisfy.
 * @return The variable with only the term types both admit.
 */
export function narrowVariable(variable: MetadataVariable, termTypes: TermTypeSet): MetadataVariable {
  return withTermTypes(variable, termTypesOfVariable(variable) & termTypes);
}

/**
 * Collects the variables of the given inputs, combining the entries of each variable name.
 * @param inputs The variables of each input, of which only the first entry of a variable counts.
 * @param combine Combines the entries of one variable, one of each input having it in scope,
 * and whether every input has it in scope.
 * @return The combined variables, in order of first occurrence.
 */
function combineVariables(
  inputs: MetadataVariable[][],
  combine: (entries: MetadataVariable[], inEveryInput: boolean) =>
  { canBeUndef: boolean; termTypes: TermTypeSet },
): MetadataVariable[] {
  const entriesByName = new Map<string, MetadataVariable[]>();
  for (const input of inputs) {
    const namesOfInput = new Set<string>();
    for (const entry of input) {
      const name = entry.variable.value;
      if (!namesOfInput.has(name)) {
        namesOfInput.add(name);
        const entries = entriesByName.get(name);
        if (entries) {
          entries.push(entry);
        } else {
          entriesByName.set(name, [ entry ]);
        }
      }
    }
  }
  return [ ...entriesByName.values() ].map((entries) => {
    const { canBeUndef, termTypes } = combine(entries, entries.length === inputs.length);
    return withTermTypes({ variable: entries[0].variable, canBeUndef }, termTypes);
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
    const certainEntries = entries.filter(entry => !entry.canBeUndef);
    return certainEntries.length > 0 ?
        { canBeUndef: false, termTypes: intersectTermTypesOf(certainEntries) } :
        { canBeUndef: true, termTypes: uniteTermTypesOf(entries) };
  });
}

/**
 * The variables of the union of the given inputs, which takes each solution from one of them.
 * A variable is certainly bound only where every input binds it certainly, and takes the term types of any.
 * @param inputs The variables of each input.
 * @return The variables of their union.
 */
export function unitedVariables(inputs: MetadataVariable[][]): MetadataVariable[] {
  return combineVariables(inputs, (entries, inEveryInput) => ({
    canBeUndef: !inEveryInput || entries.some(entry => entry.canBeUndef),
    termTypes: uniteTermTypesOf(entries),
  }));
}

/**
 * The term types all of the given variables can be bound to.
 * @param variables The variables.
 * @return The intersection of their term types.
 */
function intersectTermTypesOf(variables: MetadataVariable[]): TermTypeSet {
  return variables.reduce((termTypes, variable) => termTypes & termTypesOfVariable(variable), ANY_TERM_TYPES);
}

/**
 * The term types any of the given variables can be bound to.
 * @param variables The variables.
 * @return The union of their term types.
 */
function uniteTermTypesOf(variables: MetadataVariable[]): TermTypeSet {
  return variables.reduce((termTypes, variable) => termTypes | termTypesOfVariable(variable), 0);
}
