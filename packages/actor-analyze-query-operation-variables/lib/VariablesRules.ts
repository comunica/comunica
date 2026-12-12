import {
  ANY_TERM_TYPES,
  narrowVariable,
  PROPERTY_VARIABLES,
  silencedVariables,
  withTermTypes,
} from '@comunica/bus-analyze-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { algebraUtils } from '@comunica/utils-algebra';
import { getServiceExecutorLookup } from '@comunica/utils-query-operation';
import { forEachTermsNested } from 'rdf-terms';
import { expressionCertainlyEvaluates, expressionScope, termTypesOfExpression } from './ExpressionAnalysis';
import { termTypesOfPatternPosition } from './PositionTermTypes';
import { joinedVariables, overrideVariable, projectVariables, unitedVariables } from './VariableCombinations';

/**
 * What a rule can use to compute the variables of an operation.
 */
export interface IVariablesRuleArgs {
  /**
   * The action context.
   */
  context: IActionContext;
  /**
   * Computes the variables of an input of the operation.
   * @param input The input.
   * @return Its variables.
   */
  variablesOf: (input: Algebra.Operation) => Promise<MetadataVariable[]>;
}

/**
 * Computes the variables of operations of one type.
 */
export type VariablesRule = (operation: any, args: IVariablesRuleArgs) => Promise<MetadataVariable[]>;

/**
 * The variables of an operation that passes on the solutions of its input, such as DISTINCT or SLICE.
 * @param operation The operation.
 * @param args The arguments of the rule.
 * @return The variables of its input.
 */
export function variablesOfInput(operation: Algebra.Single, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  return args.variablesOf(operation.input);
}

/**
 * The variables of a triple pattern, each certainly bound to the term types all its positions admit.
 * A term nested in a triple term is held to the position it has within that triple term.
 * @param operation The pattern.
 * @param args The arguments of the rule.
 * @return Its variables.
 */
export async function variablesOfPattern(operation: Algebra.Pattern, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const variables = new Map<string, MetadataVariable>();
  forEachTermsNested(operation, (term, positions) => {
    if (term.termType === 'Variable') {
      const variable = variables.get(term.value) ?? { variable: term, canBeUndef: false };
      variables.set(term.value, narrowVariable(variable, termTypesOfPatternPosition(positions.at(-1)!, args.context)));
    }
  });
  return [ ...variables.values() ];
}

/**
 * The variables of a property path, each certainly bound, the graph to the term types of graph names.
 * @param operation The path.
 * @param args The arguments of the rule.
 * @return Its variables.
 */
export async function variablesOfPath(operation: Algebra.Path, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const graphTermTypes = termTypesOfPatternPosition('graph', args.context);
  return algebraUtils.inScopeVariables(operation).map((variable) => {
    const certainlyBound = { variable, canBeUndef: false };
    return variable.equals(operation.graph) ? narrowVariable(certainlyBound, graphTermTypes) : certainlyBound;
  });
}

/**
 * The variables of a GRAPH clause: those of its input, joined with a variable graph name,
 * which the clause certainly binds to a graph name.
 * @param operation The GRAPH clause.
 * @param args The arguments of the rule.
 * @return Its variables.
 */
export async function variablesOfGraph(operation: Algebra.Graph, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const variables = await args.variablesOf(operation.input);
  if (operation.name.termType !== 'Variable') {
    return variables;
  }
  const graphName = withTermTypes(
    { variable: operation.name, canBeUndef: false },
    termTypesOfPatternPosition('graph', args.context),
  );
  return joinedVariables([ variables, [ graphName ]]);
}

/**
 * The variables of a VALUES clause, each bound to the term types of its values, certainly if every row binds it.
 * @param operation The VALUES clause.
 * @return Its variables.
 */
export async function variablesOfValues(operation: Algebra.Values): Promise<MetadataVariable[]> {
  return operation.variables.map((variable) => {
    let boundRows = 0;
    const termTypes = new Set<string>();
    for (const binding of operation.bindings) {
      // Unlike `in`, this ignores keys a row inherits from Object.prototype, such as `constructor`.
      if (Object.hasOwn(binding, variable.value)) {
        boundRows++;
        termTypes.add(binding[variable.value].termType);
      }
    }
    return withTermTypes(
      { variable, canBeUndef: boundRows < operation.bindings.length },
      ANY_TERM_TYPES.filter(termType => termTypes.has(termType)),
    );
  });
}

/**
 * The variables of a join or BGP, which merges a solution of each input.
 * @param operation The join or BGP.
 * @param args The arguments of the rule.
 * @return The joined variables of its inputs.
 */
export async function variablesOfJoin(operation: Algebra.Join | Algebra.Bgp, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const inputs = 'patterns' in operation ? operation.patterns : operation.input;
  return joinedVariables(await Promise.all(inputs.map(args.variablesOf)));
}

/**
 * The variables of a union, which takes each solution from one of its inputs.
 * @param operation The union.
 * @param args The arguments of the rule.
 * @return The united variables of its inputs.
 */
export async function variablesOfUnion(operation: Algebra.Union, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  return unitedVariables(await Promise.all(operation.input.map(args.variablesOf)));
}

/**
 * The variables of a MINUS, which only removes solutions of its left input.
 * @param operation The MINUS.
 * @param args The arguments of the rule.
 * @return The variables of its left input.
 */
export function variablesOfMinus(operation: Algebra.Minus, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  return args.variablesOf(operation.input[0]);
}

/**
 * The variables of an OPTIONAL: those of the join of its left input with its right one,
 * which may be missing from a solution, so it binds none of its variables certainly.
 * @param operation The left join.
 * @param args The arguments of the rule.
 * @return Its variables.
 */
export async function variablesOfLeftJoin(operation: Algebra.LeftJoin, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const [ left, right ] = await Promise.all(operation.input.map(args.variablesOf));
  return joinedVariables([ left, silencedVariables(right) ]);
}

/**
 * The variables of a projection, of which those its input does not bind are never bound.
 * @param operation The projection.
 * @param args The arguments of the rule.
 * @return The projected variables.
 */
export async function variablesOfProject(operation: Algebra.Project, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  return projectVariables(await args.variablesOf(operation.input), operation.variables);
}

/**
 * The variables of a grouping: its keys as its input binds them, and the targets of its aggregates.
 * @param operation The grouping.
 * @param args The arguments of the rule.
 * @return Its variables, an aggregate overriding the key it writes.
 */
export async function variablesOfGroup(operation: Algebra.Group, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const inputVariables = await args.variablesOf(operation.input);
  const scope = expressionScope(inputVariables, args.context);
  // COUNT drops the unbound and erroring values it counts, so it always yields an integer; others can fail.
  const aggregates = operation.aggregates.map(aggregate => withTermTypes(
    { variable: aggregate.variable, canBeUndef: aggregate.aggregator !== 'count' },
    termTypesOfExpression(aggregate, scope),
  ));
  return aggregates.reduce(overrideVariable, projectVariables(inputVariables, operation.variables));
}

/**
 * The variables of a BIND, whose target is certainly bound where its expression certainly evaluates.
 * @param operation The extension.
 * @param args The arguments of the rule.
 * @return The variables of its input and its target.
 */
export async function variablesOfExtend(operation: Algebra.Extend, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  const inputVariables = await args.variablesOf(operation.input);
  const scope = expressionScope(inputVariables, args.context);
  // Binding a variable the input binds already is an error, so the target is never one of the input.
  return overrideVariable(inputVariables, withTermTypes(
    { variable: operation.variable, canBeUndef: !expressionCertainlyEvaluates(operation.expression, scope) },
    termTypesOfExpression(operation.expression, scope),
  ));
}

/**
 * The variables of a SERVICE clause: those of its input, and a variable target bound to IRIs.
 * A SILENT service that fails yields a single empty solution, so then no variable is certainly bound.
 * @param operation The service.
 * @param args The arguments of the rule.
 * @return Its variables.
 */
export async function variablesOfService(operation: Algebra.Service, args: IVariablesRuleArgs):
Promise<MetadataVariable[]> {
  if (mayUseServiceExecutor(operation, args.context)) {
    return PROPERTY_VARIABLES.unknown(operation);
  }
  let variables = await args.variablesOf(operation.input);
  if (operation.name.termType === 'Variable') {
    const serviceNameVariable = variables.find(variable => variable.variable.equals(operation.name)) ??
      { variable: operation.name, canBeUndef: true };
    variables = overrideVariable(variables, narrowVariable(serviceNameVariable, [ 'NamedNode' ]));
  }
  return operation.silent ? silencedVariables(variables) : variables;
}

/**
 * Whether a SERVICE clause can be evaluated through a custom SERVICE executor, which can yield any bindings.
 * Its target may be bound to the IRI of an executor at runtime, or a creator may make an executor for any IRI.
 * @param operation The service.
 * @param context The action context, in which executors are registered.
 * @return Whether an executor may evaluate it.
 */
function mayUseServiceExecutor(operation: Algebra.Service, context: IActionContext): boolean {
  // A creator is not called here, as it may create its executor
  const lookupServiceExecutor = getServiceExecutorLookup(context);
  return lookupServiceExecutor !== undefined && (context.has(KeysInitQuery.serviceExecutorCreator) ||
    operation.name.termType === 'Variable' || lookupServiceExecutor(operation.name.value) !== undefined);
}
