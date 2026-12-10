import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IQuerySourceWrapper, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import { PROPERTY_VARIABLES } from '../lib/OperationVariables';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  const untypedVariable = { variable: DF.variable(name), canBeUndef };
  return termTypes ? { ...untypedVariable, termTypes } : untypedVariable;
}

describe('OperationVariables', () => {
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

  describe('PROPERTY_VARIABLES.inContext', () => {
    const pattern = AF.createPattern(DF.variable('x'), DF.namedNode('ex:p'), DF.variable('y'));
    const variables = [ variable('x', false, [ 'NamedNode' ]), variable('y', true) ];

    it('should keep the variables of an operation not delegated to a silent source', () => {
      expect(PROPERTY_VARIABLES.inContext(variables, pattern, new ActionContext())).toBe(variables);
    });

    it('should make every variable of an operation delegated to a silent source possibly undefined', () => {
      const silentPattern = assignOperationSource(pattern, <IQuerySourceWrapper> <unknown> {
        source: { referenceValue: 'ex:source' },
        context: new ActionContext({ [KeysQueryOperation.silent.name]: true }),
      });
      expect(PROPERTY_VARIABLES.inContext(variables, silentPattern, new ActionContext()))
        .toStrictEqual([ variable('x', true, [ 'NamedNode' ]), variable('y', true) ]);
    });
  });
});
