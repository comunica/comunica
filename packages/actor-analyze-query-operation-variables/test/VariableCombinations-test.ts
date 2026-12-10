import type { MetadataVariable } from '@comunica/types';
import { DataFactory } from 'rdf-data-factory';
import { indexVariables, neverBoundVariable, overrideVariable, projectVariables } from '../lib/VariableCombinations';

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
});
