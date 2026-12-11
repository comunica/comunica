import type { IActorAnalyzeQueryOperationTypedArgs } from '@comunica/bus-analyze-query-operation';
import { analyzeQueryOperation, ActorAnalyzeQueryOperationTyped, PROPERTY_VARIABLES } from '@comunica/bus-analyze-query-operation';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { isDelegatedToSilentSource } from '@comunica/utils-query-operation';
import { variablesOfFilter } from './FilterVariables';
import { silencedVariables } from './VariableCombinations';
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

  protected async analyze(operation: Algebra.Operation, context: IActionContext): Promise<MetadataVariable[]> {
    const mediator = this.mediatorAnalyzeQueryOperation;
    const resolver = VARIABLES_RULES.get(operation.type)!;
    const variables = await resolver(operation, {
      context,
      variablesOf: input => analyzeQueryOperation(mediator, PROPERTY_VARIABLES, input, context),
    });
    // The target of a SERVICE SILENT clause yields a single empty solution instead of failing.
    return isDelegatedToSilentSource(operation) ? silencedVariables(variables) : variables;
  }
}
