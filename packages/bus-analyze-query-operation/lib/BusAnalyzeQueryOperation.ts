import type { IActorTest, IBusArgs } from '@comunica/core';
import { Bus } from '@comunica/core';
import type { ActorAnalyzeQueryOperation, IActionAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';

/**
 * Bus for computing properties of query operations, ranking the actors computing a property of an operation:
 * those for its type by descending priority, followed by those for any type by descending priority.
 * So an actor for any type only computes the property where no actor for the type does, or where those defer to it.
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
   * The actors computing each property for operations of each of their types, each by descending priority.
   */
  protected readonly actorsByTypeByProperty = new Map<string, Map<string, ActorAnalyzeQueryOperation[]>>();
  /**
   * The actors computing each property for operations of any type, by descending priority.
   */
  protected readonly actorsForAnyTypeByProperty = new Map<string, ActorAnalyzeQueryOperation[]>();

  public constructor(args: IBusArgs) {
    super(args);
  }

  public override subscribe(actor: ActorAnalyzeQueryOperation): void {
    // Check everything before ranking the actor anywhere, so an actor that is refused is ranked nowhere.
    if (actor.beforeActors.length > 0) {
      this.addDependencies(actor);
    }
    const { operationTypes } = actor;
    if (operationTypes && (operationTypes.length === 0 || new Set(operationTypes).size < operationTypes.length)) {
      throw new Error(`Actor ${actor.name} needs distinct operation types, or none for any type`);
    }
    const lists = this.getActorLists(actor, true);
    for (const actors of lists) {
      const tie = actors.find(other => other.priority === actor.priority);
      if (tie) {
        throw new Error(`Actors ${tie.name} and ${actor.name} compute the ${actor.property.name
        } of the same operations at the same priority ${actor.priority}`);
      }
    }
    for (const actors of lists) {
      const lower = actors.findIndex(other => other.priority < actor.priority);
      actors.splice(lower < 0 ? actors.length : lower, 0, actor);
    }
    super.subscribe(actor);
  }

  public override unsubscribe(actor: ActorAnalyzeQueryOperation): boolean {
    for (const actors of this.getActorLists(actor, false)) {
      const index = actors.indexOf(actor);
      if (index >= 0) {
        actors.splice(index, 1);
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
    const { name } = action.property;
    return [
      ...this.actorsByTypeByProperty.get(name)?.get(action.operation.type) ?? [],
      ...this.actorsForAnyTypeByProperty.get(name) ?? [],
    ];
  }

  /**
   * The actor ranked highest for an action, or right below the actor it defers from.
   * @param action The action.
   * @return The actor, undefined if none is ranked there.
   */
  public getHighestRanked(action: IActionAnalyzeQueryOperation): ActorAnalyzeQueryOperation | undefined {
    const { name } = action.property;
    const forType = this.actorsByTypeByProperty.get(name)?.get(action.operation.type);
    const { after } = action;
    if (!after) {
      return forType?.[0] ?? this.actorsForAnyTypeByProperty.get(name)?.[0];
    }
    const indexForType = forType?.indexOf(after) ?? -1;
    if (indexForType >= 0) {
      return forType![indexForType + 1] ?? this.actorsForAnyTypeByProperty.get(name)?.[0];
    }
    const forAnyType = this.actorsForAnyTypeByProperty.get(name);
    const indexForAnyType = forAnyType?.indexOf(after) ?? -1;
    if (indexForAnyType < 0) {
      throw new Error(`Actor ${after.name} defers the ${name} of a ${action.operation.type
      } operation, for which it is not ranked`);
    }
    return forAnyType![indexForAnyType + 1];
  }

  /**
   * The lists an actor is ranked in: one per operation type it computes its property for, or that for any type.
   * @param actor The actor.
   * @param create Whether to create the lists that do not exist yet.
   * @return The lists of the actors ranked for the same property and operation type, by descending priority.
   */
  protected getActorLists(actor: ActorAnalyzeQueryOperation, create: boolean): ActorAnalyzeQueryOperation[][] {
    const { name } = actor.property;
    if (!actor.operationTypes) {
      let actors = this.actorsForAnyTypeByProperty.get(name);
      if (!actors && create) {
        actors = [];
        this.actorsForAnyTypeByProperty.set(name, actors);
      }
      return actors ? [ actors ] : [];
    }
    let actorsByType = this.actorsByTypeByProperty.get(name);
    if (!actorsByType && create) {
      actorsByType = new Map();
      this.actorsByTypeByProperty.set(name, actorsByType);
    }
    return actor.operationTypes.flatMap((type) => {
      let actors = actorsByType?.get(type);
      if (!actors && create) {
        actors = [];
        actorsByType!.set(type, actors);
      }
      return actors ? [ actors ] : [];
    });
  }
}
