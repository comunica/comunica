import type { MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { transformer } from '@comunica/utils-algebra';
import { isDelegatedToSilentSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * The variables in scope of the solutions of an operation.
 * A variable can only be undefined in a solution if it has `canBeUndef`, and only be bound to the `termTypes` it has.
 */
export const PROPERTY_VARIABLES: IQueryOperationProperty<MetadataVariable[]> = {
  name: 'variables',
  unknown: unknownVariables,
  inContext: variablesInContext,
};

/**
 * The variables of an operation nothing is known about: every variable it mentions, each possibly undefined.
 * Those out of scope are included, so that no variable it binds is missing, even for an operation of an unknown type.
 * @param operation The operation.
 * @return Its variables.
 */
function unknownVariables(operation: Algebra.Operation): MetadataVariable[] {
  const variables = new Map<string, RDF.Variable>();
  transformer.visitObject(operation, (object: Partial<RDF.Term>) => {
    if (object.termType === 'Variable' && !variables.has(object.value!)) {
      variables.set(object.value!, <RDF.Variable> object);
    }
  });
  return [ ...variables.values() ].map(variable => ({ variable, canBeUndef: true }));
}

/**
 * The variables of an operation where it is evaluated: none certainly bound where it is delegated to the target of a
 * SERVICE SILENT clause, which yields a single empty solution instead of failing.
 * This applies to an operation of any type, whichever actor computes its variables.
 * @param variables The variables of the operation on its own.
 * @param operation The operation.
 * @return Its variables there.
 */
function variablesInContext(variables: MetadataVariable[], operation: Algebra.Operation): MetadataVariable[] {
  return isDelegatedToSilentSource(operation) ?
    variables.map(variable => ({ ...variable, canBeUndef: true })) :
    variables;
}
