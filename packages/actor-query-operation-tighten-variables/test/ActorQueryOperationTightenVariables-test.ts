import { KEY_CONTEXT_ANALYSIS_CACHE } from '@comunica/bus-analyze-query-operation';
import { ActionContext, Bus } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { DataFactory } from 'rdf-data-factory';
import {
  ActorQueryOperationTightenVariables,
  KEY_CONTEXT_TIGHTENED_OPERATION,
} from '../lib/ActorQueryOperationTightenVariables';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationTightenVariables', () => {
  const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
  let context: IActionContext;
  let state: MetadataValidationState;
  let metadata: jest.Mock;
  let mediatorQueryOperation: any;
  let mediatorAnalyzeQueryOperation: any;
  let actor: ActorQueryOperationTightenVariables;

  beforeEach(() => {
    context = new ActionContext();
    state = new MetadataValidationState();
    metadata = jest.fn(async() => ({ state, variables: [
      { variable: DF.variable('s'), canBeUndef: true },
      { variable: DF.variable('o'), canBeUndef: true },
    ]}));
    mediatorQueryOperation = { mediate: jest.fn(async() => ({ type: 'bindings', metadata })) };
    mediatorAnalyzeQueryOperation = { mediate: jest.fn(async(action: object) => ({ ...action, value: [
      { variable: DF.variable('s'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
    ]})) };
    actor = new ActorQueryOperationTightenVariables({
      name: 'actor',
      bus: new Bus({ name: 'bus' }),
      mediatorQueryOperation,
      mediatorAnalyzeQueryOperation,
    });
  });

  it('should test on an operation it does not tighten yet', async() => {
    await expect(actor.test({ operation, context })).resolves.toPassTest({ httpRequests: Number.NEGATIVE_INFINITY });
  });

  it('should not test on the operation it tightens', async() => {
    await expect(actor.test({ operation, context: context.set(KEY_CONTEXT_TIGHTENED_OPERATION, operation) }))
      .resolves.toFailTest('Actor actor already tightens this operation');
  });

  it('should run the operation with a cache and marked as tightened', async() => {
    await actor.run({ operation, context });
    const { context: innerContext } = mediatorQueryOperation.mediate.mock.calls[0][0];
    expect(innerContext.get(KEY_CONTEXT_TIGHTENED_OPERATION)).toBe(operation);
    expect(innerContext.get(KEY_CONTEXT_ANALYSIS_CACHE)).toBeInstanceOf(Map);
  });

  it('should keep the cache of the query', async() => {
    const cache = new Map();
    await actor.run({ operation, context: context.set(KEY_CONTEXT_ANALYSIS_CACHE, cache) });
    expect(mediatorQueryOperation.mediate.mock.calls[0][0].context.get(KEY_CONTEXT_ANALYSIS_CACHE))
      .toBe(cache);
  });

  it('should tighten the variables of bindings and cache them until invalidated', async() => {
    const output: any = await actor.run({ operation, context });
    const expected = { state, variables: [
      { variable: DF.variable('s'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
      { variable: DF.variable('o'), canBeUndef: true },
    ]};
    await expect(output.metadata()).resolves.toEqual(expected);
    await expect(output.metadata()).resolves.toEqual(expected);
    expect(metadata).toHaveBeenCalledTimes(1);
    state.invalidate();
    await expect(output.metadata()).resolves.toEqual(expected);
    expect(metadata).toHaveBeenCalledTimes(2);
    expect(mediatorAnalyzeQueryOperation.mediate).toHaveBeenCalledTimes(1);
  });

  it('should leave outputs other than bindings', async() => {
    const output = { type: 'void', execute: jest.fn() };
    mediatorQueryOperation.mediate.mockResolvedValue(output);
    await expect(actor.run({ operation, context })).resolves.toBe(output);
  });
});
