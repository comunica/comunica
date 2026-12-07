import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import { ActorQueryOperationVariablesTypedMediated, indexVariables } from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Project Query Operation Variables Actor.
 * A projected variable keeps the value its input gives it,
 * and stays in scope without ever being bound where the input does not bind it.
 */
export class ActorQueryOperationVariablesProject extends ActorQueryOperationVariablesTypedMediated<Algebra.Project> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.PROJECT ]);
  }

  protected async getVariables(operation: Algebra.Project, context: IActionContext): Promise<MetadataVariable[]> {
    const input = indexVariables(await this.getInputVariables(operation.input, context));
    return operation.variables
      .map(variable => input.get(variable.value) ?? { variable, canBeUndef: true, termTypes: []});
  }
}
