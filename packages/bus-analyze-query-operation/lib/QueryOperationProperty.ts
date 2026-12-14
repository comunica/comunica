import type { Algebra } from '@comunica/utils-algebra';

/**
 * A property of query operations that can be computed without evaluating them, such as their variables.
 */
export interface IQueryOperationProperty<T extends NonNullable<unknown> | null> {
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
   * Derives the value of an operation from that of another one, such as the one it was materialized from.
   * @param operation The operation.
   * @param analyze Computes the value of another operation.
   * @return Its value, or undefined if it is to be computed by the actors.
   */
  derive?: (operation: Algebra.Operation, analyze: (other: Algebra.Operation) => Promise<T>) => Promise<T> | undefined;
}
