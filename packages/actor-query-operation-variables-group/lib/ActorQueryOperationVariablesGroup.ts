import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  ExpressionAnalysis,
  indexVariables,
  projectVariables,
  withTermTypes,
} from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { canAggregateBeUndef } from '@comunica/utils-query-operation';

/**
 * A comunica Group Query Operation Variables Actor.
 * Only the group keys, which keep the value of the input, and the aggregate targets stay in scope.
 */
export class ActorQueryOperationVariablesGroup extends ActorQueryOperationVariablesTypedMediated<Algebra.Group> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.GROUP ]);
  }

  protected async getVariables(operation: Algebra.Group, context: IActionContext): Promise<MetadataVariable[]> {
    const inputVariables = await this.getInputVariables(operation.input, context);
    const expressionAnalysis = new ExpressionAnalysis(inputVariables, context);
    const aggregates = operation.aggregates.map(aggregate => withTermTypes(
      { variable: aggregate.variable, canBeUndef: canAggregateBeUndef(aggregate) },
      expressionAnalysis.termTypesOf(aggregate),
    ));
    // An aggregate writing a key overrides it.
    return [ ...indexVariables([ ...projectVariables(inputVariables, operation.variables), ...aggregates ]).values() ];
  }
}
