import { TermTypeBit } from '@comunica/types';
import type { MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { PROPERTY_VARIABLES, silencedVariables } from '../lib/OperationVariables';

const { Literal } = TermTypeBit;

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  const untypedVariable = { variable: DF.variable(name), canBeUndef };
  return termTypes ? { ...untypedVariable, termTypes } : untypedVariable;
}

describe('OperationVariables', () => {
  describe('silencedVariables', () => {
    it('should make every variable possibly undefined', () => {
      expect(silencedVariables([ variable('x', false, Literal), variable('y', true) ]))
        .toStrictEqual([ variable('x', true, Literal), variable('y', true) ]);
    });
  });

  describe('PROPERTY_VARIABLES.unknown', () => {
    it('should possibly bind every variable an operation mentions', () => {
      const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
      const operation = AF.createGraph(pattern, DF.variable('g'));
      expect(PROPERTY_VARIABLES.unknown(operation))
        .toEqual([ variable('g', true), variable('o', true), variable('s', true) ]);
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
      expect(PROPERTY_VARIABLES.unknown(operation))
        .toEqual([ variable('s', true), variable('o', true), variable('v', true) ]);
    });
  });
});
