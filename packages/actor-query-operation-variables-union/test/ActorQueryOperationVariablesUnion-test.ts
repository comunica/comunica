import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesUnion } from '../lib/ActorQueryOperationVariablesUnion';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesUnion', () => {
  const context = new ActionContext();
  let actor: ActorQueryOperationVariablesUnion;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesUnion({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it('should test on unions', async() => {
    await expect(actor.test({ operation: AF.createUnion([]), context })).resolves.toPassTestVoid();
  });

  it('should certainly bind variables only every input binds certainly, to the term types of any', async() => {
    const operation = AF.createUnion([
      AF.createValues([ DF.variable('x'), DF.variable('y') ], [{ x: DF.namedNode('ex:a'), y: DF.namedNode('ex:b') }]),
      AF.createValues([ DF.variable('x') ], [{ x: DF.literal('a') }]),
    ]);
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
    ]});
  });
});
