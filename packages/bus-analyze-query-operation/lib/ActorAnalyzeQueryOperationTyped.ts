import type { IActorTest, TestResult } from '@comunica/core';
import { failTest, passTestVoid } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import type {
  IActionAnalyzeQueryOperation,
  IActorAnalyzeQueryOperationArgs,
  MediatorAnalyzeQueryOperation,
} from './ActorAnalyzeQueryOperation';
import { ActorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import { analyzeQueryOperation } from './AnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * A base implementation for actors computing a property of operations of specific types.
 * It tightens the value computed so far with its own, so a tighter actor can be added next to an existing one.
 */
export abstract class ActorAnalyzeQueryOperationTyped<T, O extends Algebra.Operation = Algebra.Operation>
  extends ActorAnalyzeQueryOperation {
  public readonly mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;
  public readonly propertyName: string;

  protected constructor(
    args: IActorAnalyzeQueryOperationTypedArgs,
    public readonly property: IQueryOperationProperty<T>,
    public readonly operationTypes: string[],
  ) {
    // Pass via args so the bus can index on it during subscription in Actor's constructor.
    super(<IActorAnalyzeQueryOperationArgs>{ ...args, propertyName: property.name });
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
    this.propertyName = property.name;
  }

  public async test(action: IActionAnalyzeQueryOperation): Promise<TestResult<IActorTest>> {
    if (!this.operationTypes.includes(action.operation.type)) {
      return failTest(`Actor ${this.name} only computes the ${this.propertyName} of ${
        this.operationTypes.join(', ')} operations, but got ${action.operation.type}`);
    }
    return passTestVoid();
  }

  public async run(action: IActionAnalyzeQueryOperation): Promise<IActionAnalyzeQueryOperation> {
    const value = await this.analyze(<O> action.operation, action.context);
    return {
      ...action,
      value: action.value === undefined ? value : this.property.combine(<T> action.value, value),
    };
  }

  /**
   * Computes the property of an operation this actor handles.
   * @param operation The operation.
   * @param context The action context.
   * @return Its value.
   */
  protected abstract analyze(operation: O, context: IActionContext): Promise<T>;

  /**
   * Computes a property of another operation, such as an input, as the actors on the bus do.
   * @param property The property.
   * @param operation The operation.
   * @param context The action context.
   * @return Its value.
   */
  protected analyzeOperation<U>(
    property: IQueryOperationProperty<U>,
    operation: Algebra.Operation,
    context: IActionContext,
  ): Promise<U> {
    return analyzeQueryOperation(this.mediatorAnalyzeQueryOperation, property, operation, context);
  }
}

export interface IActorAnalyzeQueryOperationTypedArgs extends IActorAnalyzeQueryOperationArgs {
  /**
   * The mediator computing properties of other operations, such as inputs.
   */
  mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;
}
