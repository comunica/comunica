import type { IActorTest, TestResult } from '@comunica/core';
import { failTest, passTestVoid } from '@comunica/core';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import type {
  IActionQueryOperationVariables,
  IActorQueryOperationVariablesArgs,
  IActorQueryOperationVariablesOutput,
} from './ActorQueryOperationVariables';
import { ActorQueryOperationVariables } from './ActorQueryOperationVariables';

/**
 * A base implementation for query operation variables actors for specific operation types.
 */
export abstract class ActorQueryOperationVariablesTyped<O extends Algebra.Operation>
  extends ActorQueryOperationVariables {
  public readonly operationNames: string[];

  protected constructor(args: IActorQueryOperationVariablesArgs, operationNames: string[]) {
    // Pass via args so the bus can index on it during subscription in Actor's constructor.
    super(<IActorQueryOperationVariablesArgs>{ ...args, operationNames });
    this.operationNames = operationNames;
  }

  public async test(action: IActionQueryOperationVariables): Promise<TestResult<IActorTest>> {
    if (!this.operationNames.includes(action.operation.type)) {
      return failTest(`Actor ${this.name} only supports ${this.operationNames.join(', ')} operations, but got ${
        action.operation.type}`);
    }
    return passTestVoid();
  }

  public async run(action: IActionQueryOperationVariables): Promise<IActorQueryOperationVariablesOutput> {
    return { variables: await this.getVariables(<O> action.operation, action.context) };
  }

  /**
   * The variables in scope of the solutions of an operation this actor handles.
   * @param operation The operation.
   * @param context The action context.
   * @return Its variables.
   */
  protected abstract getVariables(operation: O, context: IActionContext): Promise<MetadataVariable[]>;
}
