import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';

/**
 * A property of query operations that can be computed without evaluating them, such as their variables.
 */
export interface IQueryOperationProperty<T> {
  /**
   * The unique name of the property, on which the bus ranks the actors computing it.
   */
  readonly name: string;
  /**
   * The value of an operation nothing is known about, which must hold whatever its type.
   * @param operation The operation.
   * @return Its default value.
   */
  unknown: (operation: Algebra.Operation) => T;
  /**
   * The value of an operation where it is evaluated, such as by the target of a SERVICE SILENT clause,
   * whichever actor computes its value on its own.
   * @param value The value of the operation on its own.
   * @param operation The operation.
   * @param context The action context it is analyzed in.
   * @return Its value there.
   */
  inContext: (value: T, operation: Algebra.Operation, context: IActionContext) => T;
}
