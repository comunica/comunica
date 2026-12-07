import type { IActionContext, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import type {
  IActorQueryOperationVariablesArgs,
  MediatorQueryOperationVariables,
} from './ActorQueryOperationVariables';
import { ActorQueryOperationVariablesTyped } from './ActorQueryOperationVariablesTyped';
import { mediateOperationVariables } from './OperationVariables';

/**
 * A base implementation for query operation variables actors for specific operation types,
 * deriving the variables of an operation from those of its inputs.
 */
export abstract class ActorQueryOperationVariablesTypedMediated<O extends Algebra.Operation>
  extends ActorQueryOperationVariablesTyped<O> {
  public readonly mediatorQueryOperationVariables: MediatorQueryOperationVariables;

  protected constructor(args: IActorQueryOperationVariablesTypedMediatedArgs, operationNames: string[]) {
    super(args, operationNames);
    this.mediatorQueryOperationVariables = args.mediatorQueryOperationVariables;
  }

  /**
   * The variables of an input operation, as the actors on the bus compute them.
   * @param input The input operation.
   * @param context The action context.
   * @return Its variables.
   */
  protected getInputVariables(input: Algebra.Operation, context: IActionContext): Promise<MetadataVariable[]> {
    return mediateOperationVariables(this.mediatorQueryOperationVariables, input, context);
  }
}

export interface IActorQueryOperationVariablesTypedMediatedArgs extends IActorQueryOperationVariablesArgs {
  /**
   * The mediator computing the variables of input operations.
   */
  mediatorQueryOperationVariables: MediatorQueryOperationVariables;
}
