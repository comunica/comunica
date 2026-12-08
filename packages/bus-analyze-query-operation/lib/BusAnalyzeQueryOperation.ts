import type { IActorTest, IBusArgs } from '@comunica/core';
import { BusIndexed } from '@comunica/core';
import type { ActorAnalyzeQueryOperation, IActionAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';

/**
 * Bus for computing properties of query operations, indexing actors on the name of the property they compute,
 * their `propertyName`. Actors without one, such as those computing several properties, receive every action.
 */
export class BusAnalyzeQueryOperation extends BusIndexed<
  ActorAnalyzeQueryOperation,
  IActionAnalyzeQueryOperation,
  IActorTest,
  IActionAnalyzeQueryOperation
> {
  public constructor(args: IBusArgs) {
    super({
      ...args,
      actorIdentifierFields: [ 'propertyName' ],
      actionIdentifierFields: [ 'property', 'name' ],
    });
  }
}
