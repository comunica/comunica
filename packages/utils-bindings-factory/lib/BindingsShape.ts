import type { ComunicaDataFactory } from '@comunica/types';
import type * as RDF from '@rdfjs/types';

/**
 * The ordered variables of bindings, which is a shared object across all bindings with the same variables.
 * This allows derived data, such as how to merge two shapes, to be determined once instead of for all bindings.
 *
 * Different shapes can have the same variables, so shapes must not be compared by identity.
 */
export class BindingsShape {
  /**
   * The maximum number of shapes and merges to cache,
   * since long-running engines can receive queries with ever new variables.
   */
  public static readonly MAX_CACHED = 4_096;
  /**
   * The shape without variables, from which all other shapes are extended.
   */
  public static readonly EMPTY = new BindingsShape([]);
  private static cached = 0;

  /**
   * The position of each variable name.
   */
  public readonly positions: ReadonlyMap<string, number>;
  private readonly names: string[];
  private readonly extensions = new Map<string, BindingsShape>();
  private readonly merges = new Map<BindingsShape, IBindingsShapeMerge>();
  private dataFactory: ComunicaDataFactory | undefined;
  private variables: RDF.Variable[] = [];

  private constructor(names: string[]) {
    this.names = names;
    this.positions = new Map(names.map((name, position) => [ name, position ]));
  }

  /**
   * Get the variables, in the order of their positions.
   * @param dataFactory The factory to create variables with.
   */
  public getVariables(dataFactory: ComunicaDataFactory): RDF.Variable[] {
    if (this.dataFactory !== dataFactory) {
      this.dataFactory = dataFactory;
      this.variables = this.names.map(name => dataFactory.variable(name));
    }
    return this.variables;
  }

  /**
   * Get the shape with an additional variable at the end.
   * @param name The name of a variable that is not in this shape.
   */
  public extend(name: string): BindingsShape {
    let shape = this.extensions.get(name);
    if (!shape) {
      shape = new BindingsShape([ ...this.names, name ]);
      BindingsShape.reserveCacheEntry();
      this.extensions.set(name, shape);
    }
    return shape;
  }

  /**
   * Determine how to merge bindings of this shape with bindings of another shape.
   * @param other The shape of the right bindings.
   */
  public merge(other: BindingsShape): IBindingsShapeMerge {
    let merge = this.merges.get(other);
    if (!merge) {
      merge = { shape: this, common: [], added: []};
      for (const [ position, name ] of other.names.entries()) {
        const leftPosition = this.positions.get(name);
        if (leftPosition === undefined) {
          merge.shape = merge.shape.extend(name);
          merge.added.push(position);
        } else {
          merge.common.push({ left: leftPosition, right: position });
        }
      }
      BindingsShape.reserveCacheEntry();
      this.merges.set(other, merge);
    }
    return merge;
  }

  private static reserveCacheEntry(): void {
    if (BindingsShape.cached >= BindingsShape.MAX_CACHED) {
      // All shapes are cached below the empty shape, so this releases all shapes that are not used by bindings
      BindingsShape.EMPTY.extensions.clear();
      BindingsShape.EMPTY.merges.clear();
      BindingsShape.cached = 0;
    }
    BindingsShape.cached++;
  }
}

/**
 * How to merge bindings of two shapes.
 */
export interface IBindingsShapeMerge {
  /**
   * The shape of the merged bindings, which has the left variables, followed by the added right variables.
   */
  shape: BindingsShape;
  /**
   * The left and right positions of the variables that are in both shapes.
   */
  common: { left: number; right: number }[];
  /**
   * The right positions of the variables that are only in the right shape.
   */
  added: number[];
}
