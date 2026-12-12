import type { IActionContext, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils } from '@comunica/utils-algebra';
import { analyzeQueryOperationInContext, KEY_CONTEXT_ANALYSIS_MEDIATOR } from './AnalyzeQueryOperation';
import { certainVariableNames, PROPERTY_VARIABLES } from './OperationVariables';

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
 * Variables without term types are never bound, so they are not possibly bound.
 * @param variables The variables of an operation.
 * @return The names of the variables it may bind, and of those it certainly binds.
 */
export function operationVariableNames(variables: MetadataVariable[]): IOperationVariableNames {
  return {
    possible: new Set(variables
      .filter(({ termTypes }) => !termTypes || termTypes.length > 0)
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
  const variables = analyzeQueryOperationInContext(PROPERTY_VARIABLES, operation, context);
  return variables ? operationVariableNames(await variables) : createSyntacticVariableNamesLookup()(operation);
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
  const namesPerOperation = new Map(await Promise.all(operations.map(async subOperation => <const> [
    subOperation,
    await analyzeVariableNames(subOperation, context),
  ])));
  return subOperation => namesPerOperation.get(subOperation)!;
}
