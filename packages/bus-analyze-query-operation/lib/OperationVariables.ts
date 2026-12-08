import type { BoundTermType, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils, transformer } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';
import type { IQueryOperationProperty } from './QueryOperationProperty';
import { admitsAnyTermType, intersectTermTypes, termTypesOfVariable } from './TermTypes';

/**
 * The variables in scope of the solutions of an operation.
 * A variable can only be undefined in a solution if it has `canBeUndef`, and only be bound to the `termTypes` it has.
 */
export const PROPERTY_VARIABLES: IQueryOperationProperty<MetadataVariable[]> = {
  name: 'variables',
  combine: meetVariables,
  unknown: unknownVariables,
  silenced: silencedVariables,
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
 * Combines two computations of the variables of the same operation into one as tight as both.
 * A variable out of scope in either is never bound, so it is left out.
 * @param variablesA Variables of the operation.
 * @param variablesB Other variables of the operation.
 * @return The variables in scope in both, certainly bound or restricted in term types wherever either says so.
 */
export function meetVariables(variablesA: MetadataVariable[], variablesB: MetadataVariable[]): MetadataVariable[] {
  const namesB = new Set(variablesB.map(variable => variable.variable.value));
  return tightenVariables(variablesA.filter(variable => namesB.has(variable.variable.value)), variablesB);
}

/**
 * The variables of an operation that yields a single empty solution instead of its solutions when it fails.
 * @param variables The variables of the operation when it does not fail.
 * @return The same variables, none certainly bound.
 */
export function silencedVariables(variables: MetadataVariable[]): MetadataVariable[] {
  return variables.map(variable => ({ ...variable, canBeUndef: true }));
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
