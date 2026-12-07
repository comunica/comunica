import { ActionContext, Bus } from '@comunica/core';
import type { IQueryOperationResult } from '@comunica/types';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperation } from '..';

const DF = new DataFactory();

describe('ActorQueryOperation', () => {
  const bus = new Bus({ name: 'bus' });

  describe('The ActorQueryOperation module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperation).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperation constructor', () => {
      expect(new (<any> ActorQueryOperation)({ name: 'actor', bus }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperation objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperation)();
      }).toThrow(`Class constructor ActorQueryOperation cannot be invoked without 'new'`);
    });
  });

  describe('tightenMetadataVariables', () => {
    const context = new ActionContext();
    const operation = <any> { type: 'op' };
    const state = {};
    let metadata: jest.Mock;
    let mediatorQueryOperationVariables: any;

    beforeEach(() => {
      metadata = jest.fn().mockResolvedValue({ state, variables: [
        { variable: DF.variable('x'), canBeUndef: true },
        { variable: DF.variable('y'), canBeUndef: true },
      ]});
      const variables = [{ variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]}];
      const actor = { runObservable: jest.fn().mockResolvedValue({ variables }) };
      mediatorQueryOperationVariables = { mediateActor: jest.fn().mockResolvedValue({
        isPassed: () => true,
        get: () => actor,
        getSideData: () => undefined,
      }) };
    });

    it('should leave the metadata without a variables mediator', () => {
      const actor = new (<any> ActorQueryOperation)({ name: 'actor', bus });
      const output: IQueryOperationResult = <any> { type: 'bindings', metadata };
      actor.tightenMetadataVariables(operation, context, output);
      expect(output).toEqual({ type: 'bindings', metadata });
    });

    it('should leave the metadata of outputs other than bindings', () => {
      const actor = new (<any> ActorQueryOperation)({ name: 'actor', bus, mediatorQueryOperationVariables });
      const output: IQueryOperationResult = <any> { type: 'quads', metadata };
      actor.tightenMetadataVariables(operation, context, output);
      expect(output).toEqual({ type: 'quads', metadata });
    });

    it('should tighten the variables in the metadata of bindings with those of the operation', async() => {
      const actor = new (<any> ActorQueryOperation)({ name: 'actor', bus, mediatorQueryOperationVariables });
      const output: any = { type: 'bindings', metadata };
      actor.tightenMetadataVariables(operation, context, output);
      const expected = { state, variables: [
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('y'), canBeUndef: true },
      ]};
      await expect(output.metadata()).resolves.toEqual(expected);
      await expect(output.metadata()).resolves.toEqual(expected);
      expect(metadata).toHaveBeenCalledTimes(2);
      expect(mediatorQueryOperationVariables.mediateActor).toHaveBeenCalledTimes(1);
      expect(mediatorQueryOperationVariables.mediateActor).toHaveBeenCalledWith({ operation, context });
    });
  });
});
