import { Algebra } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { AlgebraFactory } from '../lib/AlgebraFactory';
import type { AlgebraTransformer } from '../lib/utils';
import {
  algebraTransformer,
  areOperationsEqual,
  copyMetadata,
  getBoundVariableNames,
  getSubOperations,
  getVariableNames,
  hasOperationType,
  inScopeVariables,
  renameVariables,
  serializeOperationWithoutMetadata,
  transformer,
  visitOperationMembers,
} from '../lib/utils';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('algebraTransformer', () => {
  /**
   * A distinct over a project, with an operation hidden in the metadata of the distinct.
   * Whether the keys of the distinct and the project are traversed is decided by their node pre-visitors.
   */
  function createOperation(): any {
    return Object.assign(
      AF.createDistinct(AF.createProject(AF.createNop(), [ DF.variable('v') ])),
      { metadata: { nested: AF.createNop() }},
    );
  }

  /**
   * An operation of a type Comunica does not know, with an operation as input and one hidden in its metadata.
   * Without a node pre-visitor, whether that metadata is traversed is decided by the object context.
   */
  function createUnknownOperation(): any {
    return { type: 'unknown', input: AF.createNop(), metadata: { nested: AF.createNop() }};
  }

  /**
   * The number of NOP operations the given transformer reaches while transforming the given operation.
   */
  function countNops(transformerInstance: AlgebraTransformer<'unsafe', any>, operation: any): number {
    let nops = 0;
    transformerInstance.transformNode(operation, {
      [Algebra.Types.NOP]: { transform: (nop) => {
        nops++;
        return nop;
      } },
    });
    return nops;
  }

  it('should return the shared transformer when it is not configured.', () => {
    expect(algebraTransformer()).toBe(transformer);
  });

  it('should apply the default object context and node pre-visitors.', () => {
    const operation = createOperation();
    const copy = <any> algebraTransformer().transformNode(operation, {});
    // The metadata is shallowly copied, but the operation inside of it is not traversed
    expect(copy.metadata).not.toBe(operation.metadata);
    expect(copy.metadata.nested).toBe(operation.metadata.nested);
    expect(countNops(algebraTransformer(), operation)).toBe(1);
    // The variables of a project are not traversed
    expect(copy.input.variables).toBe(operation.input.variables);
  });

  it('should apply the default object context when only node pre-visitors are given.', () => {
    const operation = createOperation();
    const custom = algebraTransformer(undefined, { [Algebra.Types.DISTINCT]: { copy: false }});
    // The operation inside the metadata is still left alone, and the requested pre-visitor is applied
    expect(countNops(custom, operation)).toBe(1);
    expect(custom.transformNode(operation, {})).toBe(operation);
  });

  it('should drop the default object context when it is not requested.', () => {
    const operation = createUnknownOperation();
    expect(countNops(algebraTransformer(), operation)).toBe(1);
    const custom = algebraTransformer({ useDefaults: false });
    // Without the default object context, the operation inside the metadata is traversed as well
    expect(countNops(custom, operation)).toBe(2);
  });

  it('should only traverse the known keys of the operation types Comunica knows.', () => {
    const operation = Object.assign(AF.createDistinct(AF.createNop()), { extension: AF.createNop() });
    // The operation under the unknown key of the distinct is not traversed
    expect(countNops(algebraTransformer(), operation)).toBe(1);
    const copy = <any> algebraTransformer().transformNode(operation, {});
    expect(copy.input).not.toBe(operation.input);
    expect(copy.extension).toBe(operation.extension);
  });

  it('should traverse every key but the metadata of operation types Comunica does not know.', () => {
    const operation = { ...createUnknownOperation(), extension: AF.createNop() };
    expect(countNops(algebraTransformer(), operation)).toBe(2);
  });

  it.each([
    AF.createNodes(DF.namedNode('ex:g'), DF.variable('v')),
    AF.createDistinctTerms([ DF.variable('v') ], { v: 'subject' }, { graph: DF.namedNode('ex:g') }),
  ])('should not traverse the terms of the operation type $type defined by Comunica.', (operation: any) => {
    const copy = <any> algebraTransformer().transformNode(operation, {});
    expect(copy).not.toBe(operation);
    for (const key of Object.keys(operation)) {
      expect(copy[key]).toBe(operation[key]);
    }
  });

  it('should drop the default node pre-visitors when they are not requested.', () => {
    const operation = createOperation();
    const custom = algebraTransformer(undefined, { useDefaults: false });
    // Without the default node pre-visitor of the project, its variables are traversed
    const copy = <any> custom.transformNode(operation, {});
    expect(copy.input.variables).not.toBe(operation.input.variables);
  });
});

describe('visitOperationMembers', () => {
  /**
   * The members of the given operation, in the order they are visited.
   */
  function getMembers(operation: Algebra.Operation, membersTransformer?: typeof transformer): Algebra.Operation[] {
    const members: Algebra.Operation[] = [];
    visitOperationMembers(operation, member => members.push(member), membersTransformer);
    return members;
  }

  it('visits the operations held by the operation itself', () => {
    const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    const expression = AF.createTermExpression(DF.literal('true'));
    const members = getMembers(AF.createFilter(pattern, expression));

    // The order of the keys is up to the transformer
    expect(members).toHaveLength(2);
    expect(members).toEqual(expect.arrayContaining([ pattern, expression ]));
  });

  it('visits the elements of an array rather than the array, in their order', () => {
    const pattern1 = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.variable('o'));
    const pattern2 = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.variable('o'));

    expect(getMembers(AF.createBgp([ pattern1, pattern2, pattern1 ]))).toEqual([ pattern1, pattern2, pattern1 ]);
  });

  it('skips the keys that a traversal skips', () => {
    const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    const operation: any = AF.createProject(pattern, [ DF.variable('s') ]);
    operation.metadata = { hidden: AF.createNop() };

    // The variables of a project and the metadata of any operation are never traversed
    expect(getMembers(operation)).toEqual([ pattern ]);
  });

  it('visits the operations the given transformer steps into', () => {
    const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    const filter = AF.createFilter(pattern, AF.createTermExpression(DF.literal('true')));
    const membersTransformer = transformer.clone({}, {
      [Algebra.Types.FILTER]: { ignoreKeys: new Set([ 'expression', 'metadata' ]) },
    });

    expect(getMembers(filter, membersTransformer)).toEqual([ pattern ]);
  });

  it('skips the keys Comunica does not know of an operation type it knows', () => {
    const input = AF.createNop();
    const operation = Object.assign(AF.createDistinct(input), { extension: AF.createNop() });

    expect(getMembers(operation)).toEqual([ input ]);
  });

  it('visits the operations of every key but the metadata of an operation type Comunica does not know', () => {
    const input = AF.createNop();
    const wrapped = AF.createNop();
    const members = getMembers(<Algebra.Operation> {
      type: 'unknown',
      input,
      name: 'unknown',
      term: DF.variable('v'),
      wrapper: { wrapped },
      metadata: { hidden: AF.createNop() },
    });

    // Operations within other objects are visited too, as the transformer steps into these objects
    expect(members).toHaveLength(2);
    expect(members).toEqual(expect.arrayContaining([ input, wrapped ]));
  });
});

describe('getSubOperations', () => {
  it('returns the nested operations', () => {
    const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    const operation = AF.createProject(AF.createJoin([ pattern, pattern ]), []);

    expect(getSubOperations(operation)).toEqual([ operation.input ]);
    expect(getSubOperations(operation.input)).toEqual([ pattern, pattern ]);
    expect(getSubOperations(pattern)).toEqual([]);
  });

  it('does not return expressions or the path of a path operation', () => {
    const path = AF.createPath(
      DF.variable('s'),
      AF.createOneOrMorePath(AF.createLink(DF.namedNode('ex:p'))),
      DF.variable('o'),
    );
    const filter = AF.createFilter(path, AF.createTermExpression(DF.literal('true')));

    expect(getSubOperations(filter)).toEqual([ path ]);
    expect(getSubOperations(path)).toEqual([]);
  });

  it('returns the nodes that a path starts from', () => {
    const nodes = AF.createNop();
    const path = AF.createPath(
      DF.variable('s'),
      AF.createZeroOrMorePath(AF.createLink(DF.namedNode('ex:p'))),
      DF.variable('o'),
    );

    expect(getSubOperations(Object.assign(path, { nodes }))).toEqual([ nodes ]);
  });

  it('does not return the template of a construct', () => {
    const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    const template = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
    const construct = AF.createConstruct(pattern, [ template ]);

    expect(getSubOperations(construct)).toEqual([ pattern ]);
  });

  it('does not return the templates of a delete-insert', () => {
    const where = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    const toDelete = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p1'), DF.variable('o'));
    const toInsert = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p2'), DF.variable('o'));
    const deleteInsert = AF.createDeleteInsert([ toDelete ], [ toInsert ], where);

    expect(getSubOperations(deleteInsert)).toEqual([ where ]);
  });

  it('does not return the metadata of an operation', () => {
    const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
    const operation: any = AF.createProject(pattern, []);
    operation.metadata = { hidden: AF.createNop() };

    expect(getSubOperations(operation)).toEqual([ pattern ]);
  });
});

describe('getVariableNames', () => {
  it('returns the variables of operations, expressions and EXISTS, but not of metadata', () => {
    const pattern = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b'));
    (<any> pattern).metadata = { variable: DF.variable('m') };
    const filter = AF.createFilter(pattern, AF.createOperatorExpression('&&', [
      AF.createOperatorExpression('=', [
        AF.createTermExpression(DF.variable('b')),
        AF.createTermExpression(DF.variable('c')),
      ]),
      AF.createExistenceExpression(false, AF.createPattern(DF.variable('d'), DF.namedNode('ex:p'), DF.variable('a'))),
    ]));
    const minus = AF.createMinus(pattern, AF.createPattern(DF.variable('e'), DF.namedNode('ex:q'), DF.variable('f')));
    expect([ ...getVariableNames([ filter, minus, pattern ]) ].sort()).toEqual([ 'a', 'b', 'c', 'd', 'e', 'f' ]);
  });

  it('returns no variables for a value without them', () => {
    expect(getVariableNames(AF.createPattern(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'))))
      .toEqual(new Set());
  });

  it('does not look into the fields of terms', () => {
    const decoder: any = { variable: DF.variable('d') };
    decoder.self = decoder;
    const term = { termType: 'NamedNode', value: 'ex:s', decoder };
    expect(getVariableNames(AF.createPattern(<any> term, DF.namedNode('ex:p'), DF.variable('o'))))
      .toEqual(new Set([ 'o' ]));
  });

  it('should ignore the nodes that are assigned to a path', () => {
    const path = AF.createPath(
      DF.variable('s'),
      AF.createZeroOrMorePath(AF.createLink(DF.namedNode('ex:p'))),
      DF.variable('o'),
    );
    const nodes = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('x'));

    expect(getVariableNames(Object.assign(path, { nodes }))).toEqual(new Set([ 's', 'o' ]));
  });
});

describe('renameVariables', () => {
  const v = (name: string) => DF.variable(name);
  const iriS = DF.namedNode('ex:s');
  const iriP = DF.namedNode('ex:p');
  const iriO = DF.namedNode('ex:o');
  const rename = (variable: RDF.Variable) => v(`${variable.value}_x`);

  it('should rename variables in patterns, including quoted triples', () => {
    expect(renameVariables(
      AF.createPattern(v('s'), iriP, DF.quad(v('a'), iriP, iriO), v('g')),
      rename,
    )).toEqual(AF.createPattern(v('s_x'), iriP, DF.quad(v('a_x'), iriP, iriO), v('g_x')));
  });

  it('should keep terms as they are, without looking into their fields', () => {
    const decoder: any = { variable: v('d') };
    decoder.self = decoder;
    const term = { termType: 'NamedNode', value: 'ex:s', decoder };
    const renamed = renameVariables(AF.createPattern(<any> term, iriP, v('o')), rename);
    expect(renamed.subject).toBe(term);
    expect(renamed.object).toEqual(v('o_x'));
  });

  it('should rename variables in paths', () => {
    expect(renameVariables(
      AF.createPath(v('s'), AF.createLink(iriP), v('o'), v('g')),
      rename,
    )).toEqual(AF.createPath(v('s_x'), AF.createLink(iriP), v('o_x'), v('g_x')));
  });

  it('should rename variables in extend, project, and term expressions', () => {
    expect(renameVariables(
      AF.createProject(
        AF.createExtend(
          AF.createPattern(v('s'), iriP, iriO),
          v('e'),
          AF.createOperatorExpression('str', [ AF.createTermExpression(v('s')) ]),
        ),
        [ v('s'), v('e') ],
      ),
      rename,
    )).toEqual(AF.createProject(
      AF.createExtend(
        AF.createPattern(v('s_x'), iriP, iriO),
        v('e_x'),
        AF.createOperatorExpression('str', [ AF.createTermExpression(v('s_x')) ]),
      ),
      [ v('s_x'), v('e_x') ],
    ));
  });

  it('should rename variables in groups and their aggregates', () => {
    expect(renameVariables(
      AF.createGroup(
        AF.createPattern(v('s'), iriP, v('o')),
        [ v('s') ],
        [ AF.createBoundAggregate(v('c'), 'count', AF.createTermExpression(v('o')), false) ],
      ),
      rename,
    )).toEqual(AF.createGroup(
      AF.createPattern(v('s_x'), iriP, v('o_x')),
      [ v('s_x') ],
      [ AF.createBoundAggregate(v('c_x'), 'count', AF.createTermExpression(v('o_x')), false) ],
    ));
  });

  it('should rename variables in graphs and services', () => {
    expect(renameVariables(
      AF.createJoin([
        AF.createGraph(AF.createPattern(v('s'), iriP, iriO), v('g')),
        AF.createService(AF.createPattern(v('s'), iriP, iriO), v('service')),
      ]),
      rename,
    )).toEqual(AF.createJoin([
      AF.createGraph(AF.createPattern(v('s_x'), iriP, iriO), v('g_x')),
      AF.createService(AF.createPattern(v('s_x'), iriP, iriO), v('service_x')),
    ]));
  });

  it('should rename variables in values', () => {
    expect(renameVariables(
      AF.createValues([ v('s') ], [{ s: iriS }]),
      rename,
    )).toEqual(AF.createValues([ v('s_x') ], [{ s_x: iriS }]));
  });

  it('should rename variables in values with several variables and partial bindings', () => {
    expect(renameVariables(
      AF.createValues([ v('s'), v('o') ], [{ s: iriS, o: iriO }, { o: iriO }]),
      rename,
    )).toEqual(AF.createValues([ v('s_x'), v('o_x') ], [{ s_x: iriS, o_x: iriO }, { o_x: iriO }]));
  });

  it('should rename variables in nodes', () => {
    expect(renameVariables(AF.createNodes(v('g'), v('n')), rename))
      .toEqual(AF.createNodes(v('g_x'), v('n_x')));
  });

  it('should rename variables in existence expressions', () => {
    expect(renameVariables(
      AF.createFilter(
        AF.createPattern(v('s'), iriP, iriO),
        AF.createExistenceExpression(false, AF.createPattern(v('s'), iriP, v('o'))),
      ),
      rename,
    )).toEqual(AF.createFilter(
      AF.createPattern(v('s_x'), iriP, iriO),
      AF.createExistenceExpression(false, AF.createPattern(v('s_x'), iriP, v('o_x'))),
    ));
  });

  it('should rename variables in expressions', () => {
    expect(renameVariables(
      AF.createOperatorExpression('=', [ AF.createTermExpression(v('s')), AF.createTermExpression(iriO) ]),
      rename,
    )).toEqual(AF.createOperatorExpression('=', [ AF.createTermExpression(v('s_x')), AF.createTermExpression(iriO) ]));
  });

  it('should not rename variables in metadata, nor change the given operation', () => {
    const pattern = AF.createPattern(v('s'), iriP, iriO);
    (<any> pattern).metadata = { variable: v('m') };
    const renamed = renameVariables(pattern, rename);
    expect(renamed).toEqual(Object.assign(AF.createPattern(v('s_x'), iriP, iriO), { metadata: { variable: v('m') }}));
    expect(pattern.subject).toEqual(v('s'));
  });
});

describe('getBoundVariableNames', () => {
  const patternA = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b'));
  const patternB = AF.createPattern(DF.variable('b'), DF.namedNode('ex:q'), DF.variable('c'));
  const expression = AF.createTermExpression(DF.variable('x'));

  it('should handle a BGP', () => {
    expect(getBoundVariableNames(AF.createBgp([ patternA, patternB ])))
      .toEqual(new Set([ 'a', 'b', 'c' ]));
  });

  it('should handle a path', () => {
    expect(getBoundVariableNames(AF.createPath(
      DF.variable('a'),
      AF.createLink(DF.namedNode('ex:p')),
      DF.variable('b'),
      DF.variable('g'),
    ))).toEqual(new Set([ 'a', 'b', 'g' ]));
  });

  it('should handle a join', () => {
    expect(getBoundVariableNames(AF.createJoin([ patternA, patternB ])))
      .toEqual(new Set([ 'a', 'b', 'c' ]));
  });

  it('should handle a filter', () => {
    expect(getBoundVariableNames(AF.createFilter(patternA, expression)))
      .toEqual(new Set([ 'a', 'b' ]));
  });

  it('should handle a BIND without its variable', () => {
    expect(getBoundVariableNames(AF.createExtend(patternA, DF.variable('y'), expression)))
      .toEqual(new Set([ 'a', 'b' ]));
  });

  it('should handle an OPTIONAL with only its left side', () => {
    expect(getBoundVariableNames(AF.createLeftJoin(patternA, patternB)))
      .toEqual(new Set([ 'a', 'b' ]));
  });

  it('should handle a union with the variables of all its inputs', () => {
    expect(getBoundVariableNames(AF.createUnion([ patternA, patternB ])))
      .toEqual(new Set([ 'b' ]));
    expect(getBoundVariableNames(AF.createUnion([]))).toEqual(new Set());
  });

  it('should be empty for other operations', () => {
    expect(getBoundVariableNames(AF.createValues([ DF.variable('a') ], [])))
      .toEqual(new Set());
  });
});

describe('inScopeVariables', () => {
  const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
  const template = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('template'));

  /**
   * Copy the given operation with a pattern hidden in its metadata.
   * The pattern stands in for a source annotation, whose cycles would make a traversal hang.
   * @param operation An operation.
   * @return The copy with the hidden pattern.
   */
  function hidePatternInMetadata<O extends Algebra.Operation>(operation: O): O {
    const hidden = AF.createPattern(DF.variable('hidden'), DF.namedNode('ex:p'), DF.namedNode('ex:o'));
    return { ...operation, metadata: { hidden }};
  }

  it('does not traverse the metadata of a group', () => {
    const count = AF.createBoundAggregate(
      DF.variable('count'),
      'count',
      AF.createTermExpression(DF.variable('o')),
      false,
    );
    const group = hidePatternInMetadata(AF.createGroup(pattern, [ DF.variable('s') ], [ count ]));

    // The aggregates of the group are still traversed
    expect(inScopeVariables(group)).toEqual([ DF.variable('count'), DF.variable('s') ]);
  });

  it('does not traverse the metadata of a construct', () => {
    const construct = hidePatternInMetadata(AF.createConstruct(pattern, [ template ]));

    // The template of the construct is still not traversed
    expect(inScopeVariables(construct)).toEqual([ DF.variable('s'), DF.variable('p'), DF.variable('o') ]);
  });

  it('does not traverse the metadata of a delete-insert', () => {
    const deleteInsert = hidePatternInMetadata(AF.createDeleteInsert([ template ], [ template ], pattern));

    // The templates of the delete-insert are still not traversed
    expect(inScopeVariables(deleteInsert)).toEqual([ DF.variable('s'), DF.variable('p'), DF.variable('o') ]);
  });

  it('returns the variables of nodes', () => {
    expect(inScopeVariables(AF.createNodes(DF.variable('g'), DF.variable('n'))))
      .toEqual([ DF.variable('g'), DF.variable('n') ]);
    expect(inScopeVariables(AF.createNodes(DF.namedNode('ex:g'), DF.variable('n')))).toEqual([ DF.variable('n') ]);
  });

  it('returns the variables of distinct terms', () => {
    const distinctTerms = AF.createDistinctTerms([ DF.variable('s'), DF.variable('g') ], { s: 'subject', g: 'graph' });

    expect(inScopeVariables(distinctTerms)).toEqual([ DF.variable('s'), DF.variable('g') ]);
  });

  it('returns the variables of nested nodes once, and not those of the right-hand side of a minus', () => {
    const operation = AF.createMinus(
      AF.createJoin([ pattern, AF.createNodes(DF.variable('g'), DF.variable('s')) ]),
      AF.createNodes(DF.variable('g'), DF.variable('hidden')),
    );

    expect(inScopeVariables(operation))
      .toEqual([ DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g') ]);
  });

  it('does not return the variables of nodes within a projection', () => {
    const project = AF.createProject(AF.createNodes(DF.variable('g'), DF.variable('n')), [ DF.variable('n') ]);

    expect(inScopeVariables(project)).toEqual([ DF.variable('n') ]);
  });
});

describe('hasOperationType', () => {
  const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'));

  it('should find the type of the operation itself', () => {
    expect(hasOperationType(pattern, [ Algebra.Types.PATTERN ])).toBe(true);
  });

  it('should find the types of nested operations', () => {
    const operation = AF.createProject(AF.createJoin([ pattern, AF.createFilter(
      pattern,
      AF.createTermExpression(DF.variable('s')),
    ) ]), [ DF.variable('s') ]);
    expect(hasOperationType(operation, [ Algebra.Types.FILTER ])).toBe(true);
    expect(hasOperationType(operation, [ Algebra.Types.UNION, Algebra.Types.JOIN ])).toBe(true);
    expect(hasOperationType(operation, [ Algebra.Types.UNION ])).toBe(false);
  });

  it('should find operations within expressions', () => {
    const union = AF.createUnion([ pattern, pattern ]);
    const operation = AF.createFilter(pattern, AF.createExistenceExpression(false, union));
    expect(hasOperationType(operation, [ Algebra.Types.UNION ])).toBe(true);
    expect(hasOperationType(operation, [ Algebra.Types.EXPRESSION ])).toBe(true);
  });

  it('should not look into metadata', () => {
    const operation: Algebra.Operation = AF.createJoin([ pattern ]);
    operation.metadata = { union: AF.createUnion([ pattern ]) };
    expect(hasOperationType(operation, [ Algebra.Types.UNION ])).toBe(false);
  });

  it('should not look into terms', () => {
    const operation = AF.createPattern(
      <any> { ...DF.quad(DF.variable('s'), DF.namedNode('p'), DF.variable('o')), type: Algebra.Types.UNION },
      DF.namedNode('p'),
      DF.variable('o'),
    );
    expect(hasOperationType(operation, [ Algebra.Types.UNION ])).toBe(false);
  });
});

describe('copyMetadata', () => {
  it('copies the metadata of the original operation', () => {
    const original = Object.assign(AF.createNop(), { metadata: { a: 'b' }});
    const op: Algebra.Operation = AF.createNop();
    expect(copyMetadata(op, original)).toBe(op);
    expect(op.metadata).toBe(original.metadata);
  });

  it('keeps the metadata of the operation if the original has none', () => {
    const op = Object.assign(AF.createNop(), { metadata: { a: 'b' }});
    expect(copyMetadata(op, AF.createNop()).metadata).toEqual({ a: 'b' });
  });
});

describe('serializeOperationWithoutMetadata', () => {
  const pattern = (object: string) =>
    AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.literal(object), DF.defaultGraph());

  it('serializes operations that only differ in metadata equally', () => {
    expect(serializeOperationWithoutMetadata(
      Object.assign(AF.createJoin([ Object.assign(pattern('a'), { metadata: { s: 'x' }}) ]), { metadata: { a: 1 }}),
    )).toBe(serializeOperationWithoutMetadata(AF.createJoin([ pattern('a') ])));
  });

  it('serializes different operations differently', () => {
    expect(serializeOperationWithoutMetadata(pattern('a'))).not.toBe(serializeOperationWithoutMetadata(pattern('b')));
  });
});

describe('areOperationsEqual', () => {
  const pattern = (object: string) =>
    AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.literal(object), DF.defaultGraph());

  it('is true for the same operation', () => {
    const op = AF.createJoin([ pattern('a'), pattern('b') ]);
    expect(areOperationsEqual(op, op)).toBe(true);
  });

  it('is true for equal operations that are different objects', () => {
    expect(areOperationsEqual(
      AF.createProject(AF.createJoin([ pattern('a'), pattern('b') ]), [ DF.variable('s') ]),
      AF.createProject(AF.createJoin([ pattern('a'), pattern('b') ]), [ DF.variable('s') ]),
    )).toBe(true);
  });

  it('is false for operations with different terms', () => {
    expect(areOperationsEqual(AF.createJoin([ pattern('a') ]), AF.createJoin([ pattern('b') ]))).toBe(false);
    expect(areOperationsEqual(
      AF.createValues([ DF.variable('s') ], [{ s: DF.literal('1') }]),
      AF.createValues([ DF.variable('s') ], [{ s: DF.literal('1', DF.namedNode('ex:d')) }]),
    )).toBe(false);
  });

  it('is false for operations of different types', () => {
    expect(areOperationsEqual(AF.createJoin([ pattern('a') ]), AF.createUnion([ pattern('a') ]))).toBe(false);
  });

  it('is false for operations with different numbers of inputs', () => {
    expect(areOperationsEqual(AF.createJoin([ pattern('a') ]), AF.createJoin([ pattern('a'), pattern('a') ])))
      .toBe(false);
  });

  it('is false for operations with different values', () => {
    expect(areOperationsEqual(AF.createSlice(pattern('a'), 0, 10), AF.createSlice(pattern('a'), 0, 20))).toBe(false);
    expect(areOperationsEqual(AF.createSlice(pattern('a'), 0, 10), AF.createSlice(pattern('a'), 0))).toBe(false);
  });

  it('ignores keys with undefined values', () => {
    expect(areOperationsEqual(<any> { type: 'a', input: undefined }, <any> { type: 'a' })).toBe(true);
  });

  it('compares expressions', () => {
    const filter = (value: string) => AF.createFilter(
      pattern('a'),
      AF.createOperatorExpression('=', [
        AF.createTermExpression(DF.variable('s')),
        AF.createTermExpression(DF.literal(value)),
      ]),
    );
    expect(areOperationsEqual(filter('a'), filter('a'))).toBe(true);
    expect(areOperationsEqual(filter('a'), filter('b'))).toBe(false);
  });

  it('ignores metadata with cycles, such as source annotations', () => {
    const source: Record<string, unknown> = {};
    source.self = source;
    expect(areOperationsEqual(Object.assign(pattern('a'), { metadata: { scopedSource: source }}), pattern('a')))
      .toBe(true);
  });

  it('ignores the metadata of operations and nested operations', () => {
    expect(areOperationsEqual(
      Object.assign(AF.createJoin([ Object.assign(pattern('a'), { metadata: { s: 'x' }}) ]), { metadata: { a: 1 }}),
      Object.assign(AF.createJoin([ Object.assign(pattern('a'), { metadata: { s: 'y' }}) ]), { metadata: { b: 2 }}),
    )).toBe(true);
    expect(areOperationsEqual(
      Object.assign(
        AF.createJoin([ <Algebra.Operation> { ...pattern('a'), metadata: { s: 'x' }} ]),
        { metadata: { a: 1 }},
      ),
      AF.createJoin([{ ...pattern('a') }]),
    )).toBe(true);
  });
});
