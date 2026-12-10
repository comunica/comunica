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
  /**
   * The ranking of the actors computing each property of operations of each type, built when first needed.
   */
  protected readonly rankings = new Map<string, Map<string, ActorAnalyzeQueryOperation[]>>();

  public constructor(args: IBusArgs) {
    super(args);
  }

  public override subscribe(actor: ActorAnalyzeQueryOperation): void {
    for (const actors of this.getActorLists(actor)) {
      const tie = actors.find(other => other.priority === actor.priority);
      if (tie) {
        throw new Error(`Actors ${tie.name} and ${actor.name} compute the ${actor.propertyName
        } of the same operations at the same priority ${actor.priority}`);
      }
      const lower = actors.findIndex(other => other.priority < actor.priority);
      actors.splice(lower < 0 ? actors.length : lower, 0, actor);
    }
    this.rankings.clear();
    super.subscribe(actor);
  }

  public override unsubscribe(actor: ActorAnalyzeQueryOperation): boolean {
    for (const actors of this.getActorLists(actor)) {
      const index = actors.indexOf(actor);
      if (index >= 0) {
        actors.splice(index, 1);
      }
    }
    this.rankings.clear();
    return super.unsubscribe(actor);
  }

  /**
   * The actors computing the property of an action for its operation, ranked highest first.
   * @param action The action.
   * @return The actors for the type of its operation by descending priority, then those for any type.
   */
  public rank(action: IActionAnalyzeQueryOperation): ActorAnalyzeQueryOperation[] {
    const { name } = action.property;
    const { type } = action.operation;
    let rankingsOfProperty = this.rankings.get(name);
    if (!rankingsOfProperty) {
      rankingsOfProperty = new Map();
      this.rankings.set(name, rankingsOfProperty);
    }
    let ranking = rankingsOfProperty.get(type);
    if (!ranking) {
      const actorsByType = this.actorsByProperty.get(name);
      ranking = [ ...actorsByType?.get(type) ?? [], ...actorsByType?.get(ANY_TYPE) ?? [] ];
      rankingsOfProperty.set(type, ranking);
    }
    return ranking;
  }

  /**
   * The actor ranked highest for an action, or right below the actor it defers from.
   * @param action The action.
   * @return The actor, undefined if none is ranked there.
   */
  public getHighestRanked(action: IActionAnalyzeQueryOperation): ActorAnalyzeQueryOperation | undefined {
    const ranking = this.rank(action);
    if (!action.after) {
      return ranking[0];
    }
    const index = ranking.indexOf(action.after);
    if (index < 0) {
      throw new Error(`Actor ${action.after.name} defers the ${action.property.name} of a ${action.operation.type
      } operation, for which it is not ranked`);
    }
    return ranking[index + 1];
  }

  /**
   * The lists an actor is ranked in, one per operation type it computes its property for.
   * @param actor The actor.
   * @return The lists of the actors ranked for the same property and operation type, by descending priority.
   */
  protected getActorLists(actor: ActorAnalyzeQueryOperation): ActorAnalyzeQueryOperation[][] {
    let actorsByType = this.actorsByProperty.get(actor.propertyName);
    if (!actorsByType) {
      actorsByType = new Map();
      this.actorsByProperty.set(actor.propertyName, actorsByType);
    }
    return (actor.operationTypes ?? [ ANY_TYPE ]).map((type) => {
      let actors = actorsByType.get(type);
      if (!actors) {
        actors = [];
        actorsByType.set(type, actors);
      }
      return actors;
    });
  }
}
