import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import type { IQueryOperationProperty } from '../lib';
import { analyzeQueryOperation } from '../lib';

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

    it('should compute the value on each call', async() => {
      await analyzeQueryOperation(mediator, property, operation, context);
      await analyzeQueryOperation(mediator, property, operation, context);
      expect(mediator.mediate).toHaveBeenCalledTimes(2);
    });

    it('should compute the value of an operation delegated to a source in the context of that source', async() => {
      const delegatedOperation = delegated(new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true }));
      await analyzeQueryOperation(mediator, property, delegatedOperation, context);
      expect(mediator.mediate.mock.calls[0][0].context.get(KeysQueryOperation.unionDefaultGraph)).toBe(true);
    });

    it('should compute the value of an operation delegated to a source without a context as is', async() => {
      const delegatedOperation = assignOperationSource(operation, <IQuerySourceWrapper> <unknown> {
        source: { referenceValue: 'ex:source' },
      });
      await analyzeQueryOperation(mediator, property, delegatedOperation, context);
      expect(mediator.mediate.mock.calls[0][0].context).toBe(context);
    });
  });
});
