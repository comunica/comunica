import type { Bindings, IActionContext, IQueryOperationResult, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils, transformer } from '@comunica/utils-algebra';
import { cachifyMetadata } from '@comunica/utils-metadata';
import type { IMaterializationOrigin } from '@comunica/utils-query-operation';
import { getMaterializationOrigin, SUBSTITUTED_OPERATION_TYPES } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { analyzeQueryOperation, KEY_CONTEXT_ANALYSIS_MEDIATOR } from './AnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';
import { narrowVariable, termTypesOfVariable } from './TermTypes';

/**
 * The variables in scope of the solutions of an operation.
 * A variable can only be undefined in a solution if it has `canBeUndef`, and only be bound to the `termTypes` it has.
 */
export const PROPERTY_VARIABLES: IQueryOperationProperty<MetadataVariable[]> = {
  name: 'variables',
  unknown: unknownVariables,
  derive: deriveMaterializedVariables,
};

/**
 * The variables of an operation that yields a single empty solution instead of its solutions when it fails.
 * @param variables The variables of the operation when it does not fail.
 * @return The same variables, none certainly bound.
 */
export function silencedVariables(variables: MetadataVariable[]): MetadataVariable[] {
  return variables.map(variable => ({ ...variable, canBeUndef: true }));
}

/**
 * The names of the variables that are certainly bound.
 * @param variables The variables.
 * @return The names of those that cannot be undefined.
 */
export function certainVariableNames(variables: MetadataVariable[]): Set<string> {
  return new Set(variables.filter(({ canBeUndef }) => !canBeUndef).map(({ variable }) => variable.value));
}

/**
 * Indexes variables on their name.
 * @param variables The variables.
 * @return The variables by name.
 */
export function indexVariables(variables: MetadataVariable[]): Map<string, MetadataVariable> {
  return new Map(variables.map(variable => [ variable.variable.value, variable ]));
}

/**
 * Narrows the variables of a bindings stream with the analysis of its operation.
 * @param variables The variables of the bindings stream.
 * @param analyzedVariables The variables of its operation, as `PROPERTY_VARIABLES` computes them.
 * @return The variables, each possibly undefined only if both allow it, and bound to the term types both allow.
 */
export function tightenVariables(
  variables: MetadataVariable[],
  analyzedVariables: MetadataVariable[],
): MetadataVariable[] {
  const analyzedPerName = indexVariables(analyzedVariables);
  return variables.map((variable) => {
    const analyzed = analyzedPerName.get(variable.variable.value);
    if (!analyzed) {
      return variable;
    }
    const canBeUndef = variable.canBeUndef && analyzed.canBeUndef;
    return narrowVariable({ ...variable, canBeUndef }, termTypesOfVariable(analyzed));
  });
}

/**
 * Lets the metadata of a bindings result tighten its variables with the analysis of its operation,
 * if the context holds the mediator to analyze it with, caching the tightened metadata.
 * @param output The result of the operation, of which the metadata is replaced.
 * @param operation The operation.
 * @param context The action context.
 */
export function tightenOutputVariables(
  output: IQueryOperationResult,
  operation: Algebra.Operation,
  context: IActionContext,
): void {
  const mediator = context.get(KEY_CONTEXT_ANALYSIS_MEDIATOR);
  if (output.type !== 'bindings' || !mediator) {
    return;
  }
  const metadata = output.metadata;
  output.metadata = cachifyMetadata(async() => {
    const bindingsMetadata = await metadata();
    // Certainly bound variables need no tightening, as only the term types of never bound ones are used at runtime
    if (bindingsMetadata.variables.every(({ canBeUndef }) => !canBeUndef)) {
      return bindingsMetadata;
    }
    const analyzedVariables = await analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, context);
    return { ...bindingsMetadata, variables: tightenVariables(bindingsMetadata.variables, analyzedVariables) };
  });
}

/**
 * The operations within materialized operations that only had terms substituted,
 * with the operation and bindings each was materialized from.
 */
const substitutionOrigins = new WeakMap<Algebra.Operation, IMaterializationOrigin>();

/**
 * Derives the variables of an operation in which materializing bindings only substituted terms
 * as those of the operation it was materialized from minus the bound ones,
 * as its solutions are those compatible with the bindings.
 * @param operation The operation.
 * @param analyzeVariables Computes the variables of another operation.
 * @return Its variables, or undefined if they are not derivable.
 */
function deriveMaterializedVariables(
  operation: Algebra.Operation,
  analyzeVariables: (other: Algebra.Operation) => Promise<MetadataVariable[]>,
): Promise<MetadataVariable[]> | undefined {
  let origin = substitutionOrigins.get(operation);
  if (!origin) {
    origin = getMaterializationOrigin(operation);
    if (!origin || !mirrorsSubstitution(origin.operation, operation, origin.bindings)) {
      return undefined;
    }
  }
  const { operation: original, bindings } = origin;
  return analyzeVariables(original).then(variables => variables.filter(({ variable }) => !bindings.has(variable)));
}

/**
 * Checks if materializing bindings into an operation only substituted terms,
 * and records the origin of each operation within the materialized one for which that holds.
 * @param original An operation the bindings are materialized into.
 * @param materialized The operation at the same place in the materialized operation.
 * @param bindings The bindings.
 * @return Whether the materialized operation mirrors the original one.
 */
function mirrorsSubstitution(
  original: Algebra.Operation,
  materialized: Algebra.Operation,
  bindings: Bindings,
): boolean {
  // Materialization keeps a filter it does not materialize as it is, bound variables included
  if (original === materialized) {
    return false;
  }
  const originalSubOperations = algebraUtils.getSubOperations(original);
  const materializedSubOperations = algebraUtils.getSubOperations(materialized);
  if (original.type !== materialized.type || originalSubOperations.length !== materializedSubOperations.length) {
    return false;
  }
  let mirrors = SUBSTITUTED_OPERATION_TYPES.has(original.type);
  for (const [ index, subOperation ] of originalSubOperations.entries()) {
    mirrors = mirrorsSubstitution(subOperation, materializedSubOperations[index], bindings) && mirrors;
  }
  if (mirrors) {
    substitutionOrigins.set(materialized, { operation: original, bindings });
  }
  return mirrors;
}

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
