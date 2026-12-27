import type { IActionRdfJoin } from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type {
  Bindings,
  IActionContext,
  IJoinEntry,
  MetadataBindings,
  MetadataVariable,
  TermsOrder,
} from '@comunica/types';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import arrayifyStream from 'arrayify-stream';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorRdfJoinMultiMerge } from '../lib/ActorRdfJoinMultiMerge';
import { MultiMergeJoinIterator } from '../lib/MultiMergeJoinIterator';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);

function variable(name: string, canBeUndef = false): MetadataVariable {
  return { variable: DF.variable(name), canBeUndef };
}

function order(name: string, direction: 'asc' | 'desc' = 'asc'): TermsOrder<RDF.Variable> {
  return [{ term: DF.variable(name), direction }];
}

function orders(...names: string[]): TermsOrder<RDF.Variable> {
  return names.flatMap(name => order(name));
}

function metadata(
  cardinality: number,
  variables: MetadataVariable[],
  termOrder?: TermsOrder<RDF.Variable>,
  canSeek?: boolean,
): MetadataBindings {
  return {
    state: new MetadataValidationState(),
    cardinality: { type: 'estimate', value: cardinality },
    pageSize: 100,
    requestTime: 0,
    termOrder,
    canSeek,
    variables,
  };
}

function entry(bindings: Bindings[], meta: MetadataBindings): IJoinEntry {
  return {
    output: {
      type: 'bindings',
      bindingsStream: new ArrayIterator<Bindings>(bindings, { autoStart: false }),
      metadata: () => Promise.resolve(meta),
    },
    operation: <any> { type: 'nop' },
  };
}

function bind(values: Record<string, string>): Bindings {
  return BF.bindings(Object.entries(values).map(([ name, value ]) => [ DF.variable(name), DF.literal(value) ]));
}

describe('ActorRdfJoinMultiMerge', () => {
  let bus: any;
  let context: IActionContext;
  let mediatorJoinSelectivity: any;
  let mediatorJoin: any;
  let actor: ActorRdfJoinMultiMerge;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    mediatorJoinSelectivity = { mediate: async() => ({ selectivity: 1 }) };
    mediatorJoin = {
      mediate: jest.fn(async(action: IActionRdfJoin) => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([], { autoStart: false }),
        metadata: async() => metadata(0, []),
        entries: action.entries,
      })),
    };
    actor = new ActorRdfJoinMultiMerge({ name: 'actor', bus, mediatorJoinSelectivity, mediatorJoin });
  });

  it('is an ActorRdfJoin', () => {
    expect(actor).toBeInstanceOf(ActorRdfJoin);
  });

  describe('getMergeVariable', () => {
    it('finds nothing when no entry is sorted', () => {
      expect(ActorRdfJoinMultiMerge.getMergeVariable([
        metadata(1, [ variable('a') ]),
        metadata(1, [ variable('a') ]),
      ])).toBeUndefined();
    });

    it('skips entries sorted in descending order, or on a variable that can be undefined', () => {
      expect(ActorRdfJoinMultiMerge.getMergeVariable([
        metadata(1, [ variable('a') ], order('a', 'desc')),
        metadata(1, [ variable('a', true) ], order('a')),
        metadata(1, [ variable('a') ], order('a')),
      ])).toEqual({ variable: DF.variable('a'), indexes: [ 2 ]});
    });

    it('picks the variable that most entries are sorted on', () => {
      expect(ActorRdfJoinMultiMerge.getMergeVariable([
        metadata(1, [ variable('a'), variable('b') ], order('b')),
        metadata(9, [ variable('a') ], order('a')),
        metadata(9, [ variable('a') ], order('a')),
      ])).toEqual({ variable: DF.variable('a'), indexes: [ 1, 2 ]});
    });

    it('orders the entries from the smallest to the largest', () => {
      expect(ActorRdfJoinMultiMerge.getMergeVariable([
        metadata(50, [ variable('a') ], order('a')),
        metadata(5, [ variable('a') ], order('a')),
        metadata(20, [ variable('a') ], order('a')),
      ])).toEqual({ variable: DF.variable('a'), indexes: [ 1, 2, 0 ]});
    });

    it('picks the variable with the smallest entry among equally large groups', () => {
      expect(ActorRdfJoinMultiMerge.getMergeVariable([
        metadata(9, [ variable('a'), variable('b') ], order('a')),
        metadata(5, [ variable('a'), variable('b') ], order('b')),
        metadata(9, [ variable('a'), variable('b') ], order('a')),
        metadata(9, [ variable('a'), variable('b') ], order('b')),
      ])).toEqual({ variable: DF.variable('b'), indexes: [ 1, 3 ]});
    });
  });

  describe('with id orders', () => {
    // An id order that is the reverse of the term order
    const scope = {};
    const compare = (left: RDF.Term, right: RDF.Term): number => right.value.localeCompare(left.value);
    function idMetadata(
      cardinality: number,
      variables: MetadataVariable[],
      idOrder: TermsOrder<RDF.Variable>,
      idScope = scope,
    ): MetadataBindings {
      return {
        ...metadata(cardinality, variables, undefined, true),
        idOrder: { scope: idScope, compare, order: idOrder },
      };
    }

    it('prefers the term order of an entry', () => {
      const meta = { ...idMetadata(1, [ variable('a') ], order('a')), termOrder: order('b') };
      expect(ActorRdfJoinMultiMerge.getOrder(meta)).toEqual({ order: order('b') });
      expect(ActorRdfJoinMultiMerge.getOrder(idMetadata(1, [ variable('a') ], order('a'))))
        .toEqual({ order: order('a'), idOrder: meta.idOrder });
    });

    it('groups entries by the id order they are sorted in', () => {
      const other = {};
      const result = ActorRdfJoinMultiMerge.getMergeVariable([
        idMetadata(1, [ variable('a') ], order('a'), other),
        idMetadata(3, [ variable('a') ], order('a')),
        metadata(1, [ variable('a') ], order('a')),
        idMetadata(2, [ variable('a') ], order('a')),
        idMetadata(1, [ variable('a') ], order('a'), other),
        idMetadata(4, [ variable('a') ], order('a')),
      ]);
      expect(result?.indexes).toEqual([ 3, 1, 5 ]);
      expect(result?.idOrder?.scope).toBe(scope);
    });

    it('merges entries with the comparator of their id order', async() => {
      const action: IActionRdfJoin = {
        type: 'inner',
        entries: [
          entry(
            [
              bind({ a: '2', b: 'b1', c: 'c2' }),
              bind({ a: '2', b: 'b0', c: 'c2' }),
              bind({ a: '1', b: 'b1', c: 'c1' }),
            ],
            idMetadata(3, [ variable('a'), variable('b'), variable('c') ], orders('a', 'b')),
          ),
          entry(
            [ bind({ a: '2', b: 'b1', d: 'd2' }), bind({ a: '1', b: 'b1', d: 'd1' }) ],
            idMetadata(2, [ variable('a'), variable('b'), variable('d') ], orders('a', 'b')),
          ),
          entry(
            [ bind({ a: '3', b: 'b1', e: 'e3' }), bind({ a: '2', b: 'b1', e: 'e2' }) ],
            idMetadata(2, [ variable('a'), variable('b'), variable('e') ], orders('a', 'b')),
          ),
        ],
        context,
      };
      const { result } = await (<any> actor).getOutput(action, (await actor.test(action)).getSideData());
      await expect(arrayifyStream(result.bindingsStream)).resolves.toEqualBindingsArray([
        bind({ a: '2', b: 'b1', c: 'c2', d: 'd2', e: 'e2' }),
      ]);
      const meta = await result.metadata();
      expect(meta.termOrder).toBeUndefined();
      expect(meta.idOrder).toEqual({ scope, compare, order: orders('a', 'b') });
    });
  });

  describe('getMergeKey', () => {
    const A = DF.variable('a');

    it('extends the key with the variables that all orders share next', () => {
      expect(ActorRdfJoinMultiMerge.getMergeKey(A, [
        metadata(1, [ variable('a'), variable('b'), variable('c') ], orders('a', 'b', 'c')),
        metadata(1, [ variable('a'), variable('b'), variable('c') ], orders('a', 'b', 'c')),
        metadata(1, [ variable('a'), variable('b'), variable('c'), variable('d') ], orders('a', 'b', 'c', 'd')),
      ])).toEqual(orders('a', 'b', 'c'));
    });

    it('stops at an order that is shorter', () => {
      expect(ActorRdfJoinMultiMerge.getMergeKey(A, [
        metadata(1, [ variable('a'), variable('b') ], orders('a', 'b')),
        metadata(1, [ variable('a'), variable('b') ], orders('a')),
        metadata(1, [ variable('a'), variable('b') ], orders('a', 'b')),
      ])).toEqual(orders('a'));
    });

    it('stops at a variable that the orders do not share at the same position', () => {
      expect(ActorRdfJoinMultiMerge.getMergeKey(A, [
        metadata(1, [ variable('a'), variable('b'), variable('c') ], orders('a', 'b')),
        metadata(1, [ variable('a'), variable('b'), variable('c') ], orders('a', 'c', 'b')),
        metadata(1, [ variable('a'), variable('b'), variable('c') ], orders('a', 'b')),
      ])).toEqual(orders('a'));
    });

    it('stops at a variable that is sorted in descending order', () => {
      expect(ActorRdfJoinMultiMerge.getMergeKey(A, [
        metadata(1, [ variable('a'), variable('b') ], [ ...order('a'), ...order('b', 'desc') ]),
        metadata(1, [ variable('a'), variable('b') ], [ ...order('a'), ...order('b', 'desc') ]),
        metadata(1, [ variable('a'), variable('b') ], [ ...order('a'), ...order('b', 'desc') ]),
      ])).toEqual(orders('a'));
    });

    it('stops at a variable that an entry may leave undefined', () => {
      expect(ActorRdfJoinMultiMerge.getMergeKey(A, [
        metadata(1, [ variable('a'), variable('b') ], orders('a', 'b')),
        metadata(1, [ variable('a'), variable('b', true) ], orders('a', 'b')),
        metadata(1, [ variable('a'), variable('b') ], orders('a', 'b')),
      ])).toEqual(orders('a'));
    });
  });

  describe('test', () => {
    it('rejects fewer than three entries', async() => {
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], metadata(1, [ variable('a') ], order('a'))),
          entry([], metadata(1, [ variable('a') ], order('a'))),
        ],
        context,
      })).resolves.toFailTest('actor requires 3 join entries at least. The input contained 2.');
    });

    it('rejects entries of which fewer than three are sorted on a shared variable', async() => {
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], metadata(1, [ variable('a') ], order('a'))),
          entry([], metadata(1, [ variable('a') ], order('a'))),
          entry([], metadata(1, [ variable('a') ])),
        ],
        context,
      })).resolves.toFailTest('Actor actor can only join at least 3 entries that are sorted on a shared variable');
    });

    it('rejects entries that are not sorted at all', async() => {
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], metadata(1, [ variable('a') ])),
          entry([], metadata(1, [ variable('a') ])),
          entry([], metadata(1, [ variable('a') ])),
        ],
        context,
      })).resolves.toFailTest('Actor actor can only join at least 3 entries that are sorted on a shared variable');
    });

    it('charges entries that can skip for about as many bindings as the smallest one', async() => {
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], metadata(1000, [ variable('a') ], order('a'), true)),
          entry([], metadata(10, [ variable('a') ], order('a'), true)),
          entry([], metadata(500, [ variable('a') ], order('a'), true)),
        ],
        context,
      })).resolves.toPassTest({
        iterations: 30 * 0.8,
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 0,
      });
    });

    it('charges a later entry that can skip only for the keys that the entries before it share', async() => {
      const distinct = (cardinality: number): MetadataBindings => ({
        ...metadata(cardinality, [{ ...variable('a'), distinctValues: cardinality }], order('a'), true),
      });
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], distinct(5000)),
          entry([], distinct(100)),
          entry([], distinct(5000)),
          entry([], distinct(200)),
        ],
        context,
      })).resolves.toPassTest({
        // 100 keys from the smallest entry, checked against the next two, of which about 4 remain for the last.
        iterations: (100 + 100 + 100 + 4) * 0.8,
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 0,
      });
    });

    it('charges entries that cannot skip for all of their bindings', async() => {
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], metadata(1000, [ variable('a') ], order('a'))),
          entry([], metadata(10, [ variable('a') ], order('a'), true)),
          entry([], metadata(500, [ variable('a') ], order('a'), true)),
        ],
        context,
      })).resolves.toPassTest({
        iterations: 1020,
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 0,
      });
    });

    it('charges the other entries for being joined with the result one at a time', async() => {
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], metadata(100, [ variable('a') ], order('a'), true)),
          entry([], metadata(10, [ variable('a'), variable('b') ], order('a'), true)),
          entry([], metadata(50, [ variable('a'), variable('b') ])),
          entry([], metadata(100, [ variable('a') ], order('a'), true)),
          entry([], metadata(5, [ variable('a'), variable('b') ])),
        ],
        context,
      })).resolves.toPassTest({
        // 30 bindings merged, then 10 + 50 and 10 + 5.
        iterations: (30 * 0.8) + 60 + 15,
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 0,
      });
    });

    it('rejects entries of which another one is much smaller than the merged result', async() => {
      await expect(actor.test({
        type: 'inner',
        entries: [
          entry([], metadata(100, [ variable('a') ], order('a'), true)),
          entry([], metadata(10, [ variable('a'), variable('b') ], order('a'), true)),
          entry([], metadata(100, [ variable('a') ], order('a'), true)),
          entry([], metadata(4, [ variable('a'), variable('b') ])),
        ],
        context,
      })).resolves.toFailTest(`Actor actor leaves joins with a small entry to other actors`);
    });
  });

  describe('run', () => {
    it('merges all entries when they are sorted on the same variable', async() => {
      const action: IActionRdfJoin = {
        type: 'inner',
        entries: [
          entry(
            [ bind({ a: '1', b: 'b1' }), bind({ a: '2', b: 'b2' }) ],
            metadata(2, [ variable('a'), variable('b') ], order('a'), true),
          ),
          entry([ bind({ a: '2', c: 'c2' }) ], metadata(1, [ variable('a'), variable('c') ], order('a'), true)),
          entry(
            [ bind({ a: '0', d: 'd0' }), bind({ a: '2', d: 'd2' }) ],
            metadata(2, [ variable('a'), variable('d') ], order('a'), true),
          ),
        ],
        context,
      };
      const { result } = await (<any> actor).getOutput(action, (await actor.test(action)).getSideData());
      expect(result.bindingsStream).toBeInstanceOf(MultiMergeJoinIterator);
      await expect(arrayifyStream(result.bindingsStream)).resolves.toEqualBindingsArray([
        bind({ a: '2', b: 'b2', c: 'c2', d: 'd2' }),
      ]);
      await expect(result.metadata()).resolves.toMatchObject({
        termOrder: order('a'),
        canSeek: true,
      });
      expect(mediatorJoin.mediate).not.toHaveBeenCalled();
    });

    it('merges on all variables that the orders of the entries share', async() => {
      const action: IActionRdfJoin = {
        type: 'inner',
        entries: [
          entry(
            [ bind({ a: '1', b: '1', c: 'c1' }), bind({ a: '1', b: '2', c: 'c2' }), bind({ a: '1', b: '3', c: 'c3' }) ],
            metadata(3, [ variable('a'), variable('b'), variable('c') ], orders('a', 'b'), true),
          ),
          entry(
            [ bind({ a: '1', b: '2', d: 'd2' }), bind({ a: '1', b: '3', d: 'd3' }) ],
            metadata(2, [ variable('a'), variable('b'), variable('d') ], orders('a', 'b'), true),
          ),
          entry(
            [ bind({ a: '1', b: '1', e: 'e1' }), bind({ a: '1', b: '3', e: 'e3' }) ],
            metadata(2, [ variable('a'), variable('b'), variable('e') ], orders('a', 'b'), true),
          ),
        ],
        context,
      };
      const { result } = await (<any> actor).getOutput(action, (await actor.test(action)).getSideData());
      await expect(arrayifyStream(result.bindingsStream)).resolves.toEqualBindingsArray([
        bind({ a: '1', b: '3', c: 'c3', d: 'd3', e: 'e3' }),
      ]);
      await expect(result.metadata()).resolves.toMatchObject({ termOrder: orders('a', 'b') });
    });

    it('joins entries that share more than one variable without a cross product of their runs', async() => {
      // Every entry has 50 values of b for the same a, so merging on a alone would join 50 x 50 combinations.
      const values = Array.from({ length: 50 }, (_, i) => String(i).padStart(2, '0'));
      const action: IActionRdfJoin = {
        type: 'inner',
        entries: [ 'c', 'd', 'e' ].map(other => entry(
          values.map(b => bind({ a: '1', b, [other]: b })),
          metadata(50, [ variable('a'), variable('b'), variable(other) ], orders('a', 'b'), true),
        )),
        context,
      };
      const joinBindings = jest.spyOn(ActorRdfJoin, 'joinBindings');
      const { result } = await (<any> actor).getOutput(action, (await actor.test(action)).getSideData());
      await expect(arrayifyStream(result.bindingsStream)).resolves.toHaveLength(50);
      // One join per entry after the first, for each of the 50 keys.
      expect(joinBindings.mock.calls.length).toBeLessThanOrEqual(2 * 50);
      joinBindings.mockRestore();
    });

    it('does not claim that the result can skip when an entry cannot', async() => {
      const action: IActionRdfJoin = {
        type: 'inner',
        entries: [
          entry([], metadata(2, [ variable('a') ], order('a'), true)),
          entry([], metadata(1, [ variable('a') ], order('a'))),
          entry([], metadata(2, [ variable('a') ], order('a'), true)),
        ],
        context,
      };
      const { result } = await (<any> actor).getOutput(action, (await actor.test(action)).getSideData());
      await expect(result.metadata()).resolves.toMatchObject({ canSeek: false });
    });

    it('joins the other entries with the merged result through the join bus', async() => {
      const action: IActionRdfJoin = {
        type: 'inner',
        entries: [
          entry([], metadata(2, [ variable('a') ], order('a'), true)),
          entry([], metadata(5, [ variable('a'), variable('b') ])),
          entry([], metadata(1, [ variable('a') ], order('a'), true)),
          entry([], metadata(2, [ variable('a') ], order('a'), true)),
        ],
        context,
      };
      const { result } = await (<any> actor).getOutput(action, (await actor.test(action)).getSideData());
      expect(mediatorJoin.mediate).toHaveBeenCalledTimes(1);
      const [ joined, rest ] = result.entries;
      expect(joined.output.bindingsStream).toBeInstanceOf(MultiMergeJoinIterator);
      expect(joined.operation.type).toBe('join');
      expect(rest).toBe(action.entries[1]);
    });
  });
});
