import { ActorRdfJoinMultiBindSource } from '@comunica/actor-rdf-join-inner-multi-bind-source';
import type { IActionRdfJoin } from '@comunica/bus-rdf-join';
import type { MediatorRdfJoinSelectivity } from '@comunica/bus-rdf-join-selectivity';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IActionContext, IQuerySourceWrapper } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator, TransformIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorRdfJoinOptionalBindSource } from '../lib/ActorRdfJoinOptionalBindSource';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory(DF);

function meta(cardinality: number, variables: string[], requestTime?: number): any {
  return {
    state: new MetadataValidationState(),
    cardinality: { type: 'estimate', value: cardinality },
    requestTime,
    pageSize: requestTime === undefined ? undefined : 100,
    variables: variables.map(variable => ({ variable: DF.variable(variable), canBeUndef: false })),
  };
}

describe('ActorRdfJoinOptionalBindSource', () => {
  let bus: any;
  let context: IActionContext;
  let mediatorJoinSelectivity: MediatorRdfJoinSelectivity;
  let actor: ActorRdfJoinOptionalBindSource;
  let calls: { operation: Algebra.Operation; bindings: RDF.Bindings[]; context: IActionContext }[];
  let source: IQuerySourceWrapper;
  let sourceTriplePattern: IQuerySourceWrapper;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    mediatorJoinSelectivity = <any> { mediate: async() => ({ selectivity: 0.8 }) };
    actor = new ActorRdfJoinOptionalBindSource({
      name: 'actor',
      bus,
      selectivityModifier: 0.000_001,
      blockSize: 2,
      maxBlockBindings: 1024,
      mediatorJoinSelectivity,
    });
    calls = [];
    // A source with a match for ex:a1 and two matches for ex:a2, as a SPARQL endpoint joins VALUES
    const data: Record<string, string[]> = { 'ex:a1': [ 'ex:b1' ], 'ex:a2': [ 'ex:b2', 'ex:b3' ]};
    source = <any> {
      source: {
        getSelectorShape: async() => ({
          type: 'operation',
          operation: { operationType: 'wildcard' },
          joinBindings: true,
        }),
        queryBindings(operation: Algebra.Operation, ctx: IActionContext, options: any) {
          return new TransformIterator(async() => {
            const bindings: RDF.Bindings[] = await options.joinBindings.bindings.toArray();
            calls.push({ operation, bindings, context: ctx });
            const results = bindings.flatMap(binding => (data[binding.get(DF.variable('a'))?.value ?? ''] ?? [])
              .map(value => binding.set(DF.variable('b'), DF.namedNode(value))));
            return new ArrayIterator(results, { autoStart: false });
          }, { autoStart: false });
        },
      },
    };
    sourceTriplePattern = <any> {
      source: {
        getSelectorShape: async() => ({
          type: 'operation',
          operation: { operationType: 'type', type: Algebra.Types.PATTERN },
          joinBindings: true,
        }),
      },
    };
  });

  function getAction(
    left: RDF.Bindings[],
    rightSource: IQuerySourceWrapper | undefined,
    expression?: Algebra.Expression,
  ): IActionRdfJoin {
    const right = AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b'));
    return {
      type: 'optional',
      entries: [
        {
          output: <any> {
            type: 'bindings',
            bindingsStream: new ArrayIterator(left, { autoStart: false }),
            metadata: async() => meta(left.length, [ 'a', 'x' ]),
          },
          operation: AF.createPattern(DF.variable('x'), DF.namedNode('ex:q'), DF.variable('a')),
        },
        {
          output: <any> {
            type: 'bindings',
            bindingsStream: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
            metadata: async() => meta(100, [ 'a', 'b' ]),
          },
          operation: rightSource ? assignOperationSource(right, rightSource) : right,
        },
      ],
      expression,
      context,
    };
  }

  function row(a: RDF.Term, x: string): RDF.Bindings {
    return BF.bindings([[ DF.variable('a'), a ], [ DF.variable('x'), DF.namedNode(x) ]]);
  }

  describe('getJoinCoefficients', () => {
    it('rejects an empty right entry', async() => {
      await expect(actor.getJoinCoefficients(getAction([], source), {
        metadatas: [ meta(10, [ 'a', 'x' ]), meta(0, [ 'a', 'b' ]) ],
      })).resolves.toFailTest('Actor actor can not bind on an empty right entry');
    });

    it('rejects a right operation without source', async() => {
      await expect(actor.getJoinCoefficients(getAction([], undefined), {
        metadatas: [ meta(10, [ 'a', 'x' ]), meta(100, [ 'a', 'b' ]) ],
      })).resolves.toFailTest('Actor actor can only bind on a right operation with a source annotation');
    });

    it('rejects a source that can not handle join bindings for the operation', async() => {
      const action = getAction([], sourceTriplePattern, AF.createTermExpression(DF.literal('true')));
      await expect(actor.getJoinCoefficients(action, {
        metadatas: [ meta(10, [ 'a', 'x' ]), meta(100, [ 'a', 'b' ]) ],
      })).resolves.toFailTest('Actor actor detected a source that can not handle passing down join bindings');
    });

    it('rejects operations that can not be bound', async() => {
      const action = getAction([], source);
      action.entries[1].operation = assignOperationSource(
        AF.createExtend(action.entries[1].operation, DF.variable('c'), AF.createTermExpression(DF.literal('c'))),
        source,
      );
      await expect(actor.getJoinCoefficients(action, {
        metadatas: [ meta(10, [ 'a', 'x' ]), meta(100, [ 'a', 'b' ]) ],
      })).resolves.toFailTest('Actor actor can not bind on Extend, Group, or conflicting LeftJoin/Minus operations');
    });

    it('rejects expressions over variables of the left entry', async() => {
      await expect(actor.getJoinCoefficients(getAction([], source, AF.createOperatorExpression('>', [
        AF.createTermExpression(DF.variable('b')),
        AF.createTermExpression(DF.variable('x')),
      ])), {
        metadatas: [ meta(10, [ 'a', 'x' ]), meta(100, [ 'a', 'b' ]) ],
      })).resolves.toFailTest('Actor actor can not bind with an expression over variables of the left entry');
    });

    it('accepts expressions over variables of the right entry only', async() => {
      await expect(actor.getJoinCoefficients(getAction([], source, AF.createOperatorExpression('>', [
        AF.createTermExpression(DF.variable('b')),
        AF.createTermExpression(DF.literal('1')),
      ])), {
        metadatas: [ meta(10, [ 'a', 'x' ]), meta(100, [ 'a', 'b' ]) ],
      })).resolves.toPassTest(expect.anything());
    });

    it('costs one request per block, and counts each left binding', async() => {
      await expect(actor.getJoinCoefficients(getAction([], source), {
        metadatas: [ meta(10, [ 'a', 'x' ], 2), meta(100, [ 'a', 'b' ], 4) ],
      })).resolves.toPassTest({
        iterations: 10 * (1 + 100 * 0.8 * 0.000_001 / 2),
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 0 + 10 * ((2 / 100) + (0 + 0.8 * 0.000_001 * 100 * (4 / 100)) / 2),
      });
    });
  });

  describe('getOutput', () => {
    it('joins blocks of left bindings in the source, and adds the left bindings without results', async() => {
      const action = getAction([
        row(DF.namedNode('ex:a1'), 'ex:x1'),
        row(DF.namedNode('ex:a0'), 'ex:x2'),
        row(DF.namedNode('ex:a2'), 'ex:x3'),
      ], source);
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream).toEqualBindingsStream([
        row(DF.namedNode('ex:a1'), 'ex:x1').set(DF.variable('b'), DF.namedNode('ex:b1')),
        row(DF.namedNode('ex:a0'), 'ex:x2'),
        row(DF.namedNode('ex:a2'), 'ex:x3').set(DF.variable('b'), DF.namedNode('ex:b2')),
        row(DF.namedNode('ex:a2'), 'ex:x3').set(DF.variable('b'), DF.namedNode('ex:b3')),
      ], true);
      expect(action.entries[1].output.bindingsStream.destroyed).toBe(true);
      expect(calls).toHaveLength(2);
      expect(calls[0].operation).toBe(action.entries[1].operation);
      expect(calls[0].bindings).toHaveLength(2);
      expect(calls[0].context).toBe(context);
      await expect(result.metadata()).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: expect.any(Number) },
        variables: [
          { variable: DF.variable('a'), canBeUndef: false },
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('b'), canBeUndef: true },
        ],
      });
    });

    it('joins the blocks in the buffer in parallel', async() => {
      const action = getAction([
        row(DF.namedNode('ex:a1'), 'ex:x1'),
        row(DF.namedNode('ex:a0'), 'ex:x2'),
        row(DF.namedNode('ex:a2'), 'ex:x3'),
      ], source);
      const queryBindings = source.source.queryBindings.bind(source.source);
      let pending = 0;
      let maxPending = 0;
      source.source.queryBindings = <any> ((operation: any, ctx: any, options: any) => {
        pending++;
        maxPending = Math.max(maxPending, pending);
        return new TransformIterator(async() => {
          await new Promise(resolve => setTimeout(resolve, 10));
          const results = await queryBindings(operation, ctx, options).toArray();
          pending--;
          return new ArrayIterator(results, { autoStart: false });
        }, { autoStart: false });
      });
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream.toArray()).resolves.toHaveLength(4);
      expect(maxPending).toBe(2);
    });

    it('emits errors of the source', async() => {
      const action = getAction([ row(DF.namedNode('ex:a1'), 'ex:x1') ], source);
      source.source.queryBindings = <any> (() => new TransformIterator(
        () => Promise.reject(new Error('source error')),
        { autoStart: false },
      ));
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream.toArray()).rejects.toThrow('source error');
    });

    it('passes the join expression to the source as a filter, and the source context', async() => {
      source.context = new ActionContext({ x: 'y' });
      const expression = AF.createTermExpression(DF.literal('true'));
      const action = getAction([ row(DF.namedNode('ex:a1'), 'ex:x1') ], source, expression);
      const { result } = await (<any> actor).getOutput(action);
      await result.bindingsStream.toArray();
      expect(calls[0].operation.type).toBe(Algebra.Types.FILTER);
      expect(calls[0].context.get(<any> { name: 'x' })).toBe('y');
    });

    it('only passes the distinct values of the operation variables if all bindings bind them', async() => {
      const action = getAction([
        row(DF.namedNode('ex:a1'), 'ex:x1'),
        row(DF.namedNode('ex:a1'), 'ex:x2'),
        row(DF.namedNode('ex:a2'), 'ex:x3'),
      ], source);
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream).toEqualBindingsStream([
        row(DF.namedNode('ex:a1'), 'ex:x1').set(DF.variable('b'), DF.namedNode('ex:b1')),
        row(DF.namedNode('ex:a1'), 'ex:x2').set(DF.variable('b'), DF.namedNode('ex:b1')),
        row(DF.namedNode('ex:a2'), 'ex:x3').set(DF.variable('b'), DF.namedNode('ex:b2')),
        row(DF.namedNode('ex:a2'), 'ex:x3').set(DF.variable('b'), DF.namedNode('ex:b3')),
      ], true);
      // The first block holds 2 bindings with the same value
      expect(calls.map(call => call.bindings)).toEqual([
        [ BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]) ],
        [ BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a2') ]]) ],
      ]);
    });

    it('fills blocks with distinct values of the operation variables, up to a maximum of bindings', async() => {
      actor = new ActorRdfJoinOptionalBindSource({
        name: 'actor',
        bus,
        selectivityModifier: 0.000_001,
        blockSize: 2,
        maxBlockBindings: 4,
        mediatorJoinSelectivity,
      });
      const action = getAction([
        row(DF.namedNode('ex:a1'), 'ex:x1'),
        row(DF.namedNode('ex:a1'), 'ex:x2'),
        row(DF.namedNode('ex:a2'), 'ex:x3'),
        row(DF.namedNode('ex:a1'), 'ex:x4'),
        row(DF.namedNode('ex:a2'), 'ex:x5'),
        row(DF.namedNode('ex:a0'), 'ex:x6'),
        row(DF.namedNode('ex:a0'), 'ex:x7'),
        row(DF.namedNode('ex:a0'), 'ex:x8'),
        row(DF.namedNode('ex:a0'), 'ex:x9'),
        row(DF.namedNode('ex:a0'), 'ex:x10'),
      ], source);
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream.toArray()).resolves.toHaveLength(12);
      // The first block holds at most 2 bindings, and this maximum doubles up to 4
      expect(calls.map(call => call.bindings.map(binding => binding.get(DF.variable('a'))!.value))).toEqual([
        [ 'ex:a1' ],
        [ 'ex:a2', 'ex:a1' ],
        [ 'ex:a0' ],
        [ 'ex:a0' ],
      ]);
    });

    it('does not pass bindings with blank nodes for operation variables, and passes others as IRIs', async() => {
      // The binding without ?a makes the first block of 2 bindings be passed as a whole
      const withoutA = BF.bindings([[ DF.variable('y'), DF.literal('no a') ]]);
      const action = getAction([
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('ex:a1') ],
          [ DF.variable('x'), DF.blankNode('x') ],
          [ DF.variable('y'), DF.literal('y') ],
        ]),
        withoutA,
        row(DF.blankNode('a'), 'ex:x1'),
      ], source);
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream).toEqualBindingsStream([
        row(DF.blankNode('a'), 'ex:x1'),
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('ex:a1') ],
          [ DF.variable('x'), DF.blankNode('x') ],
          [ DF.variable('y'), DF.literal('y') ],
          [ DF.variable('b'), DF.namedNode('ex:b1') ],
        ]),
        withoutA,
      ], true);
      expect(calls).toHaveLength(1);
      expect(calls[0].bindings).toHaveLength(2);
      expect(calls[0].bindings[0].get(DF.variable('x')))
        .toEqual(DF.namedNode(`${ActorRdfJoinMultiBindSource.BLANK_NODE_IRI_PREFIX}0`));
    });

    it('does not pass variables that are not in scope of the operation', async() => {
      const left = BF.bindings([
        [ DF.variable('a'), DF.namedNode('ex:a1') ],
        [ DF.variable('x'), DF.blankNode('x') ],
      ]);
      const action = getAction([ left ], source);
      // The operation only projects ?a and ?b, so its ?x is not the ?x of the left bindings
      action.entries[1].operation = assignOperationSource(AF.createProject(AF.createJoin([
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('b')),
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:r'), DF.variable('x')),
      ]), [ DF.variable('a'), DF.variable('b') ]), source);
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream).toEqualBindingsStream([
        left.set(DF.variable('b'), DF.namedNode('ex:b1')),
      ]);
      expect(calls[0].bindings).toEqual([ BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a1') ]]) ]);
    });

    it('does not query if all bindings of a block have blank nodes for operation variables', async() => {
      const action = getAction([ row(DF.blankNode('a'), 'ex:x1') ], source);
      const { result } = await (<any> actor).getOutput(action);
      await expect(result.bindingsStream).toEqualBindingsStream([ row(DF.blankNode('a'), 'ex:x1') ]);
      expect(calls).toHaveLength(0);
    });
  });
});
