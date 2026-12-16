import type {
  IActionContext,
  IQueryOperationResult,
  IJoinEntry,
  MetadataVariable,
} from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { transformer } from '@comunica/utils-algebra';
import { cachifyMetadata } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import type { MediatorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import { analyzeQueryOperation } from './AnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';
import { narrowVariable, termTypesOfVariable } from './TermTypes';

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
 * if there is a mediator to analyze it with, caching the tightened metadata.
 * The analysis takes the metadata variables of the given input results instead of analyzing those inputs,
 * so an actor passing the results of all its inputs analyzes its own operation only.
 * Without inputs, the operation is analyzed statically, once.
 * @param mediator The mediator over the analyze query operation bus, if any.
 * @param output The result of the operation, of which the metadata is replaced.
 * @param operation The operation.
 * @param context The action context.
 * @param inputs Inputs of the operation with their results.
 */
export function tightenOutputVariables(
  mediator: MediatorAnalyzeQueryOperation | undefined,
  output: IQueryOperationResult,
  operation: Algebra.Operation,
  context: IActionContext,
  inputs: Pick<IJoinEntry, 'operation' | 'output'>[] = [],
): void {
  if (output.type !== 'bindings' || !mediator) {
    return;
  }
  const metadata = output.metadata;
  let staticAnalysis: Promise<MetadataVariable[]> | undefined;
  output.metadata = cachifyMetadata(async() => {
    const bindingsMetadata = await metadata();
    // Certainly bound variables need no tightening, as only the term types of never bound ones are used at runtime
    if (bindingsMetadata.variables.every(({ canBeUndef }) => !canBeUndef)) {
      return bindingsMetadata;
    }
    // Without inputs, the analysis is static, so it is kept over invalidations of the metadata
    let analyzedVariables: MetadataVariable[];
    if (inputs.length === 0) {
      staticAnalysis ??= analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, context);
      analyzedVariables = await staticAnalysis;
    } else {
      const inputValues = new Map(await Promise.all(inputs
        .map(async input => <const> [ input.operation, (await input.output.metadata()).variables ])));
      analyzedVariables = await analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, context, inputValues);
    }
    return { ...bindingsMetadata, variables: tightenVariables(bindingsMetadata.variables, analyzedVariables) };
  });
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
