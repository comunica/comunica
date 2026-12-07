import type { IActorTest, IBusArgs } from '@comunica/core';
import { BusIndexed } from '@comunica/core';
import type {
  ActorQueryOperationVariables,
  IActionQueryOperationVariables,
  IActorQueryOperationVariablesOutput,
} from './ActorQueryOperationVariables';

/**
 * Bus for computing the variables of query operations, indexing actors on the operation types they handle.
 */
export class BusQueryOperationVariables extends BusIndexed<
  ActorQueryOperationVariables,
  IActionQueryOperationVariables,
  IActorTest,
  IActorQueryOperationVariablesOutput
> {
  public constructor(args: IBusArgs) {
    super({
      ...args,
      actorIdentifierFields: [ 'operationNames' ],
      actionIdentifierFields: [ 'operation', 'type' ],
    });
  }
}
