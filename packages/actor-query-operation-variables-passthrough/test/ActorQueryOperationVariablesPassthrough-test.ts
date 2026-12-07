import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesPassthrough } from '../lib/ActorQueryOperationVariablesPassthrough';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesPassthrough', () => {
  const context = new ActionContext();
  const input = AF.createValues([ DF.variable('x') ], [{ x: DF.namedNode('ex:a') }]);
  let actor: ActorQueryOperationVariablesPassthrough;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesPassthrough({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it.each([
    AF.createDistinct(input),
    AF.createFrom(input, [], []),
    AF.createOrderBy(input, []),
    AF.createReduced(input),
    AF.createSlice(input, 0),
  ])('should test on and bind the variables of the input of $type', async(operation) => {
    await expect(actor.test({ operation, context })).resolves.toPassTestVoid();
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
    ]});
  });
});
