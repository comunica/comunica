import type { IAction, IActorArgs, IActorOutput, IActorTest, Mediate } from '@comunica/core';
import { Actor } from '@comunica/core';
import type { MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica actor for query-operation-variables events,
 * computing statically which variables an operation binds, without evaluating it.
 *
 * Actor types:
 * * Input:  IActionQueryOperationVariables:      A SPARQL algebra operation.
 * * Test:   <none>
 * * Output: IActorQueryOperationVariablesOutput: The variables in scope of its solutions.
 *
 * @see IActionQueryOperationVariables
 * @see IActorQueryOperationVariablesOutput
 */
export abstract class ActorQueryOperationVariables<TS = undefined>
  extends Actor<IActionQueryOperationVariables, IActorTest, IActorQueryOperationVariablesOutput, TS> {
  /* eslint-disable max-len */
  /**
   * @param args -
   *   \ @defaultNested {<default_bus> a <cbqov:components/BusQueryOperationVariables.jsonld#BusQueryOperationVariables>} bus
   *   \ @defaultNested {Computing the variables of an operation failed: none of the configured actors were able to handle the operation type ${action.operation.type}} busFailMessage
   */
  /* eslint-enable max-len */
  protected constructor(args: IActorQueryOperationVariablesArgs<TS>) {
    super(args);
  }
}

export interface IActionQueryOperationVariables extends IAction {
  /**
   * The operation to compute the variables of.
   */
  operation: Algebra.Operation;
}

export interface IActorQueryOperationVariablesOutput extends IActorOutput {
  /**
   * The variables in scope of the solutions of the operation.
   * A variable can only be undefined in a solution if it has `canBeUndef`,
   * and can only be bound to the `termTypes` it has.
   */
  variables: MetadataVariable[];
}

export type IActorQueryOperationVariablesArgs<TS = undefined> = IActorArgs<
IActionQueryOperationVariables,
IActorTest,
IActorQueryOperationVariablesOutput,
TS
>;

export type MediatorQueryOperationVariables = Mediate<
IActionQueryOperationVariables,
IActorQueryOperationVariablesOutput
>;
