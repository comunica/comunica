import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesMinus } from '../lib/ActorQueryOperationVariablesMinus';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesMinus', () => {
  const context = new ActionContext();
  let actor: ActorQueryOperationVariablesMinus;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesMinus({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it('should test on minus', async() => {
    const operation = AF.createMinus(AF.createValues([], []), AF.createValues([], []));
    await expect(actor.test({ operation, context })).resolves.toPassTestVoid();
  });

  it('should bind the variables of its left input', async() => {
    const operation = AF.createMinus(
      AF.createValues([ DF.variable('x') ], [{ x: DF.namedNode('ex:a') }]),
      AF.createValues([ DF.variable('x'), DF.variable('y') ], [{ x: DF.literal('a'), y: DF.literal('b') }]),
    );
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
    ]});
  });
});
