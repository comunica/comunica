import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesJoin } from '../lib/ActorQueryOperationVariablesJoin';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesJoin', () => {
  const context = new ActionContext();
  const left = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
    { x: DF.namedNode('ex:a'), y: DF.namedNode('ex:b') },
    { x: DF.literal('a') },
  ]);
  const right = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
    { x: DF.namedNode('ex:a'), y: DF.literal('b') },
    { x: DF.namedNode('ex:b') },
  ]);
  let actor: ActorQueryOperationVariablesJoin;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesJoin({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it('should test on joins and BGPs', async() => {
    await expect(actor.test({ operation: AF.createJoin([ left, right ]), context })).resolves.toPassTestVoid();
    await expect(actor.test({ operation: AF.createBgp([]), context })).resolves.toPassTestVoid();
  });

  it('should certainly bind variables an input binds certainly, to the term types of all such inputs', async() => {
    await expect(actor.run({ operation: AF.createJoin([ left, right ]), context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'NamedNode', 'Literal' ]},
    ]});
  });

  it('should join the patterns of a BGP', async() => {
    await expect(actor.run({ operation: AF.createBgp([]), context })).resolves.toEqual({ variables: []});
  });
});
