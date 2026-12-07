import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesProject } from '../lib/ActorQueryOperationVariablesProject';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesProject', () => {
  const context = new ActionContext();
  let actor: ActorQueryOperationVariablesProject;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesProject({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it('should test on projections', async() => {
    await expect(actor.test({ operation: AF.createProject(AF.createValues([], []), []), context }))
      .resolves.toPassTestVoid();
  });

  it('should keep the projected variables of its input, and never bind the others', async() => {
    const operation = AF.createProject(
      AF.createValues([ DF.variable('x'), DF.variable('y') ], [{ x: DF.namedNode('ex:a'), y: DF.literal('b') }]),
      [ DF.variable('y'), DF.variable('z') ],
    );
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('y'), canBeUndef: false, termTypes: [ 'Literal' ]},
      { variable: DF.variable('z'), canBeUndef: true, termTypes: []},
    ]});
  });
});
