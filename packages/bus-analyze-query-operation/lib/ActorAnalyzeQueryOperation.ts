import type { IAction, IActorArgs, IActorTest, Mediate } from '@comunica/core';
import { Actor } from '@comunica/core';
import type { Algebra } from '@comunica/utils-algebra';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * A comunica actor for analyze-query-operation events,
 * computing a property of a query operation without evaluating it.
 * The actors computing a property each tighten the value the ones before them computed.
 *
 * Actor types:
 * * Input:  IActionAnalyzeQueryOperation: An operation, a property, and the value computed so far.
 * * Test:   <none>
 * * Output: IActionAnalyzeQueryOperation: The same, with the value tightened.
 *
 * @see IActionAnalyzeQueryOperation
 */
export abstract class ActorAnalyzeQueryOperation<TS = undefined>
  extends Actor<IActionAnalyzeQueryOperation, IActorTest, IActionAnalyzeQueryOperation, TS> {
  /* eslint-disable max-len */
  /**
   * @param args -
   *   \ @defaultNested {<default_bus> a <cbaqo:components/BusAnalyzeQueryOperation.jsonld#BusAnalyzeQueryOperation>} bus
   *   \ @defaultNested {Analyzing a query operation failed: none of the configured actors were able to compute the ${action.property.name} of the operation type ${action.operation.type}} busFailMessage
   */
  /* eslint-enable max-len */
  protected constructor(args: IActorAnalyzeQueryOperationArgs<TS>) {
    super(args);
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
   * The value of the property computed so far, undefined if no actor computed one yet.
   */
  value?: unknown;
}

export type IActorAnalyzeQueryOperationArgs<TS = undefined> = IActorArgs<
IActionAnalyzeQueryOperation,
IActorTest,
IActionAnalyzeQueryOperation,
TS
>;

export type MediatorAnalyzeQueryOperation = Mediate<IActionAnalyzeQueryOperation, IActionAnalyzeQueryOperation>;
