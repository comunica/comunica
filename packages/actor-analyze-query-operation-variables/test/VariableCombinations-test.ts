import type { MetadataVariable } from '@comunica/types';
import { DataFactory } from 'rdf-data-factory';
import {
  indexVariables,
  joinedVariables,
  narrowVariable,
  neverBoundVariable,
  overrideVariable,
  projectVariables,
  silencedVariables,
  unitedVariables,
  withTermTypes,
} from '../lib/VariableCombinations';

const DF = new DataFactory();

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  const untypedVariable = { variable: DF.variable(name), canBeUndef };
  return termTypes ? { ...untypedVariable, termTypes } : untypedVariable;
}

describe('VariableCombinations', () => {
  describe('indexVariables', () => {
    it('should index variables on their name', () => {
      const x = variable('x', false);
      expect(indexVariables([ x ])).toEqual(new Map([[ 'x', x ]]));
    });
  });

  describe('projectVariables', () => {
    it('should select the variables of the input, and never bind the others', () => {
      expect(projectVariables(
        [ variable('x', false), variable('y', false, [ 'Literal' ]) ],
        [ DF.variable('y'), DF.variable('z') ],
      )).toStrictEqual([ variable('y', false, [ 'Literal' ]), neverBoundVariable(DF.variable('z')) ]);
    });

    it('should select a variable listed more than once only once', () => {
      expect(projectVariables([ variable('x', false) ], [ DF.variable('x'), DF.variable('x') ]))
        .toStrictEqual([ variable('x', false) ]);
    });
  });

  describe('overrideVariable', () => {
    it('should replace the variable of the same name in place', () => {
      expect(overrideVariable([ variable('x', true), variable('y', true) ], variable('x', false)))
        .toStrictEqual([ variable('x', false), variable('y', true) ]);
    });

    it('should append a variable of a new name', () => {
      expect(overrideVariable([ variable('x', true) ], variable('y', false)))
        .toStrictEqual([ variable('x', true), variable('y', false) ]);
    });
  });

  describe('withTermTypes', () => {
    it('should set term types', () => {
      expect(withTermTypes(variable('x', false, [ 'Literal' ]), [ 'NamedNode' ]))
        .toStrictEqual(variable('x', false, [ 'NamedNode' ]));
    });

    it('should leave out term types admitting any term type', () => {
      expect(withTermTypes(variable('x', false, [ 'Literal' ]), [ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ]))
        .toStrictEqual(variable('x', false));
    });
  });

  describe('narrowVariable', () => {
    it('should keep the term types both admit', () => {
      expect(narrowVariable(variable('x', true, [ 'NamedNode', 'Literal' ]), [ 'Literal', 'Quad' ]))
        .toStrictEqual(variable('x', true, [ 'Literal' ]));
    });

    it('should narrow a variable without term types', () => {
      expect(narrowVariable(variable('x', false), [ 'Literal' ])).toStrictEqual(variable('x', false, [ 'Literal' ]));
    });

    it('should leave a variable without term types narrowed by every term type without term types', () => {
      expect(narrowVariable(variable('x', false), [ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ]))
        .toStrictEqual(variable('x', false));
    });
  });

  describe('joinedVariables', () => {
    it('should make a variable certain with the term types of all inputs binding it certainly', () => {
      expect(joinedVariables([
        [ variable('x', false, [ 'NamedNode', 'Literal' ]) ],
        [ variable('x', true, [ 'BlankNode' ]) ],
        [ variable('x', false, [ 'Literal' ]) ],
      ])).toStrictEqual([ variable('x', false, [ 'Literal' ]) ]);
    });

    it('should make a variable bound by no input certainly possibly undefined with the term types of any', () => {
      expect(joinedVariables([
        [ variable('x', true, [ 'NamedNode' ]), variable('y', false) ],
        [ variable('x', true, [ 'Literal' ]) ],
      ])).toStrictEqual([ variable('x', true, [ 'NamedNode', 'Literal' ]), variable('y', false) ]);
    });
  });

  describe('unitedVariables', () => {
    it('should make a variable certain only if all inputs bind it certainly', () => {
      expect(unitedVariables([
        [ variable('x', false, [ 'NamedNode' ]), variable('y', false, [ 'Literal' ]) ],
        [ variable('x', false, [ 'Literal' ]) ],
      ])).toStrictEqual([ variable('x', false, [ 'NamedNode', 'Literal' ]), variable('y', true, [ 'Literal' ]) ]);
    });

    it('should make a variable possibly undefined if an input may not bind it', () => {
      expect(unitedVariables([[ variable('x', true, [ 'NamedNode' ]) ], [ variable('x', false, [ 'NamedNode' ]) ]]))
        .toStrictEqual([ variable('x', true, [ 'NamedNode' ]) ]);
    });

    it('should count a variable an input lists more than once for that input only', () => {
      expect(unitedVariables([[ variable('x', false), variable('x', false) ], [ variable('y', false) ]]))
        .toStrictEqual([ variable('x', true), variable('y', true) ]);
    });
  });

  describe('silencedVariables', () => {
    it('should make every variable possibly undefined', () => {
      expect(silencedVariables([ variable('x', false, [ 'Literal' ]), variable('y', true) ]))
        .toStrictEqual([ variable('x', true, [ 'Literal' ]), variable('y', true) ]);
    });
  });
});
