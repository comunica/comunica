import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import { ActorQueryOperationVariablesTypedMediated, joinedVariables } from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Join Query Operation Variables Actor.
 * A join merges a solution of each input, as a BGP does with a solution of each of its patterns.
 */
export class ActorQueryOperationVariablesJoin
  extends ActorQueryOperationVariablesTypedMediated<Algebra.Join | Algebra.Bgp> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.JOIN, Algebra.Types.BGP ]);
  }

  protected async getVariables(
    operation: Algebra.Join | Algebra.Bgp,
    context: IActionContext,
  ): Promise<MetadataVariable[]> {
    const inputs = 'patterns' in operation ? operation.patterns : operation.input;
    return joinedVariables(await Promise.all(inputs.map(input => this.getInputVariables(input, context))));
  }
}
