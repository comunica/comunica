import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import { ActorQueryOperationVariablesTypedMediated } from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Passthrough Query Operation Variables Actor,
 * for operations that only drop or reorder the solutions of their input.
 */
export class ActorQueryOperationVariablesPassthrough
  extends ActorQueryOperationVariablesTypedMediated<Algebra.Single> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [
      Algebra.Types.DISTINCT,
      Algebra.Types.FROM,
      Algebra.Types.ORDER_BY,
      Algebra.Types.REDUCED,
      Algebra.Types.SLICE,
    ]);
  }

  protected getVariables(operation: Algebra.Single, context: IActionContext): Promise<MetadataVariable[]> {
    return this.getInputVariables(operation.input, context);
  }
}
