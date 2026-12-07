import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesLeftJoin } from '../lib/ActorQueryOperationVariablesLeftJoin';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesLeftJoin', () => {
  const context = new ActionContext();
  let actor: ActorQueryOperationVariablesLeftJoin;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesLeftJoin({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it('should test on left joins', async() => {
    const operation = AF.createLeftJoin(AF.createValues([], []), AF.createValues([], []));
    await expect(actor.test({ operation, context })).resolves.toPassTestVoid();
  });

  it('should keep what the left input binds certainly, and possibly bind any other variable', async() => {
    const operation = AF.createLeftJoin(
      AF.createValues([ DF.variable('x'), DF.variable('y') ], [
        { x: DF.namedNode('ex:a'), y: DF.namedNode('ex:b') },
        { x: DF.namedNode('ex:a') },
      ]),
      AF.createValues([ DF.variable('x'), DF.variable('y'), DF.variable('z') ], [
        { x: DF.literal('a'), y: DF.literal('b'), z: DF.namedNode('ex:c') },
      ]),
    );
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'NamedNode', 'Literal' ]},
      { variable: DF.variable('z'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
    ]});
  });
});
