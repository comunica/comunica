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
 * An actor of a higher priority for the same types overrides it, and can defer to it through `next`.
 */
export abstract class ActorAnalyzeQueryOperationTyped<
  T extends NonNullable<unknown> | null,
  O extends Algebra.Operation = Algebra.Operation,
> extends ActorAnalyzeQueryOperation {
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

  public async run(action: IActionAnalyzeQueryOperation): Promise<IActionAnalyzeQueryOperation> {
    return { ...action, value: await this.analyze(<O> action.operation, action) };
  }

  /**
   * Computes the property of an input of the analyzed operation: the value the action gives for it, if any,
   * and otherwise through the bus.
   * @param input The input.
   * @param action The action analyzing the operation.
   * @return Its value.
   */
  protected async analyzeInput(input: Algebra.Operation, action: IActionAnalyzeQueryOperation): Promise<T> {
    if (action.inputValues?.has(input)) {
      return <T> action.inputValues.get(input);
    }
    return analyzeQueryOperation(this.mediatorAnalyzeQueryOperation, this.property, input, action.context);
  }

  /**
   * Computes the property of the analyzed operation as the actors ranked below this one do,
   * for an actor overriding them to defer to where it computes nothing else.
   * @param action The action analyzing the operation.
   * @return Its value, or that of an unknown operation where no actor is ranked below this one.
   */
  protected async next(action: IActionAnalyzeQueryOperation): Promise<T> {
    const { value } = await this.mediatorAnalyzeQueryOperation.mediate({ ...action, after: this });
    return value === undefined ? this.property.unknown(action.operation) : <T> value;
  }

  /**
   * Computes the property of an operation this actor handles, taking those of its inputs through `analyzeInput`.
   * @param operation The operation.
   * @param action The action analyzing it.
   * @return Its value.
   */
  protected abstract analyze(operation: O, action: IActionAnalyzeQueryOperation): Promise<T>;
}

export interface IActorAnalyzeQueryOperationTypedArgs extends IActorAnalyzeQueryOperationArgs {
  /**
   * The mediator computing properties of operations, such as of inputs through `analyzeQueryOperation`.
   */
  mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;
}
