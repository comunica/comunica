import { ActorQueryOperationVariablesValues } from '@comunica/actor-query-operation-variables-values';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { ActionContext } from '@comunica/core';
import { MediatorRace } from '@comunica/mediator-race';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesFilter } from '../lib/ActorQueryOperationVariablesFilter';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesFilter', () => {
  const context = new ActionContext();
  const input = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
    { x: DF.namedNode('ex:a'), y: DF.literal('b') },
    { x: DF.literal('a') },
  ]);
  const variable = (name: string): Algebra.TermExpression => AF.createTermExpression(DF.variable(name));
  const operator = (name: string, ...args: Algebra.Expression[]): Algebra.OperatorExpression =>
    AF.createOperatorExpression(name, args);
  let actor: ActorQueryOperationVariablesFilter;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    const mediatorQueryOperationVariables: MediatorQueryOperationVariables =
      new MediatorRace({ name: 'mediator', bus });
    actor = new ActorQueryOperationVariablesFilter({ name: 'actor', bus, mediatorQueryOperationVariables });
    new ActorQueryOperationVariablesValues({ name: 'values', bus });
  });

  const filter = (expression: Algebra.Expression): Promise<unknown> =>
    actor.run({ operation: AF.createFilter(input, expression), context });
  const term = (value: RDF.Term): Algebra.TermExpression => AF.createTermExpression(value);
  const x = { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]};
  const y = { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'Literal' ]};

  it('should test on filters', async() => {
    await expect(actor.test({ operation: AF.createFilter(input, variable('x')), context })).resolves.toPassTestVoid();
  });

  it.each([
    [ 'a term', variable('y') ],
    [ 'a term type test of no variable', operator('isliteral', operator('str', variable('y'))) ],
    [ 'an operator confining nothing', operator('=', variable('y'), term(DF.literal('b'))) ],
    [ 'a negation of no bound', operator('!', operator('isliteral', variable('y'))) ],
    [ 'a negation of a term', operator('!', variable('y')) ],
    [ 'a disjunction implying no variable in each', operator('||', variable('x'), operator('bound', variable('y'))) ],
  ])('should keep the variables of its input for %s', async(_, expression) => {
    await expect(filter(expression)).resolves.toEqual({ variables: [ x, y ]});
  });

  it('should certainly bind a bound variable', async() => {
    await expect(filter(operator('bound', variable('y')))).resolves
      .toEqual({ variables: [ x, { ...y, canBeUndef: false }]});
  });

  it('should certainly bind a variable to the term type a test confines it to', async() => {
    await expect(filter(operator('isiri', variable('x')))).resolves.toEqual({ variables: [
      { ...x, termTypes: [ 'NamedNode' ]},
      y,
    ]});
  });

  it('should certainly bind a variable to the term types of the term it is the same term as', async() => {
    const expression = operator('sameterm', term(DF.namedNode('ex:a')), variable('x'));
    await expect(filter(expression)).resolves.toEqual({ variables: [
      { ...x, termTypes: [ 'NamedNode' ]},
      y,
    ]});
  });

  it('should certainly bind the variables of any conjunct to the term types all of them confine them to', async() => {
    const expression = operator('&&', operator('bound', variable('x')), operator('isliteral', variable('x')), operator(
      'isliteral',
      variable('y'),
    ));
    await expect(filter(expression)).resolves.toEqual({ variables: [
      { ...x, termTypes: [ 'Literal' ]},
      { ...y, canBeUndef: false },
    ]});
  });

  it('should certainly bind the variables of all disjuncts to the term types any of them confines them to', async() => {
    const expression = operator('||', operator('isiri', variable('x')), operator(
      '&&',
      operator('sameterm', variable('x'), term(DF.namedNode('ex:a'))),
      operator('bound', variable('y')),
    ));
    await expect(filter(expression)).resolves.toEqual({ variables: [{ ...x, termTypes: [ 'NamedNode' ]}, y ]});
  });

  it('should never bind a variable it requires to be unbound', async() => {
    const expression = operator('&&', operator('!', operator('bound', variable('y'))), variable('x'));
    await expect(filter(expression)).resolves.toEqual({ variables: [ x, { ...y, termTypes: []}]});
  });
});
