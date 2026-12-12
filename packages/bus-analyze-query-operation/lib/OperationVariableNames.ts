import type { IActionContext, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils } from '@comunica/utils-algebra';
import { analyzeQueryOperation, KEY_CONTEXT_ANALYSIS_MEDIATOR } from './AnalyzeQueryOperation';
import { certainVariableNames, PROPERTY_VARIABLES } from './OperationVariables';
import { termTypesOfVariable } from './TermTypes';

/**
 * The names of the variables an operation may bind, and of those it binds in every solution.
 */
export interface IOperationVariableNames {
  possible: Set<string>;
  certain: Set<string>;
}

/**
 * Gives the variable names of an operation.
 */
export type OperationVariableNamesLookup = (operation: Algebra.Operation) => IOperationVariableNames;

/**
 * The names of the given variables, split by whether they may be undefined.
 * Variables with an empty list of term types are never bound, so they are not possibly bound.
 * @param variables The variables of an operation.
 * @return The names of the variables it may bind, and of those it certainly binds.
 */
export function operationVariableNames(variables: MetadataVariable[]): IOperationVariableNames {
  return {
    possible: new Set(variables
      .filter(variable => termTypesOfVariable(variable).length > 0)
      .map(({ variable }) => variable.value)),
    certain: certainVariableNames(variables),
  };
}

/**
 * Looks up variable names from the syntax of each operation: its in-scope variables, and the bound variable names.
 * Each operation is looked up once, so repeated lookups are cheap.
 * @return The lookup.
 */
export function createSyntacticVariableNamesLookup(): OperationVariableNamesLookup {
  const namesPerOperation = new Map<Algebra.Operation, IOperationVariableNames>();
  return (operation) => {
    let names = namesPerOperation.get(operation);
    if (!names) {
      names = {
        possible: new Set(algebraUtils.inScopeVariables(operation).map(variable => variable.value)),
        certain: algebraUtils.getBoundVariableNames(operation),
      };
      namesPerOperation.set(operation, names);
    }
    return names;
  };
}

/**
 * Analyzes the variable names of an operation, or takes them from its syntax if the context has no analysis mediator.
 * @param operation The operation.
 * @param context The action context.
 * @return Its variable names.
 */
export async function analyzeVariableNames(
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<IOperationVariableNames> {
  return (await analyzeVariableNamesOf([ operation ], context))(operation);
}

/**
 * Analyzes the variable names of the given operations, for synchronous lookups.
 * Without an analysis mediator in the context, the lookup falls back to the syntax of each operation.
 * @param operations The operations.
 * @param context The action context.
 * @return The lookup, for the given operations.
 */
export async function analyzeVariableNamesOf(
  operations: Algebra.Operation[],
  context: IActionContext,
): Promise<OperationVariableNamesLookup> {
  const mediator = context.get(KEY_CONTEXT_ANALYSIS_MEDIATOR);
  if (!mediator) {
    return createSyntacticVariableNamesLookup();
  }
  const namesPerOperation = new Map(await Promise.all(operations.map(async operation => <const> [
    operation,
    operationVariableNames(await analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, context)),
  ])));
  return operation => namesPerOperation.get(operation)!;
}

/**
 * Analyzes the variable names of every operation within the given one, itself included, for synchronous lookups.
 * Without an analysis mediator in the context, the lookup falls back to the syntax of each operation.
 * @param operation The operation.
 * @param context The action context.
 * @return The lookup, for the given operation and the operations within it.
 */
export async function analyzeVariableNamesWithin(
  operation: Algebra.Operation,
  context: IActionContext,
): Promise<OperationVariableNamesLookup> {
  if (!context.has(KEY_CONTEXT_ANALYSIS_MEDIATOR)) {
    return createSyntacticVariableNamesLookup();
  }
  // The loop also visits the operations it appends
  const operations = [ operation ];
  for (const subOperation of operations) {
    operations.push(...algebraUtils.getSubOperations(subOperation));
  }
  return analyzeVariableNamesOf(operations, context);
}

/**
 * Determines, for each join entry, if it sees the same values for the given variables as the join:
 * each variable is either bound by the entry in every solution, or not bound by any other entry.
 * A filter on the variables can then be applied to that entry instead of the join.
 * @param entries The variable names of the join entries.
 * @param variableNames The names of the variables.
 * @return For each entry, if it sees the values of the join.
 */
export function seeJoinValues(entries: IOperationVariableNames[], variableNames: string[]): boolean[] {
  const entryCountPerVariableName = countEntriesPerVariableName(entries);
  return entries.map(({ possible, certain }) => variableNames.every(name => certain.has(name) ||
    (entryCountPerVariableName.get(name) ?? 0) === (possible.has(name) ? 1 : 0)));
}

/**
 * Counts, for each variable name, the entries that may bind it.
 * @param entries The variable names of the entries.
 * @return The number of entries that possibly bind each variable name.
 */
export function countEntriesPerVariableName(entries: IOperationVariableNames[]): Map<string, number> {
  const entryCountPerVariableName = new Map<string, number>();
  for (const { possible } of entries) {
    for (const name of possible) {
      entryCountPerVariableName.set(name, (entryCountPerVariableName.get(name) ?? 0) + 1);
    }
  }
  return entryCountPerVariableName;
}
