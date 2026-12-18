import type { MediatorAnalyzeQueryOperation } from '@comunica/bus-analyze-query-operation';
import {
  analyzeQueryOperation,
  BusAnalyzeQueryOperation,
  PROPERTY_VARIABLES,
} from '@comunica/bus-analyze-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import { MediatorRanked } from '@comunica/mediator-ranked';
import type { IActionContext, IQuerySourceWrapper, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { ActorAnalyzeQueryOperationVariables } from '../lib/ActorAnalyzeQueryOperationVariables';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const RESOURCE = [ 'NamedNode', 'BlankNode' ];

describe('ActorAnalyzeQueryOperationVariables', () => {
  const context = new ActionContext();
  const input = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
    { x: DF.namedNode('ex:a'), y: DF.literal('b') },
    { x: DF.literal('a') },
  ]);
  const x = { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]};
  const y = { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'Literal' ]};
  const variable = (name: string): Algebra.TermExpression => AF.createTermExpression(DF.variable(name));
  const term = (value: RDF.Term): Algebra.TermExpression => AF.createTermExpression(value);
  const operator = (name: string, ...args: Algebra.Expression[]): Algebra.OperatorExpression =>
    AF.createOperatorExpression(name, args);
  let mediator: MediatorAnalyzeQueryOperation;
  let actor: ActorAnalyzeQueryOperationVariables;

  beforeEach(() => {
    const bus = new BusAnalyzeQueryOperation({ name: 'bus' });
    mediator = new MediatorRanked({ name: 'mediator', bus });
    actor = new ActorAnalyzeQueryOperationVariables({
      name: 'actor',
      bus,
      mediatorAnalyzeQueryOperation: mediator,
      priority: 0,
    });
  });

  function variablesOf(operation: Algebra.Operation, actionContext: IActionContext = context):
  Promise<MetadataVariable[]> {
    return analyzeQueryOperation(mediator, PROPERTY_VARIABLES, operation, actionContext);
  }

  it('should take the variables given for inputs instead of analyzing them', async() => {
    const given = [{ variable: DF.variable('x'), canBeUndef: false }];
    await expect(analyzeQueryOperation(mediator, PROPERTY_VARIABLES, AF.createDistinct(input), context, new Map([
      [ input, given ],
    ]))).resolves.toBe(given);
  });

  it('should be ranked for the SPARQL operation types', () => {
    expect(actor.property).toBe(PROPERTY_VARIABLES);
    expect([ ...actor.operationTypes! ].sort()).toEqual([
      'bgp',
      'distinct',
      'extend',
      'filter',
      'from',
      'graph',
      'group',
      'join',
      'leftjoin',
      'minus',
      'orderby',
      'path',
      'pattern',
      'project',
      'reduced',
      'service',
      'slice',
      'union',
      'values',
    ]);
  });

  it('should possibly bind the variables of inputs of other types', async() => {
    const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
    const unknown = <Algebra.Operation> <unknown> { type: 'unknown', input: pattern };
    await expect(variablesOf(AF.createDistinct(unknown))).resolves.toEqual([
      { variable: DF.variable('o'), canBeUndef: true },
      { variable: DF.variable('s'), canBeUndef: true },
    ]);
  });

  describe('for patterns', () => {
    it('should certainly bind each variable to the term types of its position', async() => {
      const operation = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g'));
      await expect(variablesOf(operation)).resolves.toEqual([
        { variable: DF.variable('s'), canBeUndef: false, termTypes: RESOURCE },
        { variable: DF.variable('p'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('o'), canBeUndef: false },
        { variable: DF.variable('g'), canBeUndef: false, termTypes: RESOURCE },
      ]);
    });

    it('should bind a variable in several positions to the term types all of them admit', async() => {
      const operation = AF.createPattern(DF.variable('x'), DF.namedNode('ex:p'), DF.variable('x'));
      await expect(variablesOf(operation)).resolves.toEqual([
        { variable: DF.variable('x'), canBeUndef: false, termTypes: RESOURCE },
      ]);
    });

    it('should bind a variable in a triple term to the term types of its position within it', async() => {
      const operation = AF.createPattern(
        DF.namedNode('ex:s'),
        DF.namedNode('ex:p'),
        DF.quad(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o')),
      );
      await expect(variablesOf(operation)).resolves.toEqual([
        { variable: DF.variable('s'), canBeUndef: false, termTypes: RESOURCE },
        { variable: DF.variable('o'), canBeUndef: false },
      ]);
    });

    it('should bind a subject to any term type in symmetric RDF', async() => {
      const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'));
      await expect(variablesOf(operation, new ActionContext({ [KeysInitQuery.rdfVariant.name]: 'symmetricRdf' })))
        .resolves.toEqual([{ variable: DF.variable('s'), canBeUndef: false }]);
    });
    it('should bind a graph to graph names in union default graph mode too', async() => {
      const operation = AF
        .createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.variable('g'));
      await expect(variablesOf(operation, new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true })))
        .resolves.toEqual([
          { variable: DF.variable('s'), canBeUndef: false, termTypes: RESOURCE },
          { variable: DF.variable('g'), canBeUndef: false, termTypes: RESOURCE },
        ]);
    });
  });

  describe('for paths', () => {
    const predicate = AF.createZeroOrMorePath(AF.createLink(DF.namedNode('ex:p')));
    const operation = AF.createPath(DF.variable('s'), predicate, DF.variable('o'), DF.variable('g'));

    it('should certainly bind its variables, the graph to the term types of graph names', async() => {
      await expect(variablesOf(operation)).resolves.toEqual([
        { variable: DF.variable('s'), canBeUndef: false },
        { variable: DF.variable('o'), canBeUndef: false },
        { variable: DF.variable('g'), canBeUndef: false, termTypes: RESOURCE },
      ]);
    });
    it('should certainly bind the graph to graph names in union default graph mode too', async() => {
      await expect(variablesOf(operation, new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true })))
        .resolves.toEqual([
          { variable: DF.variable('s'), canBeUndef: false },
          { variable: DF.variable('o'), canBeUndef: false },
          { variable: DF.variable('g'), canBeUndef: false, termTypes: RESOURCE },
        ]);
    });
  });

  describe('for graphs', () => {
    const graphInput = AF.createValues([ DF.variable('g'), DF.variable('h') ], [
      { g: DF.namedNode('ex:g'), h: DF.namedNode('ex:h') },
      { g: DF.literal('g') },
    ]);

    it('should bind the variables of its input for a named graph', async() => {
      await expect(variablesOf(AF.createGraph(graphInput, DF.namedNode('ex:g')))).resolves.toEqual([
        { variable: DF.variable('g'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
        { variable: DF.variable('h'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
      ]);
    });

    it('should narrow a graph variable its input binds certainly to the term types of graph names', async() => {
      await expect(variablesOf(AF.createGraph(graphInput, DF.variable('g')))).resolves.toEqual([
        { variable: DF.variable('g'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('h'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
      ]);
    });

    it('should certainly bind a graph variable its input may leave unbound to any graph name', async() => {
      await expect(variablesOf(AF.createGraph(graphInput, DF.variable('h')))).resolves.toEqual([
        { variable: DF.variable('g'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
        { variable: DF.variable('h'), canBeUndef: false, termTypes: RESOURCE },
      ]);
    });

    it('should certainly bind a graph variable to graph names in union default graph mode too', async() => {
      const unionDefaultGraph = new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true });
      await expect(variablesOf(AF.createGraph(graphInput, DF.variable('x')), unionDefaultGraph)).resolves.toEqual([
        { variable: DF.variable('g'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
        { variable: DF.variable('h'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('x'), canBeUndef: false, termTypes: RESOURCE },
      ]);
    });

    it('should certainly bind a graph variable its input does not bind to any graph name', async() => {
      await expect(variablesOf(AF.createGraph(graphInput, DF.variable('x')))).resolves.toEqual([
        { variable: DF.variable('g'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
        { variable: DF.variable('h'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('x'), canBeUndef: false, termTypes: RESOURCE },
      ]);
    });
  });

  describe('for values', () => {
    it('should bind each variable to the term types of its values, certainly if every row binds it', async() => {
      const operation = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
        { x: DF.namedNode('ex:a') },
        { x: DF.literal('b'), y: DF.namedNode('ex:c') },
      ]);
      await expect(variablesOf(operation)).resolves.toEqual([
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
        { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
      ]);
    });

    it('should bind a variable without values to no term types', async() => {
      await expect(variablesOf(AF.createValues([ DF.variable('x') ], [{}]))).resolves.toEqual([
        { variable: DF.variable('x'), canBeUndef: true, termTypes: []},
      ]);
    });

    it('should not take inherited keys of a row for values', async() => {
      const operation = AF.createValues([ DF.variable('x'), DF.variable('constructor') ], [
        { x: DF.namedNode('ex:a') },
        { x: DF.namedNode('ex:b') },
      ]);
      await expect(variablesOf(operation)).resolves.toEqual([
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('constructor'), canBeUndef: true, termTypes: []},
      ]);
    });
  });

  describe('for joins', () => {
    it('should certainly bind variables an input binds certainly, to the term types of all such inputs', async() => {
      const right = AF.createValues([ DF.variable('x'), DF.variable('y') ], [
        { x: DF.namedNode('ex:a'), y: DF.literal('b') },
        { x: DF.namedNode('ex:b') },
      ]);
      await expect(variablesOf(AF.createJoin([ input, right ]))).resolves.toEqual([
        { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
        { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'Literal' ]},
      ]);
    });

    it('should join the patterns of a BGP', async() => {
      await expect(variablesOf(AF.createBgp([]))).resolves.toEqual([]);
    });
  });

  it('should certainly bind variables every input of a union binds certainly, to the term types of any', async() => {
    const operation = AF.createUnion([
      AF.createValues([ DF.variable('x'), DF.variable('y') ], [{ x: DF.namedNode('ex:a'), y: DF.namedNode('ex:b') }]),
      AF.createValues([ DF.variable('x') ], [{ x: DF.literal('a') }]),
    ]);
    await expect(variablesOf(operation)).resolves.toEqual([
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]},
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
    ]);
  });

  it('should bind the variables of the left input of a minus', async() => {
    const operation = AF.createMinus(
      AF.createValues([ DF.variable('x') ], [{ x: DF.namedNode('ex:a') }]),
      AF.createValues([ DF.variable('x'), DF.variable('y') ], [{ x: DF.literal('a'), y: DF.literal('b') }]),
    );
    await expect(variablesOf(operation)).resolves.toEqual([
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
    ]);
  });

  it('should keep what the left input of a left join binds certainly, and possibly bind any other', async() => {
    const operation = AF.createLeftJoin(
      AF.createValues([ DF.variable('x'), DF.variable('y') ], [
        { x: DF.namedNode('ex:a'), y: DF.namedNode('ex:b') },
        { x: DF.namedNode('ex:a') },
      ]),
      AF.createValues([ DF.variable('x'), DF.variable('y'), DF.variable('z') ], [
        { x: DF.literal('a'), y: DF.literal('b'), z: DF.namedNode('ex:c') },
      ]),
    );
    await expect(variablesOf(operation)).resolves.toEqual([
      { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
      { variable: DF.variable('y'), canBeUndef: true, termTypes: [ 'NamedNode', 'Literal' ]},
      { variable: DF.variable('z'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
    ]);
  });

  it('should keep the projected variables of its input, and never bind the others', async() => {
    await expect(variablesOf(AF.createProject(input, [ DF.variable('y'), DF.variable('z') ]))).resolves.toEqual([
      y,
      { variable: DF.variable('z'), canBeUndef: true, termTypes: []},
    ]);
  });

  it.each([
    AF.createDistinct(input),
    AF.createFrom(input, [], []),
    AF.createOrderBy(input, []),
    AF.createReduced(input),
    AF.createSlice(input, 0),
  ])('should bind the variables of the input of $type', async(operation) => {
    await expect(variablesOf(operation)).resolves.toEqual([ x, y ]);
  });

  describe('for groups', () => {
    const aggregate = (target: string, aggregator: string): Algebra.BoundAggregate =>
      AF.createBoundAggregate(DF.variable(target), aggregator, variable('y'), false);

    it('should bind its keys as its input does, and never the keys its input does not bind', async() => {
      await expect(variablesOf(AF.createGroup(input, [ DF.variable('x'), DF.variable('z') ], []))).resolves.toEqual([
        x,
        { variable: DF.variable('z'), canBeUndef: true, termTypes: []},
      ]);
    });

    it('should certainly bind only the targets of counts, to the term types of each aggregate', async() => {
      const operation = AF.createGroup(input, [], [
        aggregate('count', 'count'),
        AF.createBoundAggregate(DF.variable('countError'), 'count', operator('/', variable('y'), variable('x')), false),
        aggregate('max', 'max'),
        AF.createBoundNamedAggregate(DF.variable('named'), DF.namedNode('ex:aggregate'), [ variable('y') ], false),
      ]);
      await expect(variablesOf(operation)).resolves.toEqual([
        { variable: DF.variable('count'), canBeUndef: false, termTypes: [ 'Literal' ]},
        { variable: DF.variable('countError'), canBeUndef: false, termTypes: [ 'Literal' ]},
        { variable: DF.variable('max'), canBeUndef: true, termTypes: [ 'Literal' ]},
        { variable: DF.variable('named'), canBeUndef: true },
      ]);
    });

    it('should let an aggregate override the key it writes', async() => {
      await expect(variablesOf(AF.createGroup(input, [ DF.variable('x') ], [ aggregate('x', 'count') ]))).resolves
        .toEqual([{ variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'Literal' ]}]);
    });
  });

  describe('for extends', () => {
    it('should certainly bind its target to an expression that certainly evaluates', async() => {
      await expect(variablesOf(AF.createExtend(input, DF.variable('z'), variable('x')))).resolves.toEqual([
        x,
        y,
        { ...x, variable: DF.variable('z') },
      ]);
    });

    it('should possibly bind its target to an expression that may fail', async() => {
      await expect(variablesOf(AF.createExtend(input, DF.variable('z'), operator('str', variable('x'))))).resolves
        .toEqual([ x, y, { variable: DF.variable('z'), canBeUndef: true, termTypes: [ 'Literal' ]}]);
    });

    it('should replace a target its input binds already', async() => {
      await expect(variablesOf(AF.createExtend(input, DF.variable('x'), term(DF.namedNode('ex:a'))))).resolves
        .toEqual([{ variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]}, y ]);
    });
  });

  describe('for services', () => {
    const serviceInput = AF.createValues([ DF.variable('x'), DF.variable('service') ], [
      { x: DF.namedNode('ex:a'), service: DF.namedNode('ex:s') },
      { x: DF.namedNode('ex:a'), service: DF.literal('s') },
    ]);
    const serviceX = { variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'NamedNode' ]};
    const service = { variable: DF.variable('service'), canBeUndef: false, termTypes: [ 'NamedNode', 'Literal' ]};

    it('should bind the variables of its input', async() => {
      await expect(variablesOf(AF.createService(serviceInput, DF.namedNode('ex:s')))).resolves
        .toEqual([ serviceX, service ]);
    });

    it('should bind a variable target to IRIs', async() => {
      await expect(variablesOf(AF.createService(serviceInput, DF.variable('service')))).resolves
        .toEqual([ serviceX, { ...service, termTypes: [ 'NamedNode' ]}]);
    });

    it('should possibly bind a variable target its input does not bind', async() => {
      await expect(variablesOf(AF.createService(serviceInput, DF.variable('target')))).resolves.toEqual([
        serviceX,
        service,
        { variable: DF.variable('target'), canBeUndef: true, termTypes: [ 'NamedNode' ]},
      ]);
    });

    describe('with custom SERVICE executors', () => {
      const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
      const unknown = [
        { variable: DF.variable('o'), canBeUndef: true },
        { variable: DF.variable('s'), canBeUndef: true },
      ];
      const executors = new ActionContext({
        [KeysInitQuery.serviceExecutors.name]: { 'ex:exec': { execute: async() => []}},
      });

      it('should possibly bind every variable for a target with an executor', async() => {
        await expect(variablesOf(AF.createService(pattern, DF.namedNode('ex:exec')), executors))
          .resolves.toEqual(unknown);
      });

      it('should possibly bind every variable for a variable target', async() => {
        await expect(variablesOf(AF.createService(pattern, DF.variable('t')), executors)).resolves.toEqual([
          { variable: DF.variable('t'), canBeUndef: true },
          ...unknown,
        ]);
      });

      it('should possibly bind every variable with an executor creator', async() => {
        const creator = new ActionContext({
          [KeysInitQuery.serviceExecutorCreator.name]: () => undefined,
          [KeysInitQuery.dataFactory.name]: DF,
        });
        await expect(variablesOf(AF.createService(pattern, DF.namedNode('ex:other')), creator))
          .resolves.toEqual(unknown);
      });

      it('should analyze a target without an executor as usual', async() => {
        await expect(variablesOf(AF.createService(pattern, DF.namedNode('ex:other')), executors))
          .resolves.toEqual(await variablesOf(pattern));
      });
    });

    it('should possibly bind every variable if silent', async() => {
      await expect(variablesOf(AF.createService(serviceInput, DF.namedNode('ex:s'), true))).resolves.toEqual([
        { ...serviceX, canBeUndef: true },
        { ...service, canBeUndef: true },
      ]);
    });

    it('should possibly bind every variable of an operation delegated to a silent source', async() => {
      const delegated = assignOperationSource(serviceInput, <IQuerySourceWrapper> <unknown> {
        source: { referenceValue: 'ex:s' },
        context: new ActionContext({ [KeysQueryOperation.silent.name]: true }),
      });
      await expect(variablesOf(delegated)).resolves.toEqual([
        { ...serviceX, canBeUndef: true },
        { ...service, canBeUndef: true },
      ]);
    });
  });

  it('should possibly bind every variable of an operation delegated to a source yielding any bindings', async() => {
    const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
    const delegated = assignOperationSource(pattern, <IQuerySourceWrapper> <unknown> {
      source: { referenceValue: 'ex:service' },
      context: new ActionContext({ [KeysQueryOperation.unconstrainedBindings.name]: true }),
    });
    await expect(variablesOf(delegated)).resolves.toEqual([
      { variable: DF.variable('o'), canBeUndef: true },
      { variable: DF.variable('s'), canBeUndef: true },
    ]);
  });

  describe('for filters', () => {
    const filter = (expression: Algebra.Expression): Promise<MetadataVariable[]> =>
      variablesOf(AF.createFilter(input, expression));

    it.each([
      [ 'a term', variable('y') ],
      [ 'a term type test of no variable', operator('isliteral', operator('str', variable('y'))) ],
      [ 'an operator confining nothing', operator('=', variable('y'), term(DF.literal('b'))) ],
      [ 'a negation of no bound', operator('!', operator('isliteral', variable('y'))) ],
      [ 'a negation of a term', operator('!', variable('y')) ],
      [ 'a disjunction implying no variable in each', operator('||', variable('x'), operator('bound', variable('y'))) ],
      [ 'a sameTerm of one argument', operator('sameterm', variable('y')) ],
    ])('should keep the variables of its input for %s', async(_, expression) => {
      await expect(filter(expression)).resolves.toEqual([ x, y ]);
    });

    it('should certainly bind a bound variable', async() => {
      await expect(filter(operator('bound', variable('y')))).resolves.toEqual([ x, { ...y, canBeUndef: false }]);
    });

    it('should certainly bind a variable to the term type a test confines it to', async() => {
      await expect(filter(operator('isiri', variable('x')))).resolves
        .toEqual([{ ...x, termTypes: [ 'NamedNode' ]}, y ]);
    });

    it('should certainly bind a variable to the term types of the term it is the same term as', async() => {
      await expect(filter(operator('sameterm', term(DF.namedNode('ex:a')), variable('x')))).resolves
        .toEqual([{ ...x, termTypes: [ 'NamedNode' ]}, y ]);
    });

    it('should certainly bind the variables of any conjunct to the term types all of them confine them to', async() => {
      const expression = operator(
        '&&',
        operator('bound', variable('x')),
        operator('isliteral', variable('x')),
        operator('isliteral', variable('y')),
      );
      await expect(filter(expression)).resolves.toEqual([
        { ...x, termTypes: [ 'Literal' ]},
        { ...y, canBeUndef: false },
      ]);
    });

    it('should certainly bind the variables of all disjuncts to the term types any of them allows', async() => {
      const expression = operator('||', operator('isiri', variable('x')), operator(
        '&&',
        operator('sameterm', variable('x'), term(DF.namedNode('ex:a'))),
        operator('bound', variable('y')),
      ));
      await expect(filter(expression)).resolves.toEqual([{ ...x, termTypes: [ 'NamedNode' ]}, y ]);
    });

    it('should never bind a variable it requires to be unbound', async() => {
      const expression = operator('&&', operator('!', operator('bound', variable('y'))), variable('x'));
      await expect(filter(expression)).resolves.toEqual([ x, { ...y, termTypes: []}]);
    });
  });
});
