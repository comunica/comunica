import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import type { IQueryOperationProperty } from '../lib';
import {
  analyzeQueryOperation,
  analyzeQueryOperationInContext,
  cacheQueryOperationProperty,
  KEY_CONTEXT_ANALYSIS_CACHE,
  KEY_CONTEXT_ANALYSIS_MEDIATOR,
  withAnalysisCache,
  withAnalysisMediator,
} from '../lib';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));

/**
 * Delegates the operation of the tests to a source.
 * @param sourceContext The context of the source.
 * @return The delegated operation.
 */
function delegated(sourceContext: ActionContext): Algebra.Operation {
  return assignOperationSource(operation, <IQuerySourceWrapper> <unknown> {
    source: { referenceValue: 'ex:source' },
    context: sourceContext,
  });
}

describe('AnalyzeQueryOperation', () => {
  const context = new ActionContext();
  const property: IQueryOperationProperty<string> = {
    name: 'description',
    unknown: unknownOperation => `unknown ${unknownOperation.type}`,
  };

  describe('analyzeQueryOperation', () => {
    let mediator: any;

    beforeEach(() => {
      mediator = { mediate: jest.fn(async(action: object) => ({ ...action, value: 'computed' })) };
    });

    it('should compute the value through the mediator', async() => {
      await expect(analyzeQueryOperation(mediator, property, operation, context)).resolves.toBe('computed');
      expect(mediator.mediate).toHaveBeenCalledWith({ operation, property, context });
    });

    it('should fall back to the unknown value if no actor computes one', async() => {
      mediator.mediate.mockImplementation(async(action: object) => action);
      await expect(analyzeQueryOperation(mediator, property, operation, context)).resolves
        .toBe('unknown pattern');
    });

    it('should compute the value again without a cache', async() => {
      await analyzeQueryOperation(mediator, property, operation, context);
      await analyzeQueryOperation(mediator, property, operation, context);
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });

    it('should compute the value of an operation delegated to a source in the context of that source', async() => {
      const delegatedOperation = delegated(new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true }));
      await analyzeQueryOperation(mediator, property, delegatedOperation, context);
      expect(mediator.mediate.mock.calls[0][0].context.get(KeysQueryOperation.unionDefaultGraph)).toBe(true);
    });

    it('should analyze an operation delegated to a source with a context in a cache of its own', async() => {
      const cached = withAnalysisCache(context);
      const delegatedOperation = delegated(new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true }));
      await analyzeQueryOperation(mediator, property, delegatedOperation, cached);
      const sourceCache = mediator.mediate.mock.calls[0][0].context.get(KEY_CONTEXT_ANALYSIS_CACHE);
      expect(sourceCache).toBeInstanceOf(Map);
      expect(sourceCache).not.toBe(cached.get(KEY_CONTEXT_ANALYSIS_CACHE));
    });

    it('should analyze an operation delegated to a source without a context in the cache of the query', async() => {
      const cached = withAnalysisCache(context);
      const delegatedOperation = delegated(new ActionContext());
      await analyzeQueryOperation(mediator, property, delegatedOperation, cached);
      expect(mediator.mediate.mock.calls[0][0].context).toBe(cached);
    });

    it('should compute the value of each operation and property once with a cache', async() => {
      const cached = withAnalysisCache(context);
      const otherProperty = { ...property, name: 'other' };
      await expect(analyzeQueryOperation(mediator, property, operation, cached)).resolves.toBe('computed');
      await expect(analyzeQueryOperation(mediator, property, operation, cached)).resolves.toBe('computed');
      await expect(analyzeQueryOperation(mediator, otherProperty, operation, cached)).resolves.toBe('computed');
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });
  });

  describe('cacheQueryOperationProperty', () => {
    const mediator: any = { mediate: jest.fn(async(action: object) => ({ ...action, value: 'computed' })) };

    beforeEach(() => {
      mediator.mediate.mockClear();
    });

    it('should let the cache compute the value with the given function on first use only', async() => {
      const cached = withAnalysisCache(context);
      const computeValue = jest.fn(async() => 'derived');
      cacheQueryOperationProperty(property, operation, computeValue, cached);
      expect(computeValue).not.toHaveBeenCalled();
      await expect(analyzeQueryOperation(mediator, property, operation, cached)).resolves.toBe('derived');
      await expect(analyzeQueryOperation(mediator, property, operation, cached)).resolves.toBe('derived');
      expect(computeValue).toHaveBeenCalledTimes(1);
      expect(mediator.mediate).not.toHaveBeenCalled();
    });

    it('should keep a value the cache has already', async() => {
      const cached = withAnalysisCache(context);
      await analyzeQueryOperation(mediator, property, operation, cached);
      cacheQueryOperationProperty(property, operation, async() => 'derived', cached);
      await expect(analyzeQueryOperation(mediator, property, operation, cached)).resolves.toBe('computed');
    });

    it('should do nothing without a cache', async() => {
      cacheQueryOperationProperty(property, operation, async() => 'derived', context);
      await expect(analyzeQueryOperation(mediator, property, operation, context)).resolves.toBe('computed');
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

  describe('withAnalysisMediator', () => {
    it('should add the mediator and a cache', () => {
      const mediator: any = {};
      const analyzingContext = withAnalysisMediator(context, mediator);
      expect(analyzingContext.get(KEY_CONTEXT_ANALYSIS_MEDIATOR)).toBe(mediator);
      expect(analyzingContext.get(KEY_CONTEXT_ANALYSIS_CACHE)).toBeInstanceOf(Map);
    });
  });

  describe('analyzeQueryOperationInContext', () => {
    it('should compute the value through the mediator in the context', async() => {
      const mediator: any = { mediate: jest.fn(async(action: object) => ({ ...action, value: 'computed' })) };
      await expect(analyzeQueryOperationInContext(property, operation, withAnalysisMediator(context, mediator)))
        .resolves.toBe('computed');
    });

    it('should return undefined without a mediator in the context', () => {
      expect(analyzeQueryOperationInContext(property, operation, context)).toBeUndefined();
    });
  });
});
