import type { IAction, IActorArgs, IActorTest, Mediate, TestResult } from '@comunica/core';
import { Actor, passTestVoid } from '@comunica/core';
import type { Algebra } from '@comunica/utils-algebra';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * A comunica actor for analyze-query-operation events,
 * computing a property of query operations of some types, or of any type, without evaluating them.
 * For an operation, the bus ranks the actors computing the property for its type by descending priority,
 * followed by those computing it for any type, and the actor ranked highest computes its value.
 * That actor can defer to those ranked below it, so a plugin can override what another actor computes.
 *
 * Actor types:
 * * Input:  IActionAnalyzeQueryOperation: An operation and a property.
 * * Test:   <none>
 * * Output: IActionAnalyzeQueryOperation: The same, with the value of the property.
 *
 * @see IActionAnalyzeQueryOperation
 */
export abstract class ActorAnalyzeQueryOperation
  extends Actor<IActionAnalyzeQueryOperation, IActorTest, IActionAnalyzeQueryOperation, undefined> {
  /**
   * The property this actor computes.
   */
  public readonly property: IQueryOperationProperty<any>;
  /**
   * The types of the operations this actor computes the property of, undefined for any type.
   */
  public readonly operationTypes: string[] | undefined;
  /**
   * The rank of this actor among the actors computing the property of the same operations, the highest first.
   */
  public readonly priority: number;

  /* eslint-disable max-len */
  /**
   * @param args -
   *   \ @defaultNested {<default_bus> a <cbaqo:components/BusAnalyzeQueryOperation.jsonld#BusAnalyzeQueryOperation>} bus
   *   \ @defaultNested {Analyzing a query operation failed: none of the configured actors were able to compute the ${action.property.name} of the operation type ${action.operation.type}} busFailMessage
   * @param property The property it computes.
   * @param operationTypes The types of the operations it computes the property of, undefined for any type.
   */
  /* eslint-enable max-len */
  protected constructor(
    args: IActorAnalyzeQueryOperationArgs,
    property: IQueryOperationProperty<any>,
    operationTypes?: string[],
  ) {
    // Pass via args so the bus can rank it during subscription in Actor's constructor.
    super(<IActorAnalyzeQueryOperationArgs>{ ...args, property, operationTypes });
    this.property = property;
    this.operationTypes = operationTypes;
    this.priority = args.priority;
  }

  /**
   * Passes for every action, as the bus ranks the actors instead, and `MediatorRanked` does not test them.
   * An actor declines an operation by deferring to the actors ranked below it, not by failing its test.
   * @return A passed test.
   */
  public async test(): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }
}

export interface IActionAnalyzeQueryOperation extends IAction {
  /**
   * The operation to analyze.
   */
  operation: Algebra.Operation;
  /**
   * The property to compute.
   */
  property: IQueryOperationProperty<any>;
  /**
   * An actor deferring to the actors ranked below it, which then compute the value instead.
   * Used by the bus, leave it out when mediating for another operation.
   */
  after?: ActorAnalyzeQueryOperation;
  /**
   * The values of the property for inputs of the operation, such as those known at runtime,
   * which the actors take instead of analyzing those inputs. Leave it out to analyze the inputs recursively.
   * Keys must be the input objects of the operation itself, as others are not looked up.
   */
  inputValues?: Map<Algebra.Operation, unknown>;
  /**
   * The value of the property, set by the actor that computes it.
   */
  value?: unknown;
}

export interface IActorAnalyzeQueryOperationArgs
  extends IActorArgs<IActionAnalyzeQueryOperation, IActorTest, IActionAnalyzeQueryOperation, undefined> {
  /**
   * The rank of this actor among the actors computing the property of the same operations, the highest first.
   * Actors computing the same property for the same operation type, or both for any type, need different priorities.
   */
  priority: number;
}

export type MediatorAnalyzeQueryOperation = Mediate<IActionAnalyzeQueryOperation, IActionAnalyzeQueryOperation>;
