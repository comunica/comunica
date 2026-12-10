import type { IActorTest, IBusArgs } from '@comunica/core';
import { Bus } from '@comunica/core';
import type { ActorAnalyzeQueryOperation, IActionAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';

/**
 * The key under which actors computing a property for operations of any type are ranked.
 */
const ANY_TYPE = '*';

/**
 * Bus for computing properties of query operations, ranking the actors computing a property of an operation:
 * those for its type by descending priority, followed by those for any type by descending priority.
 * A ranked mediator, such as `MediatorRanked`, runs the one ranked highest,
 * or the one ranked right below the actor an action defers from.
 */
export class BusAnalyzeQueryOperation extends Bus<
  ActorAnalyzeQueryOperation,
  IActionAnalyzeQueryOperation,
  IActorTest,
  IActionAnalyzeQueryOperation
> {
  /**
   * The actors computing each property, by operation type or for any type, each by descending priority.
   */
  protected readonly actorsByProperty = new Map<string, Map<string, ActorAnalyzeQueryOperation[]>>();

  public constructor(args: IBusArgs) {
    super(args);
  }

  public override subscribe(actor: ActorAnalyzeQueryOperation): void {
    let actorsByType = this.actorsByProperty.get(actor.property.name);
    if (!actorsByType) {
      actorsByType = new Map();
      this.actorsByProperty.set(actor.property.name, actorsByType);
    }
    for (const type of actor.operationTypes ?? [ ANY_TYPE ]) {
      let actors = actorsByType.get(type);
      if (!actors) {
        actors = [];
        actorsByType.set(type, actors);
      }
      const tie = actors.find(other => other.priority === actor.priority);
      if (tie) {
        throw new Error(`Actors ${tie.name} and ${actor.name} compute the ${actor.property.name
        } of the same operations at the same priority ${actor.priority}`);
      }
      const lower = actors.findIndex(other => other.priority < actor.priority);
      actors.splice(lower < 0 ? actors.length : lower, 0, actor);
    }
    super.subscribe(actor);
  }

  public override unsubscribe(actor: ActorAnalyzeQueryOperation): boolean {
    const actorsByType = this.actorsByProperty.get(actor.property.name);
    for (const type of actor.operationTypes ?? [ ANY_TYPE ]) {
      const actors = actorsByType?.get(type);
      const index = actors?.indexOf(actor) ?? -1;
      if (index >= 0) {
        actors!.splice(index, 1);
      }
    }
    return super.unsubscribe(actor);
  }

  /**
   * Refuses to order actors by their dependencies, as this bus ranks them by their priority.
   * @param dependent The actor to place before others.
   */
  public override addDependencies(dependent: ActorAnalyzeQueryOperation): void {
    throw new Error(`Actor ${dependent.name} is ordered through beforeActors, while bus ${this.name
    } ranks its actors by their priority`);
  }

  /**
   * The actors computing the property of an action for its operation, ranked highest first.
   * @param action The action.
   * @return The actors for the type of its operation by descending priority, then those for any type.
   */
  public rank(action: IActionAnalyzeQueryOperation): ActorAnalyzeQueryOperation[] {
    const actorsByType = this.actorsByProperty.get(action.property.name);
    return [ ...actorsByType?.get(action.operation.type) ?? [], ...actorsByType?.get(ANY_TYPE) ?? [] ];
  }

  /**
   * The actor ranked highest for an action, or right below the actor it defers from.
   * @param action The action.
   * @return The actor, undefined if none is ranked there.
   */
  public getHighestRanked(action: IActionAnalyzeQueryOperation): ActorAnalyzeQueryOperation | undefined {
    const actorsByType = this.actorsByProperty.get(action.property.name);
    const forType = actorsByType?.get(action.operation.type);
    const { after } = action;
    if (!after) {
      return forType?.[0] ?? actorsByType?.get(ANY_TYPE)?.[0];
    }
    const indexForType = forType?.indexOf(after) ?? -1;
    if (indexForType >= 0) {
      return forType![indexForType + 1] ?? actorsByType!.get(ANY_TYPE)?.[0];
    }
    const forAnyType = actorsByType?.get(ANY_TYPE);
    const indexForAnyType = forAnyType?.indexOf(after) ?? -1;
    if (indexForAnyType < 0) {
      throw new Error(`Actor ${after.name} defers the ${action.property.name} of a ${action.operation.type
      } operation, for which it is not ranked`);
    }
    return forAnyType![indexForAnyType + 1];
  }
}
