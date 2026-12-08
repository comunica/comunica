import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import type { IQueryOperationProperty } from '../lib';
import { analyzeQueryOperation, KEY_CONTEXT_ANALYSIS_CACHE, withAnalysisCache } from '../lib';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('AnalyzeQueryOperation', () => {
  const context = new ActionContext();
  const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
  const property: IQueryOperationProperty<string> = {
    name: 'description',
    combine: valueA => valueA,
    unknown: unknownOperation => `unknown ${unknownOperation.type}`,
    silenced: (value, silencedOperation) => `silenced ${value} ${silencedOperation.type}`,
  };

  function delegated(sourceContext?: ActionContext): typeof operation {
    return assignOperationSource(operation, <IQuerySourceWrapper> <unknown> {
      source: { referenceValue: 'ex:source' },
      context: sourceContext,
    });
  }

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
      await expect(analyzeQueryOperation(mediator, property, operation, context)).resolves.toBe('unknown pattern');
    });

    it('should compute the value again without a cache', async() => {
      await analyzeQueryOperation(mediator, property, operation, context);
      await analyzeQueryOperation(mediator, property, operation, context);
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });

    it('should compute the value of each operation and property once with a cache', async() => {
      const cachingContext = withAnalysisCache(context);
      const otherProperty = { ...property, name: 'other' };
      await expect(analyzeQueryOperation(mediator, property, operation, cachingContext)).resolves.toBe('computed');
      await expect(analyzeQueryOperation(mediator, property, operation, cachingContext)).resolves.toBe('computed');
      await expect(analyzeQueryOperation(mediator, otherProperty, operation, cachingContext)).resolves.toBe('computed');
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });

    it('should silence the value of an operation delegated to a silent source', async() => {
      const silentContext = new ActionContext({ [KeysQueryOperation.silent.name]: true });
      await expect(analyzeQueryOperation(mediator, property, delegated(silentContext), context))
        .resolves.toBe('silenced computed pattern');
    });

    it('should not silence the value of an operation delegated to a regular source', async() => {
      await expect(analyzeQueryOperation(mediator, property, delegated(new ActionContext()), context))
        .resolves.toBe('computed');
    });

    it('should compute the value of an operation delegated to a source in the context of that source', async() => {
      const sourceContext = new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true });
      await analyzeQueryOperation(mediator, property, delegated(sourceContext), context);
      expect(mediator.mediate.mock.calls[0][0].context.get(KeysQueryOperation.unionDefaultGraph)).toBe(true);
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
