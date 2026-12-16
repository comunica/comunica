import type {
  IActionAnalyzeQueryOperation,
  IActorAnalyzeQueryOperationTypedArgs,
} from '@comunica/bus-analyze-query-operation';
import {
  ActorAnalyzeQueryOperationTyped,
  PROPERTY_VARIABLES,
  silencedVariables,
} from '@comunica/bus-analyze-query-operation';
import type { MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { isDelegatedToSilentSource, isDelegatedToUnconstrainedSource } from '@comunica/utils-query-operation';
import { variablesOfFilter } from './FilterVariables';
import type { VariablesRule } from './VariablesRules';
import {
  variablesOfExtend,
  variablesOfGraph,
  variablesOfGroup,
  variablesOfInput,
  variablesOfJoin,
  variablesOfLeftJoin,
  variablesOfMinus,
  variablesOfPath,
  variablesOfPattern,
  variablesOfProject,
  variablesOfService,
  variablesOfUnion,
  variablesOfValues,
} from './VariablesRules';

/**
 * The rule computing the variables of each SPARQL operation type.
 */
const VARIABLES_RULES = new Map<string, VariablesRule>([
  [ Algebra.Types.BGP, variablesOfJoin ],
  [ Algebra.Types.DISTINCT, variablesOfInput ],
  [ Algebra.Types.EXTEND, variablesOfExtend ],
  [ Algebra.Types.FILTER, variablesOfFilter ],
  [ Algebra.Types.FROM, variablesOfInput ],
  [ Algebra.Types.GRAPH, variablesOfGraph ],
  [ Algebra.Types.GROUP, variablesOfGroup ],
  [ Algebra.Types.JOIN, variablesOfJoin ],
  [ Algebra.Types.LEFT_JOIN, variablesOfLeftJoin ],
  [ Algebra.Types.MINUS, variablesOfMinus ],
  [ Algebra.Types.ORDER_BY, variablesOfInput ],
  [ Algebra.Types.PATH, variablesOfPath ],
  [ Algebra.Types.PATTERN, variablesOfPattern ],
  [ Algebra.Types.PROJECT, variablesOfProject ],
  [ Algebra.Types.REDUCED, variablesOfInput ],
  [ Algebra.Types.SERVICE, variablesOfService ],
  [ Algebra.Types.SLICE, variablesOfInput ],
  [ Algebra.Types.UNION, variablesOfUnion ],
  [ Algebra.Types.VALUES, variablesOfValues ],
]);

/**
 * A comunica Variables Analyze Query Operation Actor.
 * It computes which variables the solutions of SPARQL operations bind, whether certainly, and to which term types,
 * deriving those of an operation from those of its inputs.
 */
export class ActorAnalyzeQueryOperationVariables extends ActorAnalyzeQueryOperationTyped<MetadataVariable[]> {
  public constructor(args: IActorAnalyzeQueryOperationTypedArgs) {
    super(args, PROPERTY_VARIABLES, [ ...VARIABLES_RULES.keys() ]);
  }

  protected async analyze(
    operation: Algebra.Operation,
    action: IActionAnalyzeQueryOperation,
  ): Promise<MetadataVariable[]> {
    if (isDelegatedToUnconstrainedSource(operation)) {
      return PROPERTY_VARIABLES.unknown(operation);
    }
    const resolver = VARIABLES_RULES.get(operation.type)!;
    const variables = await resolver(operation, {
      context: action.context,
      variablesOf: input => this.analyzeInput(input, action),
    });
    // The target of a SERVICE SILENT clause yields a single empty solution instead of failing.
    return isDelegatedToSilentSource(operation) ? silencedVariables(variables) : variables;
  }
}
