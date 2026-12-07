import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  ExpressionAnalysis,
  indexVariables,
  narrowVariable,
} from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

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
    const input = indexVariables(inputVariables);
    const expressions = new ExpressionAnalysis(inputVariables, context);
    const keys = operation.variables
      .map(variable => input.get(variable.value) ?? { variable, canBeUndef: true, termTypes: []});
    // COUNT is the one aggregate that cannot fail; any other one can leave its target unbound.
    const aggregates = operation.aggregates.map(aggregate => narrowVariable({
      variable: aggregate.variable,
      canBeUndef: aggregate.subType !== Algebra.ExpressionTypes.AGGREGATE || aggregate.aggregator !== 'count',
    }, expressions.termTypesOf(aggregate)));
    // An aggregate writing a key overrides it.
    return [ ...indexVariables([ ...keys, ...aggregates ]).values() ];
  }
}
