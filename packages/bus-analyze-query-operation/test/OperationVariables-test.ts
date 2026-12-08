import type { MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import {
  indexVariables,
  joinedVariables,
  narrowVariable,
  neverBoundVariable,
  projectVariables,
  PROPERTY_VARIABLES,
  tightenVariables,
  unitedVariables,
  unknownVariables,
  withTermTypes,
} from '../lib/OperationVariables';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  const untypedVariable = { variable: DF.variable(name), canBeUndef };
  return termTypes ? { ...untypedVariable, termTypes } : untypedVariable;
}

describe('OperationVariables', () => {
  describe('indexVariables', () => {
    it('should index variables on their name', () => {
      const x = variable('x', false);
      expect(indexVariables([ x ])).toEqual(new Map([[ 'x', x ]]));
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

  describe('projectVariables', () => {
    it('should select the variables of the input, and never bind the others', () => {
      expect(projectVariables(
        [ variable('x', false), variable('y', false, [ 'Literal' ]) ],
        [ DF.variable('y'), DF.variable('z') ],
      )).toStrictEqual([ variable('y', false, [ 'Literal' ]), neverBoundVariable(DF.variable('z')) ]);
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
  });

  describe('tightenVariables', () => {
    it('should tighten variables with the static variables of the same name', () => {
      expect(tightenVariables(
        [ variable('x', true), variable('y', true, [ 'Literal' ]), variable('z', true) ],
        [ variable('x', false, [ 'NamedNode' ]), variable('y', true, [ 'Literal', 'Quad' ]) ],
      )).toStrictEqual([
        variable('x', false, [ 'NamedNode' ]),
        variable('y', true, [ 'Literal' ]),
        variable('z', true),
      ]);
    });
  });

  describe('unknownVariables', () => {
    it('should possibly bind the variables in scope', () => {
      const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
      const operation = AF.createGraph(pattern, DF.variable('g'));
      expect(unknownVariables(operation)).toEqual([ variable('s', true), variable('o', true), variable('g', true) ]);
    });

    it('should possibly bind any variable an operation of an unknown type mentions', () => {
      const operation = <Algebra.Operation> <unknown> {
        type: 'unknown',
        variable: DF.variable('v'),
        input: AF.createProject(AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o')), [
          DF.variable('s'),
        ]),
        metadata: { variable: DF.variable('m') },
      };
      expect(unknownVariables(operation)).toEqual([ variable('s', true), variable('o', true), variable('v', true) ]);
    });
  });

  describe('PROPERTY_VARIABLES', () => {
    it('should combine variables by tightening them', () => {
      expect(PROPERTY_VARIABLES.combine([ variable('x', true, [ 'Literal', 'NamedNode' ]) ], [ variable('x', false) ]))
        .toStrictEqual([ variable('x', false, [ 'NamedNode', 'Literal' ]) ]);
    });

    it('should possibly bind any variable of an unknown operation', () => {
      const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
      expect(PROPERTY_VARIABLES.unknown(operation)).toEqual([ variable('s', true), variable('o', true) ]);
    });
  });
});
