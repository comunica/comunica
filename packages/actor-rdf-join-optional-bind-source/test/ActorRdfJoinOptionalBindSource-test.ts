import type { IActionRdfJoin } from '@comunica/bus-rdf-join';
import type { MediatorRdfJoinSelectivity } from '@comunica/bus-rdf-join-selectivity';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IActionContext, IQuerySourceWrapper } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { assignOperationSource, getOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorRdfJoinOptionalBindSource } from '../lib/ActorRdfJoinOptionalBindSource';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory(DF);
const rowVariable = DF.variable(ActorRdfJoinOptionalBindSource.ROW_VARIABLE);

function meta(cardinality: number, variables: string[], canBeUndef = false): any {
  return {
    state: new MetadataValidationState(),
    cardinality: { type: 'estimate', value: cardinality },
    variables: variables.map(variable => ({ variable: DF.variable(variable), canBeUndef })),
  };
}

function findValues(operation: Algebra.Operation): Algebra.Values | undefined {
  if (operation.type === Algebra.Types.VALUES) {
    return <Algebra.Values> operation;
  }
  return [ (<any> operation).input ].flat().filter(Boolean)
    .map((input: Algebra.Operation) => findValues(input))
    .find(Boolean);
}

function sourceWithShape(joinBindings: boolean): any {
  return {
    source: {
      getSelectorShape: async() => ({ type: 'operation', operation: { operationType: 'wildcard' }, joinBindings }),
    },
  };
}

// ?c only occurs in the right operation of the OPTIONAL, so binding it would change the results
const nestedOptional = AF.createLeftJoin(
  AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b')),
  AF.createPattern(DF.variable('b'), DF.namedNode('ex:r'), DF.variable('c')),
);

describe('ActorRdfJoinOptionalBindSource', () => {
  let bus: any;
  let context: IActionContext;
  let mediatorJoinSelectivity: MediatorRdfJoinSelectivity;
  let mediatorQueryOperation: any;
  let actor: ActorRdfJoinOptionalBindSource;
  let operations: Algebra.Operation[];
  const right = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b'));

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    mediatorJoinSelectivity = <any> { mediate: async() => ({ selectivity: 0.8 }) };
    operations = [];
    // Joins each VALUES row with data that has a match for ex:a1, two for ex:a2, and ex:b0 for an unbound ?a
    const data: Record<string, string[]> = { 'ex:a1': [ 'ex:b1' ], 'ex:a2': [ 'ex:b2', 'ex:b3' ], '': [ 'ex:b0' ]};
    mediatorQueryOperation = {
      mediate: jest.fn(async({ operation }: { operation: Algebra.Operation }) => {
        operations.push(operation);
        // A materialized pattern of a binding with a blank node has a match for _:x, and a conflicting one for _:y
        if (operation.type === Algebra.Types.PATTERN) {
          const subject = (<Algebra.Pattern> operation).subject;
          const results = subject.equals(DF.blankNode('x')) ?
              [ BF.bindings([[ DF.variable('b'), DF.namedNode('ex:bx') ]]) ] :
              [ BF.bindings([
                [ DF.variable('a'), DF.namedNode('ex:other') ],
                [ DF.variable('b'), DF.namedNode('ex:by') ],
              ]) ];
          return { type: 'bindings', bindingsStream: new ArrayIterator(results, { autoStart: false }) };
        }
        const values = findValues(operation)!;
        const results = values.bindings.flatMap(row => (data[row.a?.value ?? ''] ?? [])
          .map(value => BF.bindings([
            ...Object.entries(row).map(([ key, term ]) => <[RDF.Variable, RDF.Term]> [ DF.variable(key), term ]),
            [ DF.variable('b'), DF.namedNode(value) ],
          ])));
        return { type: 'bindings', bindingsStream: new ArrayIterator(results, { autoStart: false }) };
      }),
    };
    actor = new ActorRdfJoinOptionalBindSource({
      name: 'actor',
      bus,
      selectivityModifier: 0.000_001,
      blockSize: 2,
      maxBlockBindings: 4,
      mediatorJoinSelectivity,
      mediatorQueryOperation,
    });
  });

  function createAction(left: RDF.Bindings[], expression?: Algebra.Expression): IActionRdfJoin {
    return {
      type: 'optional',
      entries: [
        {
          output: <any> {
            type: 'bindings',
            bindingsStream: new ArrayIterator(left, { autoStart: false }),
            metadata: async() => meta(left.length, [ 'a', 'c' ], true),
          },
          operation: AF.createPattern(DF.variable('a'), DF.namedNode('ex:q'), DF.variable('c')),
        },
        {
          output: <any> {
            type: 'bindings',
            bindingsStream: new ArrayIterator([], { autoStart: false }),
            metadata: async() => meta(10, [ 'a', 'b' ]),
          },
          operation: right,
        },
      ],
      expression,
      context,
    };
  }

  describe('joinValues', () => {
    const values = AF.createValues([ DF.variable('a'), rowVariable ], []);
    const pattern = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b'));
    const other = AF.createPattern(DF.variable('b'), DF.namedNode('ex:r'), DF.variable('c'));
    const usingA = AF.createTermExpression(DF.variable('a'));
    const usingC = AF.createTermExpression(DF.variable('c'));
    const patternUsingA = AF.createPattern(DF.variable('a'), DF.namedNode('ex:q'), DF.variable('d'));
    // ?a is bound in only one branch
    const maybeA = AF.createUnion([ pattern, other ]);
    const joinValues = (operation: Algebra.Operation): Algebra.Operation =>
      ActorRdfJoinOptionalBindSource.joinValues(AF, values, operation);
    const joined = AF.createJoin([ values, pattern ], false);

    it('should join values with an operation', () => {
      expect(joinValues(pattern)).toEqual(joined);
    });

    it('should join values with the inputs of a join', () => {
      expect(joinValues(AF.createJoin([ pattern, other ]))).toEqual(AF.createJoin([ values, pattern, other ], false));
    });

    it('should keep an operation with a source as a whole', () => {
      const operation = assignOperationSource(AF.createLeftJoin(pattern, other), sourceWithShape(true));
      expect(joinValues(operation)).toEqual(AF.createJoin([ values, operation ], false));
    });

    it('should join values with each branch of a union', () => {
      expect(joinValues(AF.createUnion([ pattern, other ])))
        .toEqual(AF.createUnion([ joined, AF.createJoin([ values, other ], false) ], false));
    });

    it('should join values with the input of a BIND that only uses them where its input binds them', () => {
      expect(joinValues(AF.createExtend(pattern, DF.variable('x'), usingA)))
        .toEqual(AF.createExtend(joined, DF.variable('x'), usingA));
    });

    it('should not join values with the input of a BIND that binds them or that its input may leave unbound', () => {
      for (const operation of [
        AF.createExtend(pattern, DF.variable('a'), usingC),
        AF.createExtend(other, DF.variable('x'), usingA),
        AF.createExtend(maybeA, DF.variable('x'), usingA),
      ]) {
        expect(joinValues(operation)).toEqual(AF.createJoin([ values, operation ], false));
      }
    });

    it('should join values with the input of a FILTER that only uses them where its input binds them', () => {
      expect(joinValues(AF.createFilter(pattern, usingA))).toEqual(AF.createFilter(joined, usingA));
      for (const filter of [ AF.createFilter(other, usingA), AF.createFilter(maybeA, usingA) ]) {
        expect(joinValues(filter)).toEqual(AF.createJoin([ values, filter ], false));
      }
    });

    it('should join values with the left input of an OPTIONAL that binds the ones its right input uses', () => {
      expect(joinValues(AF.createLeftJoin(pattern, other, usingC)))
        .toEqual(AF.createLeftJoin(joined, other, usingC));
      expect(joinValues(AF.createLeftJoin(pattern, patternUsingA, usingA)))
        .toEqual(AF.createLeftJoin(joined, patternUsingA, usingA));
      for (const operation of [
        AF.createLeftJoin(other, pattern),
        AF.createLeftJoin(other, patternUsingA),
        AF.createLeftJoin(other, other, usingA),
        AF.createLeftJoin(maybeA, patternUsingA),
      ]) {
        expect(joinValues(operation)).toEqual(AF.createJoin([ values, operation ], false));
      }
    });

    it('should join values with the left input of a MINUS that binds the ones its right input uses', () => {
      expect(joinValues(AF.createMinus(pattern, other))).toEqual(AF.createMinus(joined, other));
      expect(joinValues(AF.createMinus(pattern, patternUsingA))).toEqual(AF.createMinus(joined, patternUsingA));
      for (const minus of [ AF.createMinus(other, pattern), AF.createMinus(maybeA, patternUsingA) ]) {
        expect(joinValues(minus)).toEqual(AF.createJoin([ values, minus ], false));
      }
    });
  });

  describe('getSourceOperations', () => {
    const sourceA = <IQuerySourceWrapper> <any> { source: 'a' };
    const sourceB = <IQuerySourceWrapper> <any> { source: 'b' };
    const pattern = (predicate: string): Algebra.Pattern =>
      AF.createPattern(DF.variable('s'), DF.namedNode(predicate), DF.variable('o'));

    it('should return an operation with a source without descending into it', () => {
      const operation = assignOperationSource(AF.createJoin([ assignOperationSource(pattern('p'), sourceB) ]), sourceA);
      expect(ActorRdfJoinOptionalBindSource.getSourceOperations(operation)).toEqual([ operation ]);
    });

    it('should return the nested operations with a source', () => {
      const a = assignOperationSource(pattern('p'), sourceA);
      const b = assignOperationSource(pattern('q'), sourceB);
      expect(ActorRdfJoinOptionalBindSource.getSourceOperations(AF.createLeftJoin(
        AF.createJoin([ a, pattern('r') ]),
        AF.createFilter(b, AF.createTermExpression(DF.variable('o'))),
      ))).toEqual([ a, b ]);
    });

    it('should not return operations within expressions', () => {
      const exists = AF.createExistenceExpression(false, assignOperationSource(pattern('q'), sourceB));
      expect(ActorRdfJoinOptionalBindSource.getSourceOperations(AF.createFilter(pattern('p'), exists))).toEqual([]);
    });
  });

  describe('getBindableVariables', () => {
    const variables = [ DF.variable('a'), DF.variable('c'), DF.variable('x') ];

    it('should return the variables of the operation that it can be bound on', () => {
      expect(ActorRdfJoinOptionalBindSource.getBindableVariables(right, variables)).toEqual([ DF.variable('a') ]);
      expect(ActorRdfJoinOptionalBindSource.getBindableVariables(nestedOptional, variables))
        .toEqual([ DF.variable('a') ]);
    });

    it('should return all variables of an operation with a source', () => {
      expect(ActorRdfJoinOptionalBindSource
        .getBindableVariables(assignOperationSource(nestedOptional, sourceWithShape(true)), variables))
        .toEqual([ DF.variable('a'), DF.variable('c') ]);
    });
  });

  describe('getKey', () => {
    it('should distinguish quoted triples with the same string', () => {
      const [ s, p ] = [ DF.namedNode('s'), DF.namedNode('p') ];
      const keys = [ DF.quad(s, p, DF.variable('o')), DF.quad(s, p, DF.namedNode('?o')) ]
        .map(a => ActorRdfJoinOptionalBindSource.getKey(BF.fromRecord({ a }), [ DF.variable('a') ]));
      expect(keys[0]).not.toEqual(keys[1]);
    });
  });

  describe('test', () => {
    it('should reject a right operation with the target of a SERVICE SILENT clause as source', async() => {
      const action = createAction([]);
      action.entries[1].operation = assignOperationSource(right, {
        ...sourceWithShape(true),
        context: new ActionContext({ [KeysQueryOperation.silent.name]: true }),
      });
      await expect(actor.test(action)).resolves
        .toFailTest('actor can not push bindings into the target of a SERVICE SILENT clause.');
    });
  });

  describe('getJoinCoefficients', () => {
    it('should reject an empty right entry', async() => {
      const action = createAction([]);
      action.entries[1].operation = assignOperationSource(right, sourceWithShape(true));
      await expect(actor.getJoinCoefficients(action, { metadatas: [ meta(2, [ 'a' ]), meta(0, [ 'a', 'b' ]) ]}))
        .resolves.toFailTest('Actor actor can not bind on an empty right entry');
    });

    it('should accept a right operation with a single source that accepts bindings', async() => {
      const action = createAction([]);
      action.entries[1].operation = assignOperationSource(right, sourceWithShape(true));
      await expect(actor.getJoinCoefficients(action, { metadatas: [ meta(2, [ 'a' ]), meta(10, [ 'a', 'b' ]) ]}))
        .resolves.toPassTest({
          iterations: 2 * (1 + 10 * 0.8 * 0.000_001 / 2),
          persistedItems: 0,
          blockingItems: 0,
          requestTime: 0,
        });
    });

    it('should reject a right operation that can not be bound on any variable', async() => {
      const action = createAction([]);
      action.entries[1].operation = nestedOptional;
      await expect(actor.getJoinCoefficients(action, { metadatas: [ meta(2, [ 'c' ]), meta(10, [ 'a', 'b', 'c' ]) ]}))
        .resolves.toFailTest('Actor actor can not bind any variable into the right entry');
    });

    it('should reject a right operation with a single source that does not accept bindings', async() => {
      const action = createAction([]);
      action.entries[1].operation = assignOperationSource(right, sourceWithShape(false));
      await expect(actor.getJoinCoefficients(action, { metadatas: [ meta(2, [ 'a' ]), meta(10, [ 'a', 'b' ]) ]}))
        .resolves.toFailTest('Actor actor detected no source that can handle passing down join bindings');
    });

    it('should reject a right operation without a source that accepts bindings', async() => {
      const action = createAction([]);
      action.entries[1].operation = AF.createJoin([
        assignOperationSource(right, sourceWithShape(false)),
        AF.createPattern(DF.variable('b'), DF.namedNode('ex:r'), DF.variable('c')),
      ]);
      await expect(actor.getJoinCoefficients(action, { metadatas: [ meta(2, [ 'a' ]), meta(10, [ 'a', 'b' ]) ]}))
        .resolves.toFailTest('Actor actor detected no source that can handle passing down join bindings');
    });

    it('should estimate one request per block, and count each left binding', async() => {
      const action = createAction([]);
      action.entries[1].operation = AF.createUnion([
        assignOperationSource(right, sourceWithShape(false)),
        AF.createExtend(
          assignOperationSource(right, sourceWithShape(true)),
          DF.variable('x'),
          AF.createTermExpression(DF.literal('1')),
        ),
      ]);
      await expect(actor.getJoinCoefficients(action, {
        metadatas: [ meta(4, [ 'a' ]), meta(10, [ 'a', 'b' ]) ],
      })).resolves.toPassTest({
        iterations: 4 * (1 + 10 * 0.8 * 0.000_001 / 2),
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 0,
      });
    });
  });

  describe('getOutput', () => {
    it('should join blocks with the right operation, and add left bindings without results', async() => {
      const a1 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('c'), DF.literal('1') ]]);
      const a1Again = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('c'), DF.literal('2') ]]);
      const a2 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a2') ]]);
      const a3 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a3') ]]);
      const blank = BF.bindings([[ DF.variable('a'), DF.blankNode('x') ]]);
      const unbound = BF.bindings([[ DF.variable('c'), DF.literal('3') ]]);
      const action = createAction([ a1, a1Again, a2, a3, blank, unbound ]);
      const { result } = await (<any> actor).getOutput(action);
      expect(action.entries[1].output.bindingsStream.destroyed).toBe(true);
      await expect((result).bindingsStream.toArray()).resolves.toEqualBindingsArray([
        a1.set(DF.variable('b'), DF.namedNode('ex:b1')),
        a1Again.set(DF.variable('b'), DF.namedNode('ex:b1')),
        a2.set(DF.variable('b'), DF.namedNode('ex:b2')),
        a2.set(DF.variable('b'), DF.namedNode('ex:b3')),
        a3,
        blank.set(DF.variable('b'), DF.namedNode('ex:bx')),
        unbound.set(DF.variable('b'), DF.namedNode('ex:b0')),
      ], true);
      // Blocks of at most two distinct keys, of which the bindings with the same key share a row.
      // The first block holds at most two bindings.
      expect(operations
        .filter(operation => operation.type === Algebra.Types.JOIN)
        .map(operation => (<Algebra.Values> (<Algebra.Join> operation).input[0]).bindings))
        .toEqual([
          [{ a: DF.namedNode('ex:a1'), [rowVariable.value]: DF.literal('0') }],
          [
            { a: DF.namedNode('ex:a2'), [rowVariable.value]: DF.literal('0') },
            { a: DF.namedNode('ex:a3'), [rowVariable.value]: DF.literal('1') },
          ],
          [{ [rowVariable.value]: DF.literal('0') }],
        ]);
      expect((<Algebra.Values> (<Algebra.Join> operations[0]).input[0]).variables)
        .toEqual([ DF.variable('a'), rowVariable ]);
      expect((<Algebra.Join> operations[0]).input[1]).toBe(right);
      await expect((result).metadata()).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: expect.any(Number) },
        variables: [
          { variable: DF.variable('a'), canBeUndef: true },
          { variable: DF.variable('c'), canBeUndef: true },
          { variable: DF.variable('b'), canBeUndef: true },
        ],
      });
    });

    it('should join the blocks in the buffer in parallel', async() => {
      const mediate = mediatorQueryOperation.mediate.getMockImplementation();
      let pending = 0;
      let maxPending = 0;
      mediatorQueryOperation.mediate.mockImplementation(async(action: any) => {
        pending++;
        maxPending = Math.max(maxPending, pending);
        await new Promise(resolve => setTimeout(resolve, 10));
        pending--;
        return mediate(action);
      });
      const a1 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]);
      const a2 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a2') ]]);
      const a3 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a3') ]]);
      const { result } = await (<any> actor).getOutput(createAction([ a1, a2, a3 ]));
      await expect(result.bindingsStream.toArray()).resolves.toHaveLength(4);
      expect(maxPending).toBe(2);
    });

    it('should join blocks with a right operation with a single source as a whole', async() => {
      const source = <any> { source: {}};
      const union = assignOperationSource(AF.createUnion([
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('b')),
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.variable('b')),
      ]), source);
      const action = createAction([ BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]) ]);
      action.entries[1].operation = union;
      jest.spyOn(mediatorQueryOperation, 'mediate').mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([], { autoStart: false }),
      }));
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream.toArray()).resolves.toHaveLength(1);
      const operation = mediatorQueryOperation.mediate.mock.calls[0][0].operation;
      expect(operation.type).toBe(Algebra.Types.JOIN);
      expect(operation.input).toHaveLength(2);
      expect(operation.input[1]).toBe(union);
      expect(getOperationSource(operation.input[1])).toBe(source);
    });

    it('should filter the joined block by the expression', async() => {
      const expression = AF.createTermExpression(DF.variable('c'));
      const a1 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('c'), DF.literal('1') ]]);
      const { result } = await (<any> actor).getOutput(createAction([ a1 ], expression));
      await expect((result).bindingsStream.toArray()).resolves.toHaveLength(1);
      expect(operations[0].type).toBe(Algebra.Types.FILTER);
      expect((<Algebra.Filter> operations[0]).expression).toBe(expression);
      // Variables of the expression are passed as well
      expect((<Algebra.Values> (<Algebra.Join> (<Algebra.Filter> operations[0]).input).input[0]).variables)
        .toEqual([ DF.variable('a'), DF.variable('c'), rowVariable ]);
    });

    it('should only pass variables the right operation can be bound on, and those of the expression', async() => {
      const a1 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ], [ DF.variable('c'), DF.literal('1') ]]);
      const action = createAction([ a1 ]);
      action.entries[1].operation = nestedOptional;
      await (await (<any> actor).getOutput(action)).result.bindingsStream.toArray();
      const withExpression = createAction([ a1 ], AF.createTermExpression(DF.variable('c')));
      withExpression.entries[1].operation = nestedOptional;
      await (await (<any> actor).getOutput(withExpression)).result.bindingsStream.toArray();
      expect(findValues(operations[0])!.variables).toEqual([ DF.variable('a'), rowVariable ]);
      expect(findValues(operations[1])!.variables).toEqual([ DF.variable('a'), DF.variable('c'), rowVariable ]);
    });

    it('should join blocks with each branch of a union', async() => {
      const branch1 = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('b'));
      const branch2 = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p2'), DF.variable('b'));
      const action = createAction([
        BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]),
        BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a2') ]]),
      ]);
      action.entries[1].operation = AF.createUnion([ branch1, branch2 ]);
      jest.spyOn(mediatorQueryOperation, 'mediate').mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('ex:a2') ],
            [ DF.variable('b'), DF.namedNode('ex:b2') ],
            [ rowVariable, DF.literal('1') ],
          ]),
        ], { autoStart: false }),
      }));
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream.toArray()).resolves.toEqualBindingsArray([
        BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]),
        BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a2') ], [ DF.variable('b'), DF.namedNode('ex:b2') ]]),
      ]);
      const operation = mediatorQueryOperation.mediate.mock.calls[0][0].operation;
      const values = AF.createValues([ DF.variable('a'), rowVariable ], [
        { a: DF.namedNode('ex:a1'), [rowVariable.value]: DF.literal('0') },
        { a: DF.namedNode('ex:a2'), [rowVariable.value]: DF.literal('1') },
      ]);
      expect(operation).toEqual(AF.createUnion([
        AF.createJoin([ values, branch1 ]),
        AF.createJoin([ values, branch2 ]),
      ]));
    });

    it('should keep the source annotation of union branches that are joins', async() => {
      const source = <any> { source: {}};
      const branch1 = assignOperationSource(AF.createJoin([
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('x')),
        AF.createPattern(DF.variable('x'), DF.namedNode('ex:p2'), DF.variable('b')),
      ]), source);
      const branch2 = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p3'), DF.variable('b'));
      const action = createAction([ BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]) ]);
      action.entries[1].operation = AF.createUnion([ branch1, branch2 ]);
      jest.spyOn(mediatorQueryOperation, 'mediate').mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([], { autoStart: false }),
      }));
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream.toArray()).resolves.toHaveLength(1);
      const operation = mediatorQueryOperation.mediate.mock.calls[0][0].operation;
      expect(operation.input[0].input).toHaveLength(2);
      expect(operation.input[0].input[1]).toBe(branch1);
      expect(getOperationSource(operation.input[0].input[1])).toBe(source);
    });

    it('should join the inputs of a right operation that is a join without source with the block', async() => {
      const pattern1 = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p1'), DF.variable('x'));
      const pattern2 = AF.createPattern(DF.variable('x'), DF.namedNode('ex:p2'), DF.variable('b'));
      const action = createAction([ BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]) ]);
      action.entries[1].operation = AF.createJoin([ pattern1, pattern2 ]);
      jest.spyOn(mediatorQueryOperation, 'mediate').mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([], { autoStart: false }),
      }));
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream.toArray()).resolves.toHaveLength(1);
      const operation = mediatorQueryOperation.mediate.mock.calls[0][0].operation;
      expect(operation.type).toBe(Algebra.Types.JOIN);
      expect(operation.input).toHaveLength(3);
      expect(operation.input[1]).toBe(pattern1);
      expect(operation.input[2]).toBe(pattern2);
    });

    it('should bind bindings with blank nodes into the right operation one by one', async() => {
      const blank = BF.bindings([[ DF.variable('a'), DF.blankNode('x') ], [ DF.variable('c'), DF.literal('1') ]]);
      const blankAgain = BF.bindings([[ DF.variable('a'), DF.blankNode('x') ], [ DF.variable('c'), DF.literal('2') ]]);
      const { result } = await (<any> actor).getOutput(createAction([ blank, blankAgain ]));
      await expect((result).bindingsStream.toArray()).resolves.toEqualBindingsArray([
        blank.set(DF.variable('b'), DF.namedNode('ex:bx')),
        blankAgain.set(DF.variable('b'), DF.namedNode('ex:bx')),
      ]);
      // Bindings with the same values share the evaluation, and no VALUES are evaluated
      expect(operations).toEqual([
        AF.createPattern(DF.blankNode('x'), DF.namedNode('ex:p'), DF.variable('b')),
      ]);
    });

    it('should only bind the variables that the right operation can be bound on one by one', async() => {
      const blank = BF.bindings([[ DF.variable('a'), DF.blankNode('x') ], [ DF.variable('c'), DF.literal('1') ]]);
      const action = createAction([ blank ]);
      action.entries[1].operation = nestedOptional;
      mediatorQueryOperation.mediate.mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([], { autoStart: false }),
      }));
      const { result } = await (<any> actor).getOutput(action);
      await expect((result).bindingsStream.toArray()).resolves.toEqualBindingsArray([ blank ]);
      expect(mediatorQueryOperation.mediate.mock.calls[0][0].operation).toEqual(AF.createLeftJoin(
        AF.createPattern(DF.blankNode('x'), DF.namedNode('ex:p'), DF.variable('b')),
        AF.createPattern(DF.variable('b'), DF.namedNode('ex:r'), DF.variable('c')),
      ));
    });

    it('should bind bindings with blank nodes into the right operation and the expression', async() => {
      const expression = AF.createOperatorExpression('bound', [ AF.createTermExpression(DF.variable('c')) ]);
      const blank = BF.bindings([[ DF.variable('a'), DF.blankNode('x') ], [ DF.variable('c'), DF.literal('1') ]]);
      mediatorQueryOperation.mediate.mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([ BF.bindings([[ DF.variable('b'), DF.namedNode('ex:bx') ]]) ], {
          autoStart: false,
        }),
      }));
      const { result } = await (<any> actor).getOutput(createAction([ blank ], expression));
      await expect((result).bindingsStream.toArray()).resolves.toEqualBindingsArray([
        blank.set(DF.variable('b'), DF.namedNode('ex:bx')),
      ]);
      // The filter is materialized as by the optional bind join
      expect(mediatorQueryOperation.mediate).toHaveBeenCalledTimes(1);
      const operation = mediatorQueryOperation.mediate.mock.calls[0][0].operation;
      expect(operation.type).toBe(Algebra.Types.FILTER);
    });

    it('should keep left bindings of which all results conflict', async() => {
      const blank = BF.bindings([[ DF.variable('a'), DF.blankNode('y') ]]);
      const { result } = await (<any> actor).getOutput(createAction([ blank ]));
      await expect((result).bindingsStream.toArray()).resolves.toEqualBindingsArray([ blank ]);
    });

    it('should emit errors of evaluating a block', async() => {
      jest.spyOn(mediatorQueryOperation, 'mediate').mockImplementation(async() => {
        throw new Error('block failed');
      });
      const a1 = BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]);
      const { result } = await (<any> actor).getOutput(createAction([ a1 ]));
      await expect((result).bindingsStream.toArray()).rejects.toThrow('block failed');
    });
  });
});
