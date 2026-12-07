import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import { ActorQueryOperationVariablesTypedMediated } from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Minus Query Operation Variables Actor.
 * A minus keeps solutions of its left input, so the right input binds nothing.
 */
export class ActorQueryOperationVariablesMinus extends ActorQueryOperationVariablesTypedMediated<Algebra.Minus> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.MINUS ]);
  }

  protected getVariables(operation: Algebra.Minus, context: IActionContext): Promise<MetadataVariable[]> {
    return this.getInputVariables(operation.input[0], context);
  }
}
