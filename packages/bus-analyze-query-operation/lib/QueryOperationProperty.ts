import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';

/**
 * A property of query operations that can be computed without evaluating them, such as their variables.
 * Its values are bounds on the solutions of an operation, which a tighter value confines further.
 */
export interface IQueryOperationProperty<T> {
  /**
   * The unique name of the property, on which the bus indexes the actors computing it.
   */
  readonly name: string;
  /**
   * Combines two values computed for the same operation into one as tight as both.
   * @param valueA A value of the operation.
   * @param valueB Another value of the operation.
   * @return A value of the operation implying both.
   */
  combine: (valueA: T, valueB: T) => T;
  /**
   * The value of an operation nothing is known about, which must hold whatever its type.
   * @param operation The operation.
   * @return Its default value.
   */
  unknown: (operation: Algebra.Operation) => T;
  /**
   * The value of an operation where it is evaluated, such as within an EXISTS or by the target of a SERVICE SILENT.
   * @param value The value of the operation on its own.
   * @param operation The operation.
   * @param context The action context it is analyzed in.
   * @return Its value there.
   */
  inContext: (value: T, operation: Algebra.Operation, context: IActionContext) => T;
}
