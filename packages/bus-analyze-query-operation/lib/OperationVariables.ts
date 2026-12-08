import type { BoundTermType, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils, transformer } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';
import type { IQueryOperationProperty } from './QueryOperationProperty';
import { admitsAnyTermType, intersectTermTypes, termTypesOfVariable, uniteTermTypes } from './TermTypes';

/**
 * The variables in scope of the solutions of an operation.
 * A variable can only be undefined in a solution if it has `canBeUndef`, and only be bound to the `termTypes` it has.
 */
export const PROPERTY_VARIABLES: IQueryOperationProperty<MetadataVariable[]> = {
  name: 'variables',
  combine: tightenVariables,
  unknown: unknownVariables,
};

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
 * Tightens variables with other variables of the same operation, which hold for them as well.
 * @param variables The variables to tighten, such as those in the metadata of a query operation output.
 * @param staticVariables Other variables of that operation, such as those computed without evaluating it.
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
 * The variables of an operation nothing is known about: every variable it mentions, each possibly undefined.
 * Those out of scope are included, so that no variable it binds is missing, even for an operation of an unknown type.
 * @param operation The operation.
 * @return Its variables, those in scope first.
 */
export function unknownVariables(operation: Algebra.Operation): MetadataVariable[] {
  const mentionedVariables: RDF.Variable[] = [];
  transformer.visitObject(operation, (object: Partial<RDF.Term>) => {
    if (object.termType === 'Variable') {
      mentionedVariables.push(<RDF.Variable> object);
    }
  });
  return uniqTerms([ ...algebraUtils.inScopeVariables(operation), ...mentionedVariables ])
    .map(variable => ({ variable, canBeUndef: true }));
}
