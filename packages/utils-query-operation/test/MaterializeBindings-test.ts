import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { makeNamedAggregate } from '@comunica/utils-jest';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { materializeOperation, materializeTerm } from '../lib/MaterializeBindings';

const DF = new DataFactory();
const AF = new AlgebraFactory();
const BF = new BindingsFactory(DF);

const termNamedNode = DF.namedNode('a');
const termLiteral = DF.literal('b');
const termVariableA = DF.variable('a');
const termVariableB = DF.variable('b');
const termVariableC = DF.blankNode('c');
const termVariableD = DF.variable('d');
const termDefaultGraph = DF.defaultGraph();

const valueA = DF.literal('A');
const valueB = DF.literal('B');
const valueC = DF.literal('C');

const bindingsEmpty = BF.bindings();
const bindingsA = BF.bindings([
  [ DF.variable('a'), DF.literal('A') ],
]);
const bindingsC = BF.bindings([
  [ DF.variable('c'), DF.literal('C') ],
]);
const bindingsAC = BF.bindings([
  [ DF.variable('a'), valueA ],
  [ DF.variable('c'), valueC ],
]);
const bindingsAB = BF.bindings([
  [ DF.variable('a'), valueA ],
  [ DF.variable('b'), valueB ],
]);

const valuesBindingsA: Record<string, RDF.Literal | RDF.NamedNode> = {};
valuesBindingsA[termVariableA.value] = <RDF.Literal> bindingsA.get(termVariableA);
const valuesBindingsB: Record<string, RDF.Literal | RDF.NamedNode> = {};
valuesBindingsB[termVariableB.value] = <RDF.Literal> bindingsAB.get(termVariableB);

describe('materializeTerm', () => {
  it('should not materialize a named node with empty bindings', () => {
    expect(materializeTerm(termNamedNode, bindingsEmpty))
      .toEqual(termNamedNode);
  });

  it('should not materialize a named node with bindings for a', () => {
    expect(materializeTerm(termNamedNode, bindingsA))
      .toEqual(termNamedNode);
  });

  it('should not materialize a named node with bindings for c', () => {
    expect(materializeTerm(termNamedNode, bindingsC))
      .toEqual(termNamedNode);
  });

  it('should not materialize a named node with bindings for a and c', () => {
    expect(materializeTerm(termNamedNode, bindingsAC))
      .toEqual(termNamedNode);
  });

  it('should not materialize a literal with empty bindings', () => {
    expect(materializeTerm(termLiteral, bindingsEmpty))
      .toEqual(termLiteral);
  });

  it('should not materialize a literal with bindings for a', () => {
    expect(materializeTerm(termLiteral, bindingsA))
      .toEqual(termLiteral);
  });

  it('should not materialize a literal with bindings for c', () => {
    expect(materializeTerm(termLiteral, bindingsC))
      .toEqual(termLiteral);
  });

  it('should not materialize a literal with bindings for a and c', () => {
    expect(materializeTerm(termLiteral, bindingsAC))
      .toEqual(termLiteral);
  });

  it('should not materialize a variable with empty bindings', () => {
    expect(materializeTerm(termVariableC, bindingsEmpty))
      .toEqual(termVariableC);
  });

  it('should not materialize a variable with bindings for a', () => {
    expect(materializeTerm(termVariableC, bindingsA))
      .toEqual(termVariableC);
  });

  it('should not materialize a blank node with bindings for c', () => {
    expect(materializeTerm(termVariableC, bindingsC))
      .toEqual(termVariableC);
  });

  it('should not materialize a blank node with bindings for a and c', () => {
    expect(materializeTerm(termVariableC, bindingsAC))
      .toEqual(termVariableC);
  });

  it('should not materialize a default graph with empty bindings', () => {
    expect(materializeTerm(termDefaultGraph, bindingsEmpty))
      .toEqual(termDefaultGraph);
  });

  it('should not materialize a default graph with bindings for a', () => {
    expect(materializeTerm(termDefaultGraph, bindingsA))
      .toEqual(termDefaultGraph);
  });

  it('should not materialize a default graph with bindings for c', () => {
    expect(materializeTerm(termDefaultGraph, bindingsC))
      .toEqual(termDefaultGraph);
  });

  it('should not materialize a default graph with bindings for a and c', () => {
    expect(materializeTerm(termDefaultGraph, bindingsAC))
      .toEqual(termDefaultGraph);
  });

  it('should not materialize a quoted triple without variables', () => {
    expect(materializeTerm(DF.quad(
      termNamedNode,
      termNamedNode,
      termNamedNode,
    ), bindingsAC))
      .toEqual(DF.quad(
        termNamedNode,
        termNamedNode,
        termNamedNode,
      ));
  });

  it('should materialize a quoted triple with variables', () => {
    expect(materializeTerm(DF.quad(
      termVariableA,
      termNamedNode,
      termVariableB,
    ), bindingsAB))
      .toEqual(DF.quad(
        <any> valueA,
        termNamedNode,
        valueB,
      ));
  });

  it('should materialize a nested quoted triple with variables', () => {
    expect(materializeTerm(DF.quad(
      termVariableA,
      termNamedNode,
      DF.quad(
        termVariableA,
        termNamedNode,
        termVariableB,
      ),
    ), bindingsAB))
      .toEqual(DF.quad(
        <any> valueA,
        termNamedNode,
        DF.quad(
          <any> valueA,
          termNamedNode,
          valueB,
        ),
      ));
  });
});

describe('materializeOperation', () => {
  describe('for a graph operation', () => {
    const graphName = DF.namedNode('http://example.org/graph');
    const filtered = (input: Algebra.Operation): Algebra.Operation =>
      AF.createFilter(input, AF.createOperatorExpression('bound', [ AF.createTermExpression(termVariableA) ]));

    it('should materialize the variable name, but not within the input', () => {
      expect(materializeOperation(
        AF.createGraph(AF.createPattern(termVariableA, termNamedNode, termVariableB), termVariableA),
        BF.bindings([[ termVariableA, graphName ], [ termVariableB, valueB ]]),
        AF,
        BF,
      )).toEqual(AF.createGraph(AF.createPattern(termVariableA, termNamedNode, valueB), graphName));
    });

    it('should not materialize the variable name within filters of the input', () => {
      const input = filtered(AF.createPattern(termVariableB, termNamedNode, termVariableC));
      expect(materializeOperation(
        AF.createGraph(input, termVariableA),
        BF.bindings([[ termVariableA, graphName ]]),
        AF,
        BF,
      )).toEqual(AF.createGraph(input, graphName));
    });

    it('should materialize a variable name that is bound to a blank node', () => {
      const blankNode = DF.blankNode('graph');
      expect(materializeOperation(
        AF.createGraph(AF.createPattern(termVariableB, termNamedNode, termVariableD), termVariableA),
        BF.bindings([[ termVariableA, blankNode ]]),
        AF,
        BF,
      )).toEqual(AF.createGraph(AF.createPattern(termVariableB, termNamedNode, termVariableD), <any> blankNode));
    });

    it('should have no solutions for a variable name that is bound to a term that can not name a graph', () => {
      expect(materializeOperation(
        AF.createGraph(AF.createPattern(termVariableB, termNamedNode, termVariableC), termVariableA),
        bindingsA,
        AF,
        BF,
      )).toEqual(AF.createUnion([]));
    });

    it('should materialize within the input of an unbound variable name and an IRI name', () => {
      for (const name of [ termVariableD, graphName ]) {
        expect(materializeOperation(
          Object.assign(AF.createGraph(AF.createPattern(termVariableA, termNamedNode, termVariableC), name), {
            metadata: { a: 'b' },
          }),
          bindingsA,
          AF,
          BF,
        )).toEqual(Object.assign(
          AF.createGraph(AF.createPattern(valueA, termNamedNode, termVariableC), name),
          { metadata: { a: 'b' }},
        ));
      }
    });
  });

  it('should materialize the variable target of a service operation', () => {
    const endpoint = DF.namedNode('http://example.org/sparql');
    expect(materializeOperation(
      AF.createService(AF.createPattern(termVariableB, termNamedNode, termVariableC), termVariableA),
      BF.bindings([[ DF.variable('a'), endpoint ]]),
      AF,
      BF,
    ))
      .toEqual(AF.createService(AF.createPattern(termVariableB, termNamedNode, termVariableC), endpoint));
  });

  it('should keep an unbound variable target of a service operation', () => {
    expect(materializeOperation(
      AF.createService(AF.createPattern(termVariableB, termNamedNode, termVariableC), termVariableD, true),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createService(AF.createPattern(termVariableB, termNamedNode, termVariableC), termVariableD, true));
  });

  it('should materialize within the body of a service operation', () => {
    expect(materializeOperation(
      AF.createService(AF.createPattern(termVariableA, termNamedNode, termVariableC), termNamedNode),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createService(AF.createPattern(valueA, termNamedNode, termVariableC), termNamedNode));
  });

  it('should materialize a service operation and keep metadata', () => {
    const metadata = { a: 'b' };
    expect(materializeOperation(
      Object.assign(
        AF.createService(AF.createPattern(termVariableA, termNamedNode, termVariableC), termNamedNode),
        { metadata },
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(Object.assign(
        AF.createService(AF.createPattern(valueA, termNamedNode, termVariableC), termNamedNode),
        { metadata },
      ));
  });

  it('should materialize a quad pattern with empty bindings', () => {
    expect(materializeOperation(
      AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
      bindingsEmpty,
      AF,
      BF,
    ))
      .toEqual(AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode));
  });

  it('should materialize a quad pattern with non-empty bindings', () => {
    expect(materializeOperation(
      AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode));
  });

  it('should materialize a quad pattern with non-empty bindings and keep metadata', () => {
    const metadata = { a: 'b' };
    expect(materializeOperation(
      Object.assign(AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode), { metadata }),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(Object.assign(AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode), { metadata }));
  });

  it('should materialize a join with empty bindings', () => {
    expect(materializeOperation(
      AF.createJoin([
        AF.createJoin([
          AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
          AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        ]),
        AF.createJoin([
          AF.createPattern(termVariableA, termNamedNode, termVariableD, termNamedNode),
          AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
        ]),
      ], false),
      bindingsEmpty,
      AF,
      BF,
    ))
      .toEqual(AF.createJoin([
        AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        AF.createPattern(termVariableA, termNamedNode, termVariableD, termNamedNode),
        AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
      ]));
  });

  it('should materialize a join with non-empty bindings', () => {
    expect(materializeOperation(
      AF.createJoin([
        AF.createJoin([
          AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
          AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        ]),
        AF.createJoin([
          AF.createPattern(termVariableA, termNamedNode, termVariableD, termNamedNode),
          AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
        ]),
      ], false),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createJoin([
        Object.assign(
          AF.createPattern(valueA, termNamedNode, termVariableB, termNamedNode),
          { metadata: undefined },
        ),
        Object.assign(
          AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
          { metadata: undefined },
        ),
        Object.assign(
          AF.createPattern(valueA, termNamedNode, termVariableD, termNamedNode),
          { metadata: undefined },
        ),
        Object.assign(
          AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
          { metadata: undefined },
        ),
      ]));
  });

  it('should materialize a join with non-empty bindings and keep metadata', () => {
    const metadata = { a: 'b' };
    expect(materializeOperation(
      AF.createJoin([
        Object.assign(AF.createJoin([
          AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
          AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        ]), { metadata }),
        AF.createJoin([
          AF.createPattern(termVariableA, termNamedNode, termVariableD, termNamedNode),
          AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
        ]),
      ], false),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createJoin([
        Object.assign(AF.createJoin([
          Object.assign(
            AF.createPattern(valueA, termNamedNode, termVariableB, termNamedNode),
            { metadata: undefined },
          ),
          Object.assign(
            AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
            { metadata: undefined },
          ),
        ]), { metadata }),
        AF.createJoin([
          Object.assign(
            AF.createPattern(valueA, termNamedNode, termVariableD, termNamedNode),
            { metadata: undefined },
          ),
          Object.assign(
            AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
            { metadata: undefined },
          ),
        ]),
      ], false));
  });

  it('should materialize a BGP with non-empty bindings', () => {
    expect(materializeOperation(
      AF.createBgp([
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
      ]),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createBgp([
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
      ]));
  });

  it('should materialize a path expression with non-empty bindings', () => {
    expect(materializeOperation(
      AF.createPath(termVariableA, <any> null, termVariableC, termNamedNode),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createPath(valueA, <any> null, termVariableC, termNamedNode));
  });

  it('should materialize a path expression with non-empty bindings and keep metadata', () => {
    const metadata = { a: 'b' };
    expect(materializeOperation(
      Object.assign(AF.createPath(termVariableA, <any> null, termVariableC, termNamedNode), { metadata }),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(Object.assign(AF.createPath(valueA, <any> null, termVariableC, termNamedNode), { metadata }));
  });

  it('should materialize a nested path expression with non-empty bindings', () => {
    expect(materializeOperation(
      AF.createPath(
        termVariableA,
        AF.createAlt([
          AF.createNps([ DF.namedNode('A') ]),
          AF.createNps([ DF.namedNode('B') ]),
        ]),
        termVariableC,
        termNamedNode,
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createPath(
        valueA,
        AF.createAlt([
          AF.createNps([ DF.namedNode('A') ]),
          AF.createNps([ DF.namedNode('B') ]),
        ]),
        termVariableC,
        termNamedNode,
      ));
  });

  it('should not modify an extend operation without matching variables', () => {
    expect(materializeOperation(
      AF.createExtend(
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        termVariableB,
        AF.createTermExpression(termVariableB),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createExtend(
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        termVariableB,
        AF.createTermExpression(termVariableB),
      ));
  });

  it('should modify an extend operation with matching variables', () => {
    expect(materializeOperation(
      AF.createExtend(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        termVariableB,
        AF.createTermExpression(termVariableA),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createExtend(
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        termVariableB,
        AF.createTermExpression(valueA),
      ));
  });

  it('should error on an extend operation with ' +
    'a binding variable equal to the target variable for strictTargetVariables', () => {
    expect(() => materializeOperation(
      AF.createExtend(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        termVariableA,
        AF.createTermExpression(termVariableA),
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    )).toThrow(new Error('Tried to bind variable ?a in a BIND operator.'));
  });

  it('should modify an extend operation with binding variable equal to the target variable', () => {
    expect(materializeOperation(
      AF.createExtend(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        termVariableA,
        AF.createTermExpression(termVariableC),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode));
  });

  it('should not modify a group operation without matching variables', () => {
    expect(materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(termVariableB),
          true,
        ) ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createGroup(
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(termVariableB),
          true,
        ) ],
      ));
  });

  it('should modify a group operation with matching variables', () => {
    expect(materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(termVariableA),
          true,
        ) ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createGroup(
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(valueA),
          true,
        ) ],
      ));
  });

  it('should error on a group operation with ' +
    'a binding variable equal to the target variable for strictTargetVariables', () => {
    expect(() => materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableA, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(termVariableA),
          true,
        ) ],
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    )).toThrow(new Error('Tried to bind variable ?a in a GROUP BY operator.'));
  });

  it('should not touch a group operation with ' +
    'all binding variables non-equal to the target variable for strictTargetVariables', () => {
    expect(materializeOperation(AF.createGroup(
      AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
      [ termVariableD ],
      [ AF.createBoundAggregate(
        termVariableB,
        'SUM',
        AF.createTermExpression(termVariableA),
        true,
      ) ],
    ), bindingsA, AF, BF, { strictTargetVariables: true }))
      .toEqual(AF.createGroup(
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(valueA),
          true,
        ) ],
      ));
  });

  it('should modify a group operation with a binding variable equal to the target variable', () => {
    expect(materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableA, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(termVariableA),
          true,
        ) ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createGroup(
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableD ],
        [ AF.createBoundAggregate(
          termVariableB,
          'SUM',
          AF.createTermExpression(valueA),
          true,
        ) ],
      ));
  });

  it('should error on a group operation with ' +
    'a binding variable equal to the bound aggregate variable for strictTargetVariables', () => {
    expect(() => materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableA,
          'SUM',
          AF.createTermExpression(termVariableA),
          true,
        ) ],
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    )).toThrow(new Error('Tried to bind ?a in a SUM aggregate.'));
  });

  const extensionAggregate = makeNamedAggregate(
    'http://example.org/median',
    [ AF.createTermExpression(termVariableC) ],
    false,
    termVariableA,
  );

  it('should error on a group operation with ' +
    'a binding variable equal to the bound extension aggregate variable for strictTargetVariables', () => {
    expect(() => materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ extensionAggregate ],
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    )).toThrow(new Error('Tried to bind ?a in a http://example.org/median aggregate.'));
  });

  it('should not modify a group operation with ' +
    'a binding variable equal to the bound extension aggregate variable', () => {
    expect(materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ extensionAggregate ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createGroup(
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ extensionAggregate ],
      ));
  });

  it('should modify a group operation with aa binding variable equal to the bound aggregate variable', () => {
    expect(materializeOperation(
      AF.createGroup(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableA,
          'SUM',
          AF.createTermExpression(termVariableA),
          true,
        ) ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createGroup(
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
        [ AF.createBoundAggregate(
          termVariableA,
          'SUM',
          AF.createTermExpression(valueA),
          true,
        ) ],
      ));
  });

  it('should not modify a project operation without matching variables', () => {
    expect(materializeOperation(
      AF.createProject(
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createProject(
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
      ));
  });

  it('should modify a project operation with matching variables', () => {
    expect(materializeOperation(
      AF.createProject(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableA, termVariableB, termVariableD ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createProject(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        ]),
        [ termVariableA, termVariableB, termVariableD ],
      ));
  });

  it('should modify a project operation with matching variables for strictTargetVariables', () => {
    expect(materializeOperation(
      AF.createProject(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    ))
      .toEqual(AF.createProject(
        AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableB, termVariableD ],
      ));
  });

  it('should modify a project operation with ' +
    'a binding variable equal to the target variable for strictTargetVariables', () => {
    expect(materializeOperation(
      AF.createProject(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableA, termVariableD ],
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    ))
      .toEqual(AF.createProject(
        AF.createJoin([
          AF.createValues(
            [ termVariableA ],
            [
              {
                a: valueA,
              },
            ],
          ),
          AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        ]),
        [ termVariableA, termVariableD ],
      ));
  });

  it('should modify a project operation with a binding variable equal to the target variable', () => {
    expect(materializeOperation(
      AF.createProject(
        AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
        [ termVariableA, termVariableD ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createProject(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
        ]),
        [ termVariableA, termVariableD ],
      ));
  });

  it('should not only modify variables in the project operation that are present in the projection range', () => {
    expect(materializeOperation(
      AF.createProject(
        AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
        [ termVariableD, termVariableB ],
      ),
      bindingsAB,
      AF,
      BF,
    ))
      .toEqual(AF.createProject(
        AF.createJoin([
          AF.createValues([ termVariableB ], [ valuesBindingsB ]),
          AF.createPattern(valueA, termNamedNode, valueB, termNamedNode),
        ]),
        [ termVariableD, termVariableB ],
      ));
  });

  it('should use the original InitialBindings in recursive calls with nested project expressions', () => {
    expect(materializeOperation(
      AF.createProject(
        AF.createProject(
          AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
          [ termVariableD, termVariableB ],
        ),
        [ termVariableD, termVariableB ],
      ),
      bindingsAB,
      AF,
      BF,
    ))
      .toEqual(AF.createProject(
        AF.createJoin([
          AF.createValues([ termVariableB ], [ valuesBindingsB ]),
          AF.createProject(
            AF.createJoin([
              AF.createValues([ termVariableB ], [ valuesBindingsB ]),
              AF.createPattern(valueA, termNamedNode, valueB, termNamedNode),
            ]),
            [ termVariableD, termVariableB ],
          ),
        ]),
        [ termVariableD, termVariableB ],
      ));
  });

  it('should not modify a values operation without matching variables', () => {
    expect(materializeOperation(
      AF.createValues(
        [ termVariableB, termVariableD ],
        [{ b: valueC }],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createValues(
        [ termVariableB, termVariableD ],
        [{ b: valueC }],
      ));
  });

  it('should not modify a values operation without matching variables for strictTargetVariables', () => {
    expect(materializeOperation(
      AF.createValues(
        [ termVariableB, termVariableD ],
        [{ b: valueC }],
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    ))
      .toEqual(AF.createValues(
        [ termVariableB, termVariableD ],
        [{ b: valueC }],
      ));
  });

  it('should error on a values operation with ' +
    'a binding variable equal to the target variable for strictTargetVariables', () => {
    expect(() => materializeOperation(
      AF.createValues(
        [ termVariableA, termVariableD ],
        [{ a: valueC, d: valueC }],
      ),
      bindingsA,
      AF,
      BF,
      { strictTargetVariables: true },
    )).toThrow(new Error('Tried to bind variable ?a in a VALUES operator.'));
  });

  it('should modify a values operation with a binding variable equal to the target variable', () => {
    expect(materializeOperation(
      AF.createValues(
        [ termVariableA, termVariableD ],
        [{ a: valueA, d: valueC }],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createValues(
        [ termVariableD ],
        [{ d: valueC }],
      ));
  });

  it('should modify a values operation with a binding variable equal to the target variable, ' +
    'and a non-matching binding value', () => {
    expect(materializeOperation(
      AF.createValues(
        [ termVariableA, termVariableD ],
        [
          { a: valueA, d: valueC },
          { a: valueC, d: valueC },
        ],
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createValues(
        [ termVariableD ],
        [{ d: valueC }],
      ));
  });

  it('should not modify a filter expression with empty bindings', () => {
    const filterOp = AF.createFilter(
      AF.createBgp([
        AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
      ]),
      AF.createOperatorExpression('contains', [
        AF.createTermExpression(termVariableA),
        AF.createTermExpression(termVariableB),
      ]),
    );
    expect(materializeOperation(
      filterOp,
      bindingsEmpty,
      AF,
      BF,
    ))
      .toEqual(filterOp);
  });

  it('should not modify a filter expression without operator as expression', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createBgp([
            AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
        ]),
        AF.createTermExpression(termNamedNode),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createBgp([
            AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
        ]),
        AF.createTermExpression(termNamedNode),
      ));
  });

  it('should modify a filter expression wrapping a filter expression without operator as expression', () => {
    // The inner filter is left untouched, so the outer one has to be materialized on its own merits.
    expect(materializeOperation(
      AF.createFilter(
        AF.createFilter(
          AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
          AF.createTermExpression(termVariableB),
        ),
        AF.createOperatorExpression('!', [ AF.createTermExpression(termVariableA) ]),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createFilter(
            AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
            AF.createTermExpression(termVariableB),
          ),
        ]),
        AF.createOperatorExpression('!', [ AF.createTermExpression(valueA) ]),
      ));
  });

  it('should not modify a filter expression without matching variables', () => {
    const filterOp = AF.createFilter(
      AF.createBgp([
        AF.createPattern(termVariableB, termNamedNode, termVariableC, termNamedNode),
        AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
      ]),
      AF.createOperatorExpression('contains', [
        AF.createTermExpression(termVariableB),
        AF.createTermExpression(termVariableB),
      ]),
    );
    expect(materializeOperation(
      filterOp,
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(filterOp);
  });

  it('should only add a values clause for bound variables occurring in the filter expression', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(termVariableB),
          AF.createTermExpression(termVariableD),
        ]),
      ),
      bindingsAB,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableB ], [ valuesBindingsB ]),
          AF.createBgp([
            AF.createPattern(termVariableD, termNamedNode, termVariableC, termNamedNode),
          ]),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(valueB),
          AF.createTermExpression(termVariableD),
        ]),
      ));
  });

  it('should only add a values clause for bound variables occurring in the filter input', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableB, termNamedNode, termVariableD, termNamedNode),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(termVariableD),
          AF.createTermExpression(termVariableD),
        ]),
      ),
      bindingsAB,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableB ], [ valuesBindingsB ]),
          AF.createBgp([
            AF.createPattern(valueB, termNamedNode, termVariableD, termNamedNode),
          ]),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(termVariableD),
          AF.createTermExpression(termVariableD),
        ]),
      ));
  });

  it('should not add values clauses in union branches that do not use the bound variables', () => {
    expect(materializeOperation(
      AF.createUnion([
        AF.createFilter(
          AF.createBgp([
            AF.createPattern(termVariableA, termNamedNode, termVariableD, termNamedNode),
          ]),
          AF.createOperatorExpression('contains', [
            AF.createTermExpression(termVariableD),
            AF.createTermExpression(termVariableD),
          ]),
        ),
        AF.createFilter(
          AF.createBgp([
            AF.createPattern(termVariableB, termNamedNode, termVariableD, termNamedNode),
          ]),
          AF.createOperatorExpression('contains', [
            AF.createTermExpression(termVariableD),
            AF.createTermExpression(termVariableD),
          ]),
        ),
      ]),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createUnion([
        AF.createFilter(
          AF.createJoin([
            AF.createValues([ termVariableA ], [ valuesBindingsA ]),
            AF.createBgp([
              AF.createPattern(valueA, termNamedNode, termVariableD, termNamedNode),
            ]),
          ]),
          AF.createOperatorExpression('contains', [
            AF.createTermExpression(termVariableD),
            AF.createTermExpression(termVariableD),
          ]),
        ),
        AF.createFilter(
          AF.createBgp([
            AF.createPattern(termVariableB, termNamedNode, termVariableD, termNamedNode),
          ]),
          AF.createOperatorExpression('contains', [
            AF.createTermExpression(termVariableD),
            AF.createTermExpression(termVariableD),
          ]),
        ),
      ]));
  });

  it('should modify a filter expression with matching variables', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
          AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(termVariableA),
          AF.createTermExpression(termVariableB),
        ]),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createBgp([
            AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(valueA),
          AF.createTermExpression(termVariableB),
        ]),
      ));
  });

  it('should modify a filter expression with BOUND with matching variables', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
          AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createOperatorExpression('bound', [ AF.createTermExpression(termVariableA) ]),
          AF.createTermExpression(termVariableB),
        ]),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createBgp([
            AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(AF.dataFactory.literal('true', DF.namedNode('http://www.w3.org/2001/XMLSchema#boolean'))),
          AF.createTermExpression(termVariableB),
        ]),
      ));
  });

  it('should modify a not filter expression with invalid BOUND argument count', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
          AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createOperatorExpression('bound', [
            AF.createTermExpression(termVariableA),
            AF.createTermExpression(termVariableA),
          ]),
          AF.createTermExpression(termVariableB),
        ]),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createBgp([
            AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createOperatorExpression('bound', [
            AF.createTermExpression(valueA),
            AF.createTermExpression(valueA),
          ]),
          AF.createTermExpression(termVariableB),
        ]),
      ));
  });

  it('should modify a not filter expression with invalid BOUND argument type', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
          AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createOperatorExpression('bound', [
            AF.createOperatorExpression('a', [
              AF.createTermExpression(termVariableA),
            ]),
          ]),
          AF.createTermExpression(termVariableB),
        ]),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createBgp([
            AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createOperatorExpression('bound', [
            AF.createOperatorExpression('a', [
              AF.createTermExpression(valueA),
            ]),
          ]),
          AF.createTermExpression(termVariableB),
        ]),
      ));
  });

  it('should not modify a filter expression with matching variables with bindFilter: false', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
          AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(termVariableA),
          AF.createTermExpression(termVariableB),
        ]),
      ),
      bindingsA,
      AF,
      BF,
      { bindFilter: false },
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createBgp([
            AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
        ]),

        AF.createOperatorExpression('contains', [
          AF.createTermExpression(termVariableA),
          AF.createTermExpression(termVariableB),
        ]),
      ));
  });

  it('should use the original InitialBindings in recursive calls with nested filter expressions', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createFilter(
          AF.createBgp([
            AF.createPattern(termVariableA, termNamedNode, termVariableC, termNamedNode),
            AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
          ]),
          AF.createOperatorExpression('contains', [
            AF.createTermExpression(termVariableA),
            AF.createTermExpression(termVariableB),
          ]),
        ),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(termVariableA),
          AF.createTermExpression(termVariableB),
        ]),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createJoin([
          AF.createValues([ termVariableA ], [ valuesBindingsA ]),
          AF.createFilter(
            AF.createJoin([
              AF.createValues([ termVariableA ], [ valuesBindingsA ]),
              AF.createBgp([
                AF.createPattern(valueA, termNamedNode, termVariableC, termNamedNode),
                AF.createPattern(termNamedNode, termVariableB, termVariableC, termNamedNode),
              ]),
            ]),
            AF.createOperatorExpression('contains', [
              AF.createTermExpression(valueA),
              AF.createTermExpression(termVariableB),
            ]),
          ),
        ]),
        AF.createOperatorExpression('contains', [
          AF.createTermExpression(valueA),
          AF.createTermExpression(termVariableB),
        ]),
      ));
  });

  it('should materialize a filter with an operator expression and keep metadata', () => {
    const metadata = { scopedSource: 'source' };
    const operation = materializeOperation(
      Object.assign(AF.createFilter(
        AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
        AF.createTermExpression(termVariableB),
      ), { metadata }),
      bindingsA,
      AF,
      BF,
    );
    expect(operation.type).toBe(Algebra.Types.FILTER);
    expect(operation.metadata).toEqual(metadata);
  });

  it('should materialize a filter with an existence expression and keep metadata', () => {
    const metadata = { scopedSource: 'source' };
    const operation = materializeOperation(
      Object.assign(AF.createFilter(
        AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
        AF.createExistenceExpression(
          true,
          AF.createPattern(termNamedNode, termNamedNode, termVariableA, termNamedNode),
        ),
      ), { metadata }),
      bindingsA,
      AF,
      BF,
    );
    expect(operation).toEqual(Object.assign(AF.createFilter(
      AF.createPattern(valueA, termNamedNode, termVariableB, termNamedNode),
      AF.createExistenceExpression(
        true,
        AF.createPattern(termNamedNode, termNamedNode, valueA, termNamedNode),
      ),
    ), { metadata }));
  });

  it('should modify a filter expression with an existence expression with matching variables', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createBgp([
          AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
        ]),
        AF.createExistenceExpression(
          true,
          AF.createBgp([
            AF.createPattern(termNamedNode, termNamedNode, termVariableA, termNamedNode),
          ]),
        ),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createBgp([
          AF.createPattern(valueA, termNamedNode, termVariableB, termNamedNode),
        ]),
        AF.createExistenceExpression(
          true,
          AF.createBgp([
            AF.createPattern(termNamedNode, termNamedNode, valueA, termNamedNode),
          ]),
        ),
      ));
  });

  it('should modify a filter expression with a nested existence expression with matching variables', () => {
    expect(materializeOperation(
      AF.createFilter(
        AF.createFilter(
          AF.createBgp([
            AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
          ]),
          AF.createExistenceExpression(
            true,
            AF.createBgp([
              AF.createPattern(termNamedNode, termNamedNode, termVariableA, termNamedNode),
            ]),
          ),
        ),
        AF.createExistenceExpression(
          false,
          AF.createBgp([
            AF.createPattern(termVariableA, termNamedNode, termVariableB, termNamedNode),
          ]),
        ),
      ),
      bindingsA,
      AF,
      BF,
    ))
      .toEqual(AF.createFilter(
        AF.createFilter(
          AF.createBgp([
            AF.createPattern(valueA, termNamedNode, termVariableB, termNamedNode),
          ]),
          AF.createExistenceExpression(
            true,
            AF.createBgp([
              AF.createPattern(termNamedNode, termNamedNode, valueA, termNamedNode),
            ]),
          ),
        ),
        AF.createExistenceExpression(
          false,
          AF.createBgp([
            AF.createPattern(valueA, termNamedNode, termVariableB, termNamedNode),
          ]),
        ),
      ));
  });

  it('should throw when the variable was already bound', () => {
    expect(() => materializeOperation(
      AF.createProject(
        AF.createExtend(
          AF.createJoin([]),
          DF.variable('a'),
          AF.createTermExpression(DF.literal('abc')),
        ),
        [ DF.variable('a') ],
      ),
      BF.bindings([
        [ DF.variable('a'), DF.namedNode('b') ],
      ]),
      AF,
      BF,
      { strictTargetVariables: true },
    ))
      .toThrow('Tried to bind variable ?a in a BIND operator.');
  });
});
