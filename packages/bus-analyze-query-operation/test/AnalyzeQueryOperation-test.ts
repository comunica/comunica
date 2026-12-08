import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, ActionContextKey } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import type { IQueryOperationProperty } from '../lib';
import { analyzeQueryOperation, KEY_CONTEXT_ANALYSIS_CACHE, withAnalysisCache } from '../lib';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const KEY_CONTEXT_PLACE = new ActionContextKey<string>('place');

describe('AnalyzeQueryOperation', () => {
  const context = new ActionContext();
  const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
  const property: IQueryOperationProperty<string> = {
    name: 'description',
    combine: valueA => valueA,
    unknown: unknownOperation => `unknown ${unknownOperation.type}`,
    inContext: (value, _operation, valueContext) => `${value}@${valueContext.get(KEY_CONTEXT_PLACE) ?? 'query'}`,
  };

  describe('analyzeQueryOperation', () => {
    let mediator: any;

    beforeEach(() => {
      mediator = { mediate: jest.fn(async(action: object) => ({ ...action, value: 'computed' })) };
    });

    it('should compute the value through the mediator', async() => {
      await expect(analyzeQueryOperation(mediator, property, operation, context)).resolves.toBe('computed@query');
      expect(mediator.mediate).toHaveBeenCalledWith({ operation, property, context });
    });

    it('should fall back to the unknown value if no actor computes one', async() => {
      mediator.mediate.mockImplementation(async(action: object) => action);
      await expect(analyzeQueryOperation(mediator, property, operation, context)).resolves
        .toBe('unknown pattern@query');
    });

    it('should compute the value again without a cache', async() => {
      await analyzeQueryOperation(mediator, property, operation, context);
      await analyzeQueryOperation(mediator, property, operation, context);
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });

    it('should give the value where the operation is evaluated', async() => {
      await expect(analyzeQueryOperation(mediator, property, operation, context.set(KEY_CONTEXT_PLACE, 'exists')))
        .resolves.toBe('computed@exists');
    });

    it('should compute the value of an operation delegated to a source in the context of that source', async() => {
      const delegated = assignOperationSource(operation, <IQuerySourceWrapper> <unknown> {
        source: { referenceValue: 'ex:source' },
        context: new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true }),
      });
      await analyzeQueryOperation(mediator, property, delegated, context);
      expect(mediator.mediate.mock.calls[0][0].context.get(KeysQueryOperation.unionDefaultGraph)).toBe(true);
    });

    it('should compute the value of each operation and property once with a cache', async() => {
      const cached = withAnalysisCache(context);
      const otherProperty = { ...property, name: 'other' };
      await expect(analyzeQueryOperation(mediator, property, operation, cached)).resolves.toBe('computed@query');
      await expect(analyzeQueryOperation(mediator, property, operation, cached)).resolves.toBe('computed@query');
      await expect(analyzeQueryOperation(mediator, otherProperty, operation, cached)).resolves.toBe('computed@query');
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });
  });

  describe('withAnalysisCache', () => {
    it('should add a cache to a context without one', () => {
      expect(withAnalysisCache(context).get(KEY_CONTEXT_ANALYSIS_CACHE)).toBeInstanceOf(Map);
    });

    it('should keep the cache of a context with one', () => {
      const cachingContext = withAnalysisCache(context);
      expect(withAnalysisCache(cachingContext)).toBe(cachingContext);
    });
  });
});
