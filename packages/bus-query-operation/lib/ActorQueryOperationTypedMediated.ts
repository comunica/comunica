import type { Algebra } from '@comunica/utils-algebra';
import type { MediatorQueryOperation } from './ActorQueryOperation';
import type { IActorQueryOperationTypedArgs } from './ActorQueryOperationTyped';
import { ActorQueryOperationTyped } from './ActorQueryOperationTyped';

/**
 * A base implementation for query operation actors for a specific operation type that have a query operation mediator.
 */
export abstract class ActorQueryOperationTypedMediated<
  O extends Algebra.Operation,
TS = undefined,
> extends ActorQueryOperationTyped<O, TS>
  implements IActorQueryOperationTypedMediatedArgs<TS> {
  public readonly mediatorQueryOperation: MediatorQueryOperation;

  public constructor(args: IActorQueryOperationTypedMediatedArgs<TS>, operationName: string) {
    super(args, operationName);
    this.mediatorQueryOperation = args.mediatorQueryOperation;
  }
}

export interface IActorQueryOperationTypedMediatedArgs<TS = undefined> extends IActorQueryOperationTypedArgs<TS> {
  mediatorQueryOperation: MediatorQueryOperation;
}
