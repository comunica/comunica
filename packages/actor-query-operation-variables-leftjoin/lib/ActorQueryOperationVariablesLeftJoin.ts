import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  indexVariables,
  unitedVariables,
} from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Left Join Query Operation Variables Actor.
 * A variable the left input binds certainly takes its value there,
 * any other one takes a value of either input, or none where the right input does not match.
 */
export class ActorQueryOperationVariablesLeftJoin
  extends ActorQueryOperationVariablesTypedMediated<Algebra.LeftJoin> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.LEFT_JOIN ]);
  }

  protected async getVariables(operation: Algebra.LeftJoin, context: IActionContext): Promise<MetadataVariable[]> {
    const [ left, right ] = await Promise.all(operation.input.map(input => this.getInputVariables(input, context)));
    const leftByName = indexVariables(left);
    return unitedVariables([ left, right ]).map((variable) => {
      const leftVariable = leftByName.get(variable.variable.value);
      return leftVariable?.canBeUndef === false ? leftVariable : variable;
    });
  }
}
