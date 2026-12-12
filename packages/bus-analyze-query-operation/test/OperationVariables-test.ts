import { ActionContext } from '@comunica/core';
import type { IQueryOperationResult, IQueryOperationResultBindings, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { withAnalysisMediator } from '../lib/AnalyzeQueryOperation';
import {
  certainVariableNames,
  PROPERTY_VARIABLES,
  silencedVariables,
  tightenOutputVariables,
  tightenVariables,
} from '../lib/OperationVariables';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  const untypedVariable = { variable: DF.variable(name), canBeUndef };
  return termTypes ? { ...untypedVariable, termTypes } : untypedVariable;
}

describe('OperationVariables', () => {
  describe('silencedVariables', () => {
    it('should make every variable possibly undefined', () => {
      expect(silencedVariables([ variable('x', false, [ 'Literal' ]), variable('y', true) ]))
        .toStrictEqual([ variable('x', true, [ 'Literal' ]), variable('y', true) ]);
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

  describe('certainVariableNames', () => {
    it('should give the names of the variables that cannot be undefined', () => {
      expect(certainVariableNames([ variable('x', false), variable('y', true) ])).toEqual(new Set([ 'x' ]));
    });
  });

  describe('tightenVariables', () => {
    it('should mark the variables the analysis finds certainly bound as such', () => {
      expect(tightenVariables(
        [ variable('x', true), variable('y', true), variable('z', false) ],
        [ variable('x', false, [ 'Literal' ]), variable('y', true), variable('z', true) ],
      )).toStrictEqual([ variable('x', false, [ 'Literal' ]), variable('y', true), variable('z', false) ]);
    });

    it('should narrow the term types to those both allow', () => {
      const unchanged = variable('x', true, [ 'NamedNode' ]);
      expect(tightenVariables(
        [ unchanged, variable('y', true, [ 'NamedNode', 'Literal' ]), variable('z', true, [ 'Literal' ]) ],
        [ variable('x', true, [ 'NamedNode', 'Literal' ]), variable('y', true, [ 'Literal' ]), variable('z', true) ],
      )).toStrictEqual([ unchanged, variable('y', true, [ 'Literal' ]), variable('z', true, [ 'Literal' ]) ]);
    });

    it('should keep variables the analysis does not find', () => {
      expect(tightenVariables([ variable('x', true) ], [])).toStrictEqual([ variable('x', true) ]);
    });
  });

  describe('tightenOutputVariables', () => {
    const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
    const mediator: any = {
      mediate: async(action: object) => ({ ...action, value: [ variable('s', false), variable('o', true) ]}),
    };

    function bindingsOutput(): IQueryOperationResultBindings {
      return <IQueryOperationResultBindings> <unknown> {
        type: 'bindings',
        metadata: async() => ({ cardinality: 1, variables: [ variable('s', true), variable('o', true) ]}),
      };
    }

    it('should tighten the variables of a bindings result', async() => {
      const output = bindingsOutput();
      tightenOutputVariables(output, operation, withAnalysisMediator(new ActionContext(), mediator));
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: 1, variables: [ variable('s', false), variable('o', true) ]});
    });

    it('should keep the metadata object if no variable is tightened', async() => {
      const bindingsMetadata = { cardinality: 1, variables: [ variable('s', false) ]};
      const output = <IQueryOperationResultBindings> <unknown> {
        type: 'bindings',
        metadata: async() => bindingsMetadata,
      };
      tightenOutputVariables(output, operation, withAnalysisMediator(new ActionContext(), mediator));
      await expect(output.metadata()).resolves.toBe(bindingsMetadata);
    });

    it('should keep the metadata without a mediator in the context', () => {
      const output = bindingsOutput();
      const metadata = output.metadata;
      tightenOutputVariables(output, operation, new ActionContext());
      expect(output.metadata).toBe(metadata);
    });

    it('should keep a result that is not of bindings', () => {
      const output: IQueryOperationResult = { type: 'void', execute: async() => {} };
      tightenOutputVariables(output, operation, withAnalysisMediator(new ActionContext(), mediator));
      expect(output).toEqual({ type: 'void', execute: expect.any(Function) });
    });
  });
});
