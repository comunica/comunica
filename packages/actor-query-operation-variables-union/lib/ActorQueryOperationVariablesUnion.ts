import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import { ActorQueryOperationVariablesTypedMediated, unitedVariables } from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Union Query Operation Variables Actor.
 * A union takes each solution from one of its inputs.
 */
export class ActorQueryOperationVariablesUnion extends ActorQueryOperationVariablesTypedMediated<Algebra.Union> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.UNION ]);
  }

  protected async getVariables(operation: Algebra.Union, context: IActionContext): Promise<MetadataVariable[]> {
    return unitedVariables(await Promise.all(operation.input.map(input => this.getInputVariables(input, context))));
  }
}
