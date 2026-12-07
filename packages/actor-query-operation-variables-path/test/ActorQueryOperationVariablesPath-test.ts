import { BusQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationVariablesPath } from '../lib/ActorQueryOperationVariablesPath';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ActorQueryOperationVariablesPath', () => {
  const context = new ActionContext();
  const predicate = AF.createZeroOrMorePath(AF.createLink(DF.namedNode('ex:p')));
  let actor: ActorQueryOperationVariablesPath;

  beforeEach(() => {
    const bus = new BusQueryOperationVariables({ name: 'bus' });
    actor = new ActorQueryOperationVariablesPath({ name: 'actor', bus });
  });

  it('should test on paths', async() => {
    const operation = AF.createPath(DF.variable('s'), predicate, DF.variable('o'));
    await expect(actor.test({ operation, context })).resolves.toPassTestVoid();
  });

  it('should certainly bind its variables, the graph to the term types of graph names', async() => {
    const operation = AF.createPath(DF.variable('s'), predicate, DF.variable('o'), DF.variable('g'));
    await expect(actor.run({ operation, context })).resolves.toEqual({ variables: [
      { variable: DF.variable('s'), canBeUndef: false },
      { variable: DF.variable('o'), canBeUndef: false },
      { variable: DF.variable('g'), canBeUndef: false, termTypes: [ 'NamedNode', 'BlankNode' ]},
    ]});
  });

  it('should certainly bind the graph to any term type in union default graph mode', async() => {
    const operation = AF.createPath(DF.variable('s'), predicate, DF.variable('o'), DF.variable('g'));
    await expect(actor.run({ operation, context: new ActionContext({
      [KeysQueryOperation.unionDefaultGraph.name]: true,
    }) })).resolves.toEqual({ variables: [
      { variable: DF.variable('s'), canBeUndef: false },
      { variable: DF.variable('o'), canBeUndef: false },
      { variable: DF.variable('g'), canBeUndef: false },
    ]});
  });
});
