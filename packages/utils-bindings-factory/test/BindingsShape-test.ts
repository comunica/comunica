import { DataFactory } from 'rdf-data-factory';
import { BindingsShape } from '../lib/BindingsShape';

const DF = new DataFactory();

function createShape(...names: string[]): BindingsShape {
  let shape = BindingsShape.EMPTY;
  for (const name of names) {
    shape = shape.extend(name);
  }
  return shape;
}

describe('BindingsShape', () => {
  it('should have the positions of variables', () => {
    expect([ ...createShape('a', 'b').positions ]).toEqual([[ 'a', 0 ], [ 'b', 1 ]]);
    expect([ ...BindingsShape.EMPTY.positions ]).toEqual([]);
  });

  it('should be shared by equal variables in the same order', () => {
    expect(createShape('a', 'b')).toBe(createShape('a', 'b'));
    expect(createShape('a', 'b')).not.toBe(createShape('b', 'a'));
  });

  it('should create variables once per data factory', () => {
    const shape = createShape('a', 'b');
    const variables = shape.getVariables(DF);
    expect(variables).toEqual([ DF.variable('a'), DF.variable('b') ]);
    expect(shape.getVariables(DF)).toBe(variables);

    const otherDataFactory = new DataFactory();
    jest.spyOn(otherDataFactory, 'variable');
    expect(shape.getVariables(otherDataFactory)).toEqual(variables);
    expect(otherDataFactory.variable).toHaveBeenCalledTimes(2);
  });

  describe('merge', () => {
    it('should append variables that are only in the other shape', () => {
      const merge = createShape('a', 'b', 'c').merge(createShape('d', 'c', 'e', 'a'));
      expect(merge.shape).toBe(createShape('a', 'b', 'c', 'd', 'e'));
      expect(merge.common).toEqual([{ left: 2, right: 1 }, { left: 0, right: 3 }]);
      expect(merge.added).toEqual([ 0, 2 ]);
    });

    it('should keep the shape if it has all variables', () => {
      const shape = createShape('a', 'b');
      expect(shape.merge(createShape('b'))).toEqual({ shape, common: [{ left: 1, right: 0 }], added: []});
      expect(shape.merge(BindingsShape.EMPTY)).toEqual({ shape, common: [], added: []});
    });

    it('should be determined once', () => {
      const shape = createShape('a', 'b');
      expect(shape.merge(createShape('b', 'c'))).toBe(shape.merge(createShape('b', 'c')));
    });
  });

  it('should release cached shapes when there are too many', () => {
    const shape = createShape('a', 'b');
    const other = createShape('b', 'c');
    const merge = shape.merge(other);
    for (let i = 0; i < BindingsShape.MAX_CACHED; i++) {
      createShape('many', `variable${i}`);
    }
    expect(createShape('a', 'b')).not.toBe(shape);

    // Shapes that are still in use keep working, also together with new shapes with the same variables
    expect(shape.merge(createShape('b', 'c'))).toEqual({ ...merge, shape: expect.anything() });
    expect([ ...shape.extend('c').positions.keys() ]).toEqual([ 'a', 'b', 'c' ]);
  });
});
