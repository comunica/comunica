import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import type {
  IActionAnalyzeQueryOperation,
  IActorAnalyzeQueryOperationArgs,
  MediatorAnalyzeQueryOperation,
} from './ActorAnalyzeQueryOperation';
import { ActorAnalyzeQueryOperation } from './ActorAnalyzeQueryOperation';
import type { IQueryOperationProperty } from './QueryOperationProperty';

/**
 * A base implementation for actors computing a property of operations of specific types.
 * An actor of a higher priority for the same types overrides it, and can defer to it through `next`.
 */
export abstract class ActorAnalyzeQueryOperationTyped<T, O extends Algebra.Operation = Algebra.Operation>
  extends ActorAnalyzeQueryOperation {
  public readonly mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;
  public override readonly property: IQueryOperationProperty<T>;

  protected constructor(
    args: IActorAnalyzeQueryOperationTypedArgs,
    property: IQueryOperationProperty<T>,
    operationTypes: string[],
  ) {
    super(args, property, operationTypes);
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
    this.property = property;
  }

  // Not async, which would add microtask ticks to every mediation.
  public run(action: IActionAnalyzeQueryOperation): Promise<IActionAnalyzeQueryOperation> {
    try {
      return this.analyze(<O> action.operation, action.context).then(value => ({ ...action, value }));
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }

  /**
   * Computes the property of an operation as the actors ranked below this one do,
   * for an actor overriding them to defer to where it computes nothing else.
   * @param operation The operation.
   * @param context The action context.
   * @return Its value, or that of an unknown operation where no actor is ranked below this one.
   */
  protected async next(operation: O, context: IActionContext): Promise<T> {
    const { value } = await this.mediatorAnalyzeQueryOperation
      .mediate({ operation, property: this.property, context, after: this });
    return value === undefined ? this.property.unknown(operation) : <T> value;
  }

  /**
   * Computes the property of an operation this actor handles.
   * @param operation The operation.
   * @param context The action context.
   * @return Its value.
   */
  protected abstract analyze(operation: O, context: IActionContext): Promise<T>;
}

export interface IActorAnalyzeQueryOperationTypedArgs extends IActorAnalyzeQueryOperationArgs {
  /**
   * The mediator computing properties of operations, such as of inputs through `analyzeQueryOperation`.
   */
  mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;
}
