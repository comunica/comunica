import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesGroup } from '../lib/ActorQueryOperationVariablesGroup';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesGroup', () => {
  const context = new ActionContext();
  const input = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
    { x: DF.namedNode('ex:a'), y: DF.literal('b') },
    { x: DF.literal('a') },
  ]);
  const variable = (name: string): Algebra.TermExpression => AF.createTermExpression(DF.variable(name));
  let actor: ActorQueryOperationVariablesGroup;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesGroup({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  const aggregate = (target: string, aggregator: string): Algebra.BoundAggregate =>
    AF.createBoundAggregate(DF.variable(target), aggregator, variable('y'), false);

  it('should test on groups', async() => {
    await expect(actor.test({ operation: AF.createGroup(input, [], []), context })).resolves.toPassTestVoid();
  });

  it('should bind its keys as its input does, and never the keys its input does not bind', async() => {
    const operation = AF.createGroup(input, [ DF.variable('x'), DF.variable('z') ], []);
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
      { variable: DF.variable('z'), canBeUndef: true, termTypes: []},
    ]});
  });

  it('should certainly bind only the targets of counts, to the term types of each aggregate', async() => {
    const operation = AF.createGroup(input, [], [
      aggregate('count', 'count'),
      aggregate('max', 'max'),
      AF.createBoundNamedAggregate(DF.variable('named'), DF.namedNode('ex:aggregate'), [ variable('y') ], false),
    ]);
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('count'), canBeUndef: false, termTypes: [ 'Literal' ]},
      { variable: DF.variable('max'), canBeUndef: true, termTypes: [ 'Literal' ]},
      { variable: DF.variable('named'), canBeUndef: true },
    ]});
  });

  it('should let an aggregate override the key it writes', async() => {
    const operation = AF.createGroup(input, [ DF.variable('x') ], [ aggregate('x', 'count') ]);
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'Literal' ]},
    ]});
  });
});
