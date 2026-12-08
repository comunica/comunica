import type { IActorTest, IBusArgs } from '@comunica/core';
import { BusIndexed } from '@comunica/core';
import type { ActorAnalyzeQueryOperation, IActionAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';

/**
 * Bus for computing properties of query operations, indexing actors on the property they compute.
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
      actorIdentifierFields: [ 'property', 'name' ],
      actionIdentifierFields: [ 'property', 'name' ],
    });
  }
}
