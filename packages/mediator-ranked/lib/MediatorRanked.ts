import type { Actor, IAction, IActorTest, IMediatorArgs, TestResult } from '@comunica/core';
import { failTest, Mediator, passTestWithSideData } from '@comunica/core';

/**
 * A bus that ranks its actors for each action, which a ranked mediator needs.
 */
export interface IBusRanked<A, I> {
  /**
   * The actor ranked highest for an action.
   * @param action The action.
   * @return The actor, undefined if none is ranked for the action.
   */
  getHighestRanked: (action: I) => A | undefined;
}

/**
 * A mediator that runs the actor its bus ranks highest for an action, without testing any actor.
 * Where no actor is ranked for an action, it returns the action itself, so actors output the type of their action.
 */
export class MediatorRanked<
  A extends Actor<H, T, H, TS>,
  H extends IAction,
  T extends IActorTest,
  TS = undefined,
> extends Mediator<A, H, T, H, TS> {
  private readonly rankedBus: IBusRanked<A, H>;

  public constructor(args: IMediatorArgs<A, H, T, H, TS>) {
    super(args);
    if (typeof (<Partial<IBusRanked<A, H>>> <unknown> args.bus).getHighestRanked !== 'function') {
      throw new TypeError(`Mediator ${this.name} needs a bus that ranks its actors, but got ${args.bus.name}`);
    }
    this.rankedBus = <IBusRanked<A, H>> <unknown> args.bus;
  }

  // Not async, which would add microtask ticks to every mediation.
  public override mediate(action: H): Promise<H> {
    try {
      const actor = this.rankedBus.getHighestRanked(action);
      return actor ? actor.runObservable(action, <TS> undefined) : Promise.resolve(action);
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }

  public override async mediateActor(action: H): Promise<TestResult<A, TS>> {
    const actor = this.rankedBus.getHighestRanked(action);
    return actor ?
      passTestWithSideData(actor, <TS> undefined) :
      failTest(this.constructFailureMessage(action, [ 'No actor is ranked for the action' ]));
  }

  protected mediateWith(): Promise<TestResult<A, TS>> {
    throw new Error('Method not supported.');
  }
}
