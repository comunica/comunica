import type { Algebra } from '@comunica/utils-algebra';

/**
 * A property of query operations that can be computed without evaluating them, such as their variables.
 * Its values are never undefined, which signals that no actor computed one.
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
}
