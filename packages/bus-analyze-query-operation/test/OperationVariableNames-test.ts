import { ActionContext } from '@comunica/core';
import type { MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { withAnalysisMediator } from '../lib/AnalyzeQueryOperation';
import {
  analyzeVariableNamesWithin,
  createSyntacticVariableNamesLookup,
  operationVariableNames,
} from '../lib/OperationVariableNames';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('OperationVariableNames', () => {
  const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
  const optional = AF.createLeftJoin(
    pattern,
    AF.createPattern(DF.variable('s'), DF.namedNode('ex:q'), DF.variable('l')),
  );

  describe('operationVariableNames', () => {
    it('should split the names by whether they may be undefined', () => {
      expect(operationVariableNames([
        { variable: DF.variable('a'), canBeUndef: false },
        { variable: DF.variable('b'), canBeUndef: true },
      ])).toEqual({ possible: new Set([ 'a', 'b' ]), certain: new Set([ 'a' ]) });
    });
  });

  describe('createSyntacticVariableNamesLookup', () => {
    it('should give the in-scope and bound variable names', () => {
      expect(createSyntacticVariableNamesLookup()(optional))
        .toEqual({ possible: new Set([ 's', 'o', 'l' ]), certain: new Set([ 's', 'o' ]) });
    });

    it('should look up each operation once', () => {
      const lookup = createSyntacticVariableNamesLookup();
      expect(lookup(pattern)).toBe(lookup(pattern));
    });
  });

  describe('analyzeVariableNamesWithin', () => {
    it('should fall back to the syntax without a mediator in the context', async() => {
      const lookup = await analyzeVariableNamesWithin(optional, new ActionContext());
      expect(lookup(optional)).toEqual({ possible: new Set([ 's', 'o', 'l' ]), certain: new Set([ 's', 'o' ]) });
    });

    it('should analyze the operation and the operations within it', async() => {
      const mediator: any = {
        mediate: jest.fn(async({ operation }: { operation: Algebra.Operation }) => ({
          value: operation === optional ?
              [{ variable: DF.variable('s'), canBeUndef: false }] :
            <MetadataVariable[]> [{ variable: DF.variable('o'), canBeUndef: true }],
        })),
      };
      const lookup = await analyzeVariableNamesWithin(optional, withAnalysisMediator(new ActionContext(), mediator));
      expect(lookup(optional)).toEqual({ possible: new Set([ 's' ]), certain: new Set([ 's' ]) });
      expect(lookup(optional.input[1])).toEqual({ possible: new Set([ 'o' ]), certain: new Set() });
      expect(mediator.mediate).toHaveBeenCalledTimes(3);
    });
  });
});
