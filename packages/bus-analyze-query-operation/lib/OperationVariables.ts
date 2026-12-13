import type { IActionContext, IQueryOperationResult, MetadataVariable } from '@comunica/types';
import { Algebra, algebraUtils, transformer } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import {
  analyzeQueryOperation,
  cacheQueryOperationProperty,
  KEY_CONTEXT_ANALYSIS_MEDIATOR,
} from './AnalyzeQueryOperation';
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
  const mediator = context.get(KEY_CONTEXT_ANALYSIS_MEDIATOR);
  if (output.type !== 'bindings' || !mediator) {
    return;
  }
  const metadata = output.metadata;
  output.metadata = async() => {
    const bindingsMetadata = await metadata();
    // Only variables that may be undefined can be tightened, which saves analyzing most operations
    if (bindingsMetadata.variables.every(({ canBeUndef }) => !canBeUndef)) {
      return bindingsMetadata;
    }
    const analyzedVariables = await analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, context);
    return { ...bindingsMetadata, variables: tightenVariables(bindingsMetadata.variables, analyzedVariables) };
  };
}

/**
 * The operation types into which materializing bindings only substitutes the bound terms.
 * An operation of only these types has the variables of the operation it is materialized from, minus the bound ones,
 * as its solutions are those compatible with the bindings.
 */
const SUBSTITUTING_OPERATION_TYPES = new Set<string>([
  Algebra.Types.BGP,
  Algebra.Types.DISTINCT,
  Algebra.Types.JOIN,
  Algebra.Types.LEFT_JOIN,
  Algebra.Types.MINUS,
  Algebra.Types.NOP,
  Algebra.Types.ORDER_BY,
  Algebra.Types.PATH,
  Algebra.Types.PATTERN,
  Algebra.Types.REDUCED,
  Algebra.Types.SLICE,
  Algebra.Types.UNION,
]);

/**
 * Whether each operation within the given one, itself included, is of a substituting type.
 */
const substitutingOperations = new WeakMap<Algebra.Operation, boolean>();

/**
 * Lets the cache in the context derive the variables of an operation with bindings materialized into it
 * from those of the operation it is materialized from, for each operation within it that only had terms substituted,
 * so that bind joins do not analyze every bound operation again.
 * The operations within it are only compared once its variables are needed, as most bound operations never are.
 * @param original The operation the bindings are materialized into.
 * @param bound The materialized operation.
 * @param boundVariableNames The names of the bound variables.
 * @param context The action context.
 */
export function cacheBoundOperationVariables(
  original: Algebra.Operation,
  bound: Algebra.Operation,
  boundVariableNames: ReadonlySet<string>,
  context: IActionContext,
): void {
  const mediator = context.get(KEY_CONTEXT_ANALYSIS_MEDIATOR);
  // Materialization keeps operations without bound variables as they are, which are analyzed as usual
  if (mediator && original !== bound) {
    const deriveVariables = (operation: Algebra.Operation) => async(): Promise<MetadataVariable[]> =>
      (await analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, context))
        .filter(({ variable }) => !boundVariableNames.has(variable.value));
    cacheQueryOperationProperty(PROPERTY_VARIABLES, bound, () => cacheSubstitutedVariables(
      original,
      bound,
      deriveVariables,
      context,
    ) ?
      deriveVariables(original)() :
      undefined, context);
  }
}

/**
 * Caches the derived variables of each operation within the bound one that mirrors the original one,
 * where both have the same shape of substituting types only.
 * @param original An operation the bindings are materialized into.
 * @param bound The operation at the same place in the materialized operation.
 * @param deriveVariables Gives the function deriving the variables of a bound operation from its original one.
 * @param context The action context.
 * @return Whether the bound operation mirrors the original one.
 */
function cacheSubstitutedVariables(
  original: Algebra.Operation,
  bound: Algebra.Operation,
  deriveVariables: (original: Algebra.Operation) => () => Promise<MetadataVariable[]>,
  context: IActionContext,
): boolean {
  // Materialization keeps operations without bound variables as they are, which are cached already
  if (original === bound) {
    return isSubstitutingWithin(original);
  }
  const originalSubOperations = algebraUtils.getSubOperations(original);
  const boundSubOperations = algebraUtils.getSubOperations(bound);
  if (original.type !== bound.type || originalSubOperations.length !== boundSubOperations.length) {
    return false;
  }
  let mirrors = SUBSTITUTING_OPERATION_TYPES.has(original.type);
  for (const [ index, subOperation ] of originalSubOperations.entries()) {
    mirrors = cacheSubstitutedVariables(subOperation, boundSubOperations[index], deriveVariables, context) && mirrors;
  }
  if (mirrors) {
    cacheQueryOperationProperty(PROPERTY_VARIABLES, bound, deriveVariables(original), context);
  }
  return mirrors;
}

/**
 * Whether an operation and each operation within it are of substituting types.
 * @param operation The operation.
 * @return Whether materializing bindings into it only substitutes terms.
 */
function isSubstitutingWithin(operation: Algebra.Operation): boolean {
  let substituting = substitutingOperations.get(operation);
  if (substituting === undefined) {
    substituting = SUBSTITUTING_OPERATION_TYPES.has(operation.type) &&
      algebraUtils.getSubOperations(operation).every(isSubstitutingWithin);
    substitutingOperations.set(operation, substituting);
  }
  return substituting;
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
