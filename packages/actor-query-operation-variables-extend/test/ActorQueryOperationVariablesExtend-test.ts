import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesExtend } from '../lib/ActorQueryOperationVariablesExtend';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesExtend', () => {
  const context = new ActionContext();
  const input = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
    { x: DF.namedNode('ex:a'), y: DF.literal('b') },
    { x: DF.literal('a') },
  ]);
  const variable = (name: string): Algebra.TermExpression => AF.createTermExpression(DF.variable(name));
  const operator = (name: string, ...args: Algebra.Expression[]): Algebra.OperatorExpression =>
    AF.createOperatorExpression(name, args);
  let actor: ActorQueryOperationVariablesExtend;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesExtend({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  it('should test on extends', async() => {
    await expect(actor.test({ operation: AF.createExtend(input, DF.variable('z'), variable('x')), context }))
      .resolves.toPassTestVoid();
  });

  it('should certainly bind its target to an expression that certainly evaluates', async() => {
    await expect(actor.run({ operation: AF.createExtend(input, DF.variable('z'), variable('x')), context }))
      .resolves.toEqual({ variables: [
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
        { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'Literal' ]},
        { variable: DF.variable('z'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
      ]});
  });

  it('should possibly bind its target to an expression that may fail', async() => {
    const operation = AF.createExtend(input, DF.variable('z'), operator('str', variable('x')));
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'Literal' ]},
      { variable: DF.variable('z'), canBeUndef: true, termTypes: [ 'Literal' ]},
    ]});
  });

  it('should replace a target its input binds already', async() => {
    const operation = AF.createExtend(input, DF.variable('x'), AF.createTermExpression(DF.namedNode('ex:a')));
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'Literal' ]},
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
    ]});
  });
});
