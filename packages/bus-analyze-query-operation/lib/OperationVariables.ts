import { ActionContextKey } from '@comunica/core';
import type { BoundTermType, IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra, algebraUtils, transformer } from '@comunica/utils-algebra';
import { isDelegatedToSilentSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { uniqTerms } from 'rdf-terms';
import { KEY_CONTEXT_ANALYSIS_CACHE } from './AnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';
import { admitsAnyTermType, intersectTermTypes, termTypesOfVariable, uniteTermTypes } from './TermTypes';

/**
 * The variables in scope of the solutions of an operation.
 * A variable can only be undefined in a solution if it has `canBeUndef`, and only be bound to the `termTypes` it has.
 */
export const PROPERTY_VARIABLES: IQueryOperationProperty<MetadataVariable[]> = {
  name: 'variables',
  combine: meetVariables,
  unknown: unknownVariables,
  inContext: variablesInContext,
};

/**
 * The variables of the solution the pattern of an EXISTS is evaluated for, which SPARQL 1.2 joins into its groups.
 */
export const KEY_CONTEXT_EXISTENCE_SCOPE = new ActionContextKey<MetadataVariable[]>(
  '@comunica/bus-analyze-query-operation:existenceScope',
);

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
 * Collects the variables of the given inputs, combining the entries of each variable name.
 * @param inputs The variables of each input, each having a variable at most once.
 * @param combine Combines the entries of one variable, of the inputs having it in scope,
 * and whether every input has it in scope.
 * @return The combined variables, in order of first occurrence.
 */
function combineVariables(
  inputs: MetadataVariable[][],
  combine: (entries: MetadataVariable[], inEveryInput: boolean) =>
  { canBeUndef: boolean; termTypes: readonly BoundTermType[] },
): MetadataVariable[] {
  const entriesByName = new Map<string, MetadataVariable[]>();
  for (const input of inputs) {
    for (const entry of input) {
      const entries = entriesByName.get(entry.variable.value);
      if (entries) {
        entries.push(entry);
      } else {
        entriesByName.set(entry.variable.value, [ entry ]);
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
  return combineVariables(inputs, (entries, inEveryInput) => ({
    canBeUndef: !inEveryInput || entries.some(entry => entry.canBeUndef),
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

/**
 * Enters the pattern of an EXISTS, with a cache of its own, as its variables depend on the solution of the EXISTS.
 * @param context The action context.
 * @param scopeVariables The variables of that solution, such as the joined variables of the inputs of the EXISTS.
 * @return The context to analyze the pattern in.
 */
export function withExistenceScope(context: IActionContext, scopeVariables: MetadataVariable[]): IActionContext {
  return context.set(KEY_CONTEXT_EXISTENCE_SCOPE, scopeVariables).set(KEY_CONTEXT_ANALYSIS_CACHE, new Map());
}

/**
 * The variables of an operation where it is evaluated: for the target of a SERVICE SILENT clause, none certainly
 * bound, and within the pattern of an EXISTS, joined with the solution it is evaluated for unless it aggregates.
 * @param variables The variables of the operation on its own.
 * @param operation The operation.
 * @param context The action context, of which the existence scope is used if it has one.
 * @return Its variables there.
 */
export function variablesInContext(
  variables: MetadataVariable[],
  operation: Algebra.Operation,
  context: IActionContext,
): MetadataVariable[] {
  const evaluated = isDelegatedToSilentSource(operation) ? silencedVariables(variables) : variables;
  const scope = context.get(KEY_CONTEXT_EXISTENCE_SCOPE);
  return scope && !aggregatesOver(operation) ? joinedVariables([ evaluated, scope ]) : evaluated;
}

/**
 * Whether an operation aggregates solutions, as a grouping does, into whose groups an EXISTS joins no solution.
 * @param operation The operation.
 * @return Whether it is a grouping, or filters, extends or orders one.
 */
function aggregatesOver(operation: Algebra.Operation): boolean {
  if (operation.type === Algebra.Types.GROUP) {
    return true;
  }
  const passesOnGroups = [ Algebra.Types.FILTER, Algebra.Types.EXTEND, Algebra.Types.ORDER_BY ]
    .includes(<Algebra.Types> operation.type);
  return passesOnGroups && aggregatesOver((<Algebra.Single> operation).input);
}
