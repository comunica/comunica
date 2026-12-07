import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesPattern } from '../lib/ActorQueryOperationVariablesPattern';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const RESOURCE = [ 'NamedNode', 'BlankNode' ];

describe('ActorQueryOperationVariablesPattern', () => {
  const context = new ActionContext();
  let actor: ActorQueryOperationVariablesPattern;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    actor = new ActorQueryOperationVariablesPattern({ name: 'actor', bus });
  });

  it('should test on patterns', async() => {
    const operation = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    await expect(actor.test({ operation, context })).resolves.toPassTestVoid();
  });

  it('should certainly bind each variable to the term types of its position', async() => {
    const operation = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g'));
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('s'), canBeUndef: false, termTypes: RESOURCE },
      { variable: DF.variable('p'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
      { variable: DF.variable('o'), canBeUndef: false },
      { variable: DF.variable('g'), canBeUndef: false, termTypes: RESOURCE },
    ]});
  });

  it('should bind a variable in several positions to the term types all of them admit', async() => {
    const operation = AF.createPattern(DF.variable('x'), DF.namedNode('ex:p'), DF.variable('x'));
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('x'), canBeUndef: false, termTypes: RESOURCE },
    ]});
  });

  it('should bind a variable in a triple term to the term types of its position within it', async() => {
    const operation = AF.createPattern(
      DF.namedNode('ex:s'),
      DF.namedNode('ex:p'),
      DF.quad(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o')),
    );
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('s'), canBeUndef: false, termTypes: RESOURCE },
      { variable: DF.variable('o'), canBeUndef: false },
    ]});
  });

  it('should bind a subject to any term type in symmetric RDF', async() => {
    const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'));
    await expect(actor.run({ operation, context: new ActionContext({
      [KeysInitQuery.rdfVariant.name]: 'symmetricRdf',
    }) })).resolves.toEqual({ variables: [
      { variable: DF.variable('s'), canBeUndef: false },
    ]});
  });

  it('should bind a graph to any term type in union default graph mode', async() => {
    const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.variable('g'));
    await expect(actor.run({ operation, context: new ActionContext({
      [KeysQueryOperation.unionDefaultGraph.name]: true,
    }) })).resolves.toEqual({ variables: [
      { variable: DF.variable('s'), canBeUndef: false, termTypes: RESOURCE },
      { variable: DF.variable('g'), canBeUndef: false },
    ]});
  });
});
