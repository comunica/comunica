import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesValues } from '../lib/ActorQueryOperationVariablesValues';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesValues', () => {
  const context = new ActionContext();
  let actor: ActorQueryOperationVariablesValues;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    actor = new ActorQueryOperationVariablesValues({ name: 'actor', bus });
  });

  it('should test on values', async() => {
    await expect(actor.test({ operation: AF.createValues([], []), context })).resolves.toPassTestVoid();
  });

  it('should bind each variable to the term types of its values, certainly if no row leaves it undefined', async() => {
    const operation = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
      { x: DF.namedNode('ex:a') },
      { x: DF.literal('b'), y: DF.namedNode('ex:c') },
    ]);
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
    ]});
  });

  it('should bind a variable without values to no term types', async() => {
    const operation = AF.createValues([ DF.variable('x') ], [{}]);
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: true, termTypes: []},
    ]});
  });

  it('should not take inherited keys of a row for values', async() => {
    const operation = AF.createValues([ DF.variable('x'), DF.variable('constructor') ], [
      { x: DF.namedNode('ex:a') },
      { x: DF.namedNode('ex:b') },
    ]);
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
      { variable: DF.variable('constructor'), canBeUndef: true, termTypes: []},
    ]});
  });
});
