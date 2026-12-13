import { ActionContext } from '@comunica/core';
import type { IQueryOperationResult, IQueryOperationResultBindings, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory, algebraUtils } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import {
  analyzeQueryOperation,
  KEY_CONTEXT_ANALYSIS_CACHE,
  withAnalysisCache,
  withAnalysisMediator,
} from '../lib/AnalyzeQueryOperation';
import {
  cacheBoundOperationVariables,
  certainVariableNames,
  indexVariables,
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

  describe('indexVariables', () => {
    it('should index variables on their name', () => {
      const x = variable('x', false);
      expect(indexVariables([ x ])).toEqual(new Map([[ 'x', x ]]));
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
      const x = variable('x', true, [ 'NamedNode' ]);
      const z = variable('z', true, [ 'Literal' ]);
      expect(tightenVariables(
        [ x, variable('y', true, [ 'NamedNode', 'Literal' ]), z ],
        [ variable('x', true, [ 'NamedNode', 'Literal' ]), variable('y', true, [ 'Literal' ]), variable('z', true) ],
      )).toStrictEqual([ x, variable('y', true, [ 'Literal' ]), z ]);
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

    it('should not analyze the operation if every variable is certainly bound', async() => {
      const analyzingMediator: any = { mediate: jest.fn() };
      const bindingsMetadata = { cardinality: 1, variables: [ variable('s', false) ]};
      const output = <IQueryOperationResultBindings> <unknown> {
        type: 'bindings',
        metadata: async() => bindingsMetadata,
      };
      tightenOutputVariables(output, operation, withAnalysisMediator(new ActionContext(), analyzingMediator));
      await expect(output.metadata()).resolves.toBe(bindingsMetadata);
      expect(analyzingMediator.mediate).not.toHaveBeenCalled();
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

  describe('cacheBoundOperationVariables', () => {
    const x = DF.variable('x');
    const y = DF.variable('y');
    const z = DF.variable('z');
    const mediator: any = {
      mediate: jest.fn(async({ operation }: { operation: Algebra.Operation }) => ({
        value: algebraUtils.inScopeVariables(operation).map(name => variable(name.value, false)),
      })),
    };
    let context: ActionContext;

    beforeEach(() => {
      mediator.mediate.mockClear();
      context = <ActionContext> withAnalysisMediator(new ActionContext(), mediator);
    });

    function analyzedOperations(): Algebra.Operation[] {
      return mediator.mediate.mock.calls.map(([{ operation }]: [{ operation: Algebra.Operation }]) => operation);
    }

    async function variablesOf(operation: Algebra.Operation): Promise<MetadataVariable[]> {
      return analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, context);
    }

    it('should derive the variables of a substituted operation and those within it from the original ones', async() => {
      const original = AF.createJoin([
        AF.createPattern(x, DF.namedNode('ex:p'), y),
        AF.createPattern(y, DF.namedNode('ex:q'), z),
      ]);
      const bound = AF.createJoin([
        AF.createPattern(DF.namedNode('ex:x'), DF.namedNode('ex:p'), y),
        original.input[1],
      ]);
      cacheBoundOperationVariables(original, bound, new Set([ 'x' ]), context);
      expect(mediator.mediate).not.toHaveBeenCalled();
      await expect(variablesOf(bound)).resolves.toEqual([ variable('y', false), variable('z', false) ]);
      await expect(variablesOf(bound.input[0])).resolves.toEqual([ variable('y', false) ]);
      expect(analyzedOperations()).toEqual([ original, original.input[0] ]);
    });

    it('should not derive the variables of an operation of another shape or type', async() => {
      const pattern = AF.createPattern(x, DF.namedNode('ex:p'), y);
      const original = AF.createProject(AF.createJoin([ pattern ]), [ x, y ]);
      const values = AF.createValues([ x ], [{ x: DF.namedNode('ex:x') }]);
      const boundPattern = AF.createPattern(DF.namedNode('ex:x'), DF.namedNode('ex:p'), y);
      const bound = AF.createProject(AF.createJoin([ values, boundPattern ]), [ x, y ]);
      cacheBoundOperationVariables(original, bound, new Set([ 'x' ]), context);
      cacheBoundOperationVariables(pattern, values, new Set([ 'x' ]), context);
      await expect(variablesOf(bound)).resolves.toEqual([ variable('x', false), variable('y', false) ]);
      await expect(variablesOf(values)).resolves.toEqual([ variable('x', false) ]);
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });

    it('should derive the variables within an operation of a non-substituting type once it is analyzed', async() => {
      const pattern = AF.createPattern(x, DF.namedNode('ex:p'), y);
      const boundPattern = AF.createPattern(DF.namedNode('ex:x'), DF.namedNode('ex:p'), y);
      const original = AF.createDistinct(AF.createExtend(pattern, z, AF.createTermExpression(y)));
      const bound = AF.createDistinct(AF.createExtend(boundPattern, z, AF.createTermExpression(y)));
      cacheBoundOperationVariables(original, bound, new Set([ 'x' ]), context);
      await variablesOf(bound);
      await expect(variablesOf(boundPattern)).resolves.toEqual([ variable('y', false) ]);
      expect(analyzedOperations()).toEqual([ bound, pattern ]);
    });

    it('should leave an operation that materializing kept as is', async() => {
      const pattern = AF.createPattern(x, DF.namedNode('ex:p'), y);
      cacheBoundOperationVariables(pattern, pattern, new Set([ 'z' ]), context);
      expect(context.getSafe(KEY_CONTEXT_ANALYSIS_CACHE).size).toBe(0);
    });

    it('should do nothing without a mediator in the context', async() => {
      const pattern = AF.createPattern(x, DF.namedNode('ex:p'), y);
      const boundPattern = AF.createPattern(DF.namedNode('ex:x'), DF.namedNode('ex:p'), y);
      const cached = <ActionContext> withAnalysisCache(new ActionContext());
      cacheBoundOperationVariables(pattern, boundPattern, new Set([ 'x' ]), cached);
      expect(cached.getSafe(KEY_CONTEXT_ANALYSIS_CACHE).size).toBe(0);
    });
  });
});
