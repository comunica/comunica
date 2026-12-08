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
   * @return Its value.
   */
  unknown: (operation: Algebra.Operation) => T;
  /**
   * The value of an operation that yields a single empty solution instead of its solutions when it fails,
   * as the target of a SERVICE SILENT clause does.
   * @param value The value of the operation when it does not fail.
   * @param operation The operation.
   * @return Its value.
   */
  silenced: (value: T, operation: Algebra.Operation) => T;
}
