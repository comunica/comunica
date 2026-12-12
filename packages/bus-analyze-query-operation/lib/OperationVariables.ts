import type { BoundTermType, IActionContext, IQueryOperationResult, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { transformer } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { analyzeQueryOperationInContext, KEY_CONTEXT_ANALYSIS_MEDIATOR } from './AnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * The variables in scope of the solutions of an operation.
 * A variable can only be undefined in a solution if it has `canBeUndef`, and only be bound to the `termTypes` it has.
 */
export const PROPERTY_VARIABLES: IQueryOperationProperty<MetadataVariable[]> = {
  name: 'variables',
  unknown: unknownVariables,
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
 * Narrows the variables of a bindings stream with the analysis of its operation.
 * @param variables The variables of the bindings stream.
 * @param analyzedVariables The variables of its operation, as `PROPERTY_VARIABLES` computes them.
 * @return The variables, each possibly undefined only if both allow it, and bound to the term types both allow.
 */
export function tightenVariables(
  variables: MetadataVariable[],
  analyzedVariables: MetadataVariable[],
): MetadataVariable[] {
  const analyzedPerName = new Map(analyzedVariables.map(analyzed => [ analyzed.variable.value, analyzed ]));
  return variables.map((variable) => {
    const analyzed = analyzedPerName.get(variable.variable.value);
    if (!analyzed) {
      return variable;
    }
    const canBeUndef = variable.canBeUndef && analyzed.canBeUndef;
    const termTypes = intersectTermTypes(variable.termTypes, analyzed.termTypes);
    return canBeUndef === variable.canBeUndef && termTypes === variable.termTypes ?
      variable :
        { ...variable, canBeUndef, termTypes };
  });
}

/**
 * The term types both given term types allow.
 * @param termTypes Term types, undefined for any.
 * @param otherTermTypes Other term types, undefined for any.
 * @return The shared term types, the first given ones if the other ones allow all of them.
 */
function intersectTermTypes(
  termTypes: BoundTermType[] | undefined,
  otherTermTypes: BoundTermType[] | undefined,
): BoundTermType[] | undefined {
  if (!otherTermTypes || termTypes?.every(termType => otherTermTypes.includes(termType))) {
    return termTypes;
  }
  return termTypes ? termTypes.filter(termType => otherTermTypes.includes(termType)) : otherTermTypes;
}

/**
 * Lets the metadata of a bindings result tighten its variables with the analysis of its operation,
 * if the context holds the mediator to analyze it with.
 * @param output The result of the operation, of which the metadata is replaced.
 * @param operation The operation.
 * @param context The action context.
 */
export function tightenOutputVariables(
  output: IQueryOperationResult,
  operation: Algebra.Operation,
  context: IActionContext,
): void {
  if (output.type !== 'bindings' || !context.has(KEY_CONTEXT_ANALYSIS_MEDIATOR)) {
    return;
  }
  const metadata = output.metadata;
  output.metadata = async() => {
    const [ bindingsMetadata, analyzedVariables ] = await Promise.all([
      metadata(),
      analyzeQueryOperationInContext(PROPERTY_VARIABLES, operation, context)!,
    ]);
    const variables = tightenVariables(bindingsMetadata.variables, analyzedVariables);
    return variables.some((variable, index) => variable !== bindingsMetadata.variables[index]) ?
        { ...bindingsMetadata, variables } :
      bindingsMetadata;
  };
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
