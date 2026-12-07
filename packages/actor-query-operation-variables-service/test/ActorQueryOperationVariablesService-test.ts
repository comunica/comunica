import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesService } from '../lib/ActorQueryOperationVariablesService';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesService', () => {
  const context = new ActionContext();
  const input = AF.createValues([ DF.variable('x'), DF.variable('service') ], [
    { x: DF.namedNode('ex:a'), service: DF.namedNode('ex:s') },
    { x: DF.namedNode('ex:a'), service: DF.literal('s') },
  ]);
  let actor: ActorQueryOperationVariablesService;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesService({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it('should test on services', async() => {
    await expect(actor.test({ operation: AF.createService(input, DF.namedNode('ex:s')), context }))
      .resolves.toPassTestVoid();
  });

  it('should bind the variables of its input', async() => {
    await expect(actor.run({ operation: AF.createService(input, DF.namedNode('ex:s')), context })).resolves
      .toEqual({ variables: [
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('service'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
      ]});
  });

  it('should bind a variable target to IRIs', async() => {
    await expect(actor.run({ operation: AF.createService(input, DF.variable('service')), context })).resolves
      .toEqual({ variables: [
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('service'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
      ]});
  });

  it('should possibly bind a variable target its input does not bind', async() => {
    await expect(actor.run({ operation: AF.createService(input, DF.variable('target')), context })).resolves
      .toEqual({ variables: [
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('service'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
        { variable: DF.variable('target'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
      ]});
  });

  it('should possibly bind every variable if silent', async() => {
    await expect(actor.run({ operation: AF.createService(input, DF.namedNode('ex:s'), true), context })).resolves
      .toEqual({ variables: [
        { variable: DF.variable('x'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('service'), canBeUndef: true, termTypes: [ 'NamedNode', 'Literal' ]},
      ]});
  });
});
