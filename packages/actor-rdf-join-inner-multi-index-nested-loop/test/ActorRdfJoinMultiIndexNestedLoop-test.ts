import { QuerySourceRdfJs } from '@comunica/actor-query-source-identify-rdfjs';
import type { IActionRdfJoin } from '@comunica/bus-rdf-join';
import type { MediatorRdfJoinSelectivity } from '@comunica/bus-rdf-join-selectivity';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type {
  IActionContext,
  IJoinEntry,
  IJoinEntryWithMetadata,
  IJoinFilter,
  IQuerySourceWrapper,
  MetadataBindings,
} from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { RdfStore } from 'rdf-stores';
import type { IActorRdfJoinMultiIndexNestedLoopTestSideData } from '../lib/ActorRdfJoinMultiIndexNestedLoop';
import { ActorRdfJoinMultiIndexNestedLoop } from '../lib/ActorRdfJoinMultiIndexNestedLoop';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);
const BF = new BindingsFactory(DF);

describe('ActorRdfJoinMultiIndexNestedLoop', () => {
  let bus: any;
  let context: IActionContext;
  let mediatorJoinSelectivity: MediatorRdfJoinSelectivity;
  let mediatorMergeBindingsContext: any;
  let actor: ActorRdfJoinMultiIndexNestedLoop;
  let store: RdfStore;
  let source: IQuerySourceWrapper;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    mediatorJoinSelectivity = <any> { mediate: async() => ({ selectivity: 1 }) };
    mediatorMergeBindingsContext = { mediate: jest.fn(async() => ({})) };
    actor = new ActorRdfJoinMultiIndexNestedLoop({
      name: 'actor',
      bus,
      mediatorJoinSelectivity,
      mediatorMergeBindingsContext,
      lookupCost: 1,
    });
    store = RdfStore.createDefault();
    for (const [ s, p, o ] of [
      [ 'ex:review1', 'ex:reviewFor', 'ex:product' ],
      [ 'ex:review2', 'ex:reviewFor', 'ex:product' ],
      [ 'ex:review1', 'ex:reviewer', 'ex:person1' ],
      [ 'ex:review2', 'ex:reviewer', 'ex:person2' ],
      [ 'ex:person1', 'ex:name', 'ex:name1' ],
    ]) {
      store.addQuad(DF.quad(DF.namedNode(s), DF.namedNode(p), DF.namedNode(o)));
    }
    source = { source: new QuerySourceRdfJs(store, DF, BF) };
  });

  function term(value: string): RDF.Term {
    return value.startsWith('?') ? DF.variable(value.slice(1)) : DF.namedNode(value);
  }

  function pattern(s: string, p: string, o: string, wrapper = source): Algebra.Pattern {
    return assignOperationSource(AF.createPattern(term(s), term(p), term(o)), wrapper);
  }

  function metadata(
    cardinality: number,
    variables: string[],
    extra: Partial<MetadataBindings> = {},
    distinctValues: Record<string, number> = {},
  ): MetadataBindings {
    return {
      state: new MetadataValidationState(),
      cardinality: { type: 'exact', value: cardinality },
      variables: variables.map(name => ({
        variable: DF.variable(name),
        canBeUndef: false,
        ...distinctValues[name] === undefined ? {} : { distinctValues: distinctValues[name] },
      })),
      ...extra,
    };
  }

  function entry(operation: Algebra.Operation, meta: MetadataBindings): IJoinEntry {
    const op = <Algebra.Pattern> (operation.type === 'join' ? (<Algebra.Join> operation).input[0] : operation);
    const bindings = store.getBindings(BF, op.subject, op.predicate, op.object, DF.defaultGraph());
    return {
      operation,
      output: {
        type: 'bindings',
        bindingsStream: new ArrayIterator(bindings, { autoStart: false }),
        metadata: async() => meta,
      },
    };
  }

  function withMetadata(joinEntry: IJoinEntry, meta: MetadataBindings): IJoinEntryWithMetadata {
    return { ...joinEntry, metadata: meta };
  }

  function reviewEntries(): IJoinEntry[] {
    return [
      entry(pattern('?review', 'ex:reviewer', '?reviewer'), metadata(2, [ 'review', 'reviewer' ])),
      entry(pattern('?review', 'ex:reviewFor', 'ex:product'), metadata(2, [ 'review' ])),
      entry(pattern('?reviewer', 'ex:name', '?name'), metadata(1, [ 'reviewer', 'name' ])),
    ];
  }

  describe('estimateFanout', () => {
    it('divides by the distinct values of a bound variable', () => {
      const joinEntry = withMetadata(entry(pattern('?s', 'ex:p', '?o'), metadata(100, [])), metadata(
        100,
        [ 's', 'o' ],
        {},
        { o: 20 },
      ));
      expect(ActorRdfJoinMultiIndexNestedLoop.estimateFanout(joinEntry, new Set([ 'o' ]))).toBe(5);
    });

    it('assumes a bound variable without distinct values to identify a single result', () => {
      const joinEntry = withMetadata(entry(pattern('?s', 'ex:p', '?o'), metadata(100, [])), metadata(
        100,
        [ 's', 'o' ],
      ));
      expect(ActorRdfJoinMultiIndexNestedLoop.estimateFanout(joinEntry, new Set([ 's' ]))).toBe(1);
    });

    it('takes the most selective bound variable', () => {
      const joinEntry = withMetadata(entry(pattern('?s', 'ex:p', '?o'), metadata(100, [])), metadata(
        100,
        [ 's', 'o' ],
        {},
        { s: 50, o: 2 },
      ));
      expect(ActorRdfJoinMultiIndexNestedLoop.estimateFanout(joinEntry, new Set([ 's', 'o' ]))).toBe(2);
    });

    it('returns the cardinality for entries sharing no bound variables', () => {
      const joinEntry = withMetadata(entry(pattern('?s', 'ex:p', '?o'), metadata(100, [])), metadata(
        100,
        [ 's', 'o' ],
      ));
      expect(ActorRdfJoinMultiIndexNestedLoop.estimateFanout(joinEntry, new Set([ 'x' ]))).toBe(100);
    });
  });

  describe('getLookupOrder', () => {
    it('picks the entry with the lowest fanout next', async() => {
      const entries = await Promise.all(reviewEntries()
        .map(async joinEntry => withMetadata(joinEntry, await joinEntry.output.metadata())));
      expect(ActorRdfJoinMultiIndexNestedLoop.getLookupOrder(entries, 1, 1)).toEqual({
        order: [ 0, 2 ],
        iterations: 2 + 2 * (1 + 1) + 2 * (1 + 1),
        cardinality: 2,
        requestTime: 0,
      });
    });

    it('takes the time to receive the results of lookups', async() => {
      const entries = await Promise.all(reviewEntries()
        .map(async joinEntry => withMetadata(joinEntry, await joinEntry.output.metadata())));
      expect(ActorRdfJoinMultiIndexNestedLoop.getLookupOrder(entries, 1, 1, [], [ 3, 100, 5 ]).requestTime)
        .toBe(2 * 3 + 2 * 5);
    });
  });

  describe('join filters', () => {
    function filterOf(
      entries: IJoinEntry[],
      variables: string[],
      test: (bindings: RDF.Bindings) => boolean = jest.fn(() => true),
    ): IJoinFilter {
      return {
        join: AF.createJoin(entries.map(joinEntry => joinEntry.operation)),
        variables: variables.map(name => DF.variable(name)),
        test,
      };
    }

    it('only apply to the join of which the entries are the inputs', () => {
      const entries = reviewEntries();
      const own = filterOf(entries, [ 'review' ]);
      const subset = filterOf(entries.slice(1), [ 'review' ]);
      const other = { ...filterOf(entries, [ 'review' ]), join: AF.createUnion(entries.map(e => e.operation)) };
      const action: IActionRdfJoin = {
        type: 'inner',
        entries,
        context: context.set(KeysQueryOperation.joinFilters, [ own, subset, other ]),
      };
      expect(ActorRdfJoinMultiIndexNestedLoop.getJoinFilters(action)).toEqual([ own ]);
      expect(ActorRdfJoinMultiIndexNestedLoop.getJoinFilters({ type: 'inner', entries, context })).toEqual([]);
    });

    it('are applied at the first depth at which their variables are certainly bound', async() => {
      const entries = reviewEntries();
      const metadatas = await Promise.all(entries.map(joinEntry => joinEntry.output.metadata()));
      // The name may be undefined, so a filter on it is left to the filter afterwards
      metadatas[2] = { ...metadatas[2], variables: metadatas[2].variables
        .map(variable => ({ ...variable, canBeUndef: variable.variable.value === 'name' })) };
      const first = filterOf(entries, [ 'review' ]);
      const second = filterOf(entries, [ 'reviewer' ]);
      const all = filterOf(entries, [ 'name' ]);
      const action: IActionRdfJoin = {
        type: 'inner',
        entries,
        context: context.set(KeysQueryOperation.joinFilters, [ first, second, all ]),
      };
      const depths = ActorRdfJoinMultiIndexNestedLoop.getLookupFilters(action, metadatas, [ 1, 0, 2 ]);
      expect(depths).toEqual([[ first.test ], [ second.test ]]);
    });

    it('make lookups after which filters apply come first', async() => {
      const entries = await Promise.all([
        entry(pattern('?a', 'ex:p', '?b'), metadata(10, [ 'a' ])),
        entry(pattern('?a', 'ex:q', '?c'), metadata(10, [ 'a', 'c' ])),
        entry(pattern('?a', 'ex:r', '?d'), metadata(10, [ 'a', 'd' ])),
      ].map(async joinEntry => withMetadata(joinEntry, await joinEntry.output.metadata())));
      expect(ActorRdfJoinMultiIndexNestedLoop.getLookupOrder(entries, 0, 1).order).toEqual([ 1, 2 ]);
      const filter = filterOf(entries, [ 'd' ]);
      const filtered = ActorRdfJoinMultiIndexNestedLoop.getLookupOrder(entries, 0, 1, [ filter ]);
      expect(filtered.order).toEqual([ 2, 1 ]);
      expect(filtered.iterations).toBeCloseTo(10 + 10 * (1 + 0.9) + 9 * (1 + 1));
      expect(filtered.cardinality).toBeCloseTo(9);
      // Filters on the first entry reduce its bindings
      expect(ActorRdfJoinMultiIndexNestedLoop.getLookupOrder(entries, 0, 1, [ filterOf(entries, [ 'a' ]) ]).cardinality)
        .toBeCloseTo(9);
    });

    it('do not make lookups with clearly more results come first', async() => {
      const entries = await Promise.all([
        entry(pattern('?a', 'ex:p', '?b'), metadata(10, [ 'a' ])),
        entry(pattern('?a', 'ex:q', '?c'), metadata(10, [ 'a', 'c' ])),
        // Each ?a has two ?d values, so this lookup has twice as many results
        entry(pattern('?a', 'ex:r', '?d'), metadata(20, [ 'a', 'd' ], {}, { a: 10 })),
      ].map(async joinEntry => withMetadata(joinEntry, await joinEntry.output.metadata())));
      const filtered = ActorRdfJoinMultiIndexNestedLoop.getLookupOrder(entries, 0, 1, [ filterOf(entries, [ 'd' ]) ]);
      expect(filtered.order).toEqual([ 1, 2 ]);
    });

    it('drop bindings before further lookups when joining', async() => {
      const entries = reviewEntries();
      const test = jest.fn((bindings: RDF.Bindings) => bindings.get('reviewer')!.value !== 'ex:person1');
      const action: IActionRdfJoin = {
        type: 'inner',
        entries,
        context: context.set(KeysQueryOperation.joinFilters, [ filterOf(entries, [ 'reviewer' ], test) ]),
      };
      const sideData = (await actor.test(action)).getSideData();
      expect(sideData.first).toBe(2);
      const queryBindingsSynchronous = jest.spyOn(<any> source.source, 'queryBindingsSynchronous');
      const result = await actor.run(action, sideData);
      await expect(result.bindingsStream).toEqualBindingsStream([]);
      // The only name is of the reviewer that the filter rejects, before any lookup
      expect(test).toHaveBeenCalledTimes(1);
      expect(queryBindingsSynchronous).not.toHaveBeenCalled();
    });
  });

  describe('test', () => {
    it('should pass on local pattern entries, starting from the cheapest entry', async() => {
      const action: IActionRdfJoin = { type: 'inner', entries: reviewEntries(), context };
      const result = await actor.test(action);
      expect(result.get()).toEqual({
        iterations: 1 + 1 * (1 + 1) + 1 * (1 + 1),
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 0,
      });
      const sideData: IActorRdfJoinMultiIndexNestedLoopTestSideData = result.getSideData();
      expect(sideData.first).toBe(2);
      expect(sideData.order).toEqual([ 0, 1 ]);
      expect(sideData.cardinality).toBe(1);
    });

    it('should allow a single entry that can not be looked up as first entry', async() => {
      const entries = reviewEntries();
      entries[1] = entry(AF.createJoin([ entries[1].operation ]), await entries[1].output.metadata());
      const result = await actor.test({ type: 'inner', entries, context });
      expect(result.getSideData().first).toBe(1);
      expect(result.getSideData().order).toEqual([ 0, 2 ]);
    });

    it('should fail when two entries can not be looked up', async() => {
      const entries = reviewEntries();
      entries[1] = entry(AF.createJoin([ entries[1].operation ]), await entries[1].output.metadata());
      entries[2] = entry(AF.createJoin([ entries[2].operation ]), await entries[2].output.metadata());
      await expect(actor.test({ type: 'inner', entries, context })).resolves
        .toFailTest(`Actor actor requires all entries but one to be operations over sources that support synchronous lookups`);
    });

    it('should look up operations other than patterns if their source accepts them synchronously', async() => {
      const other: IQuerySourceWrapper = <any> {
        source: {
          getSelectorShape: async() => ({
            type: 'operation',
            operation: { operationType: 'wildcard' },
            synchronous: true,
          }),
        },
      };
      const entries = reviewEntries();
      entries[1] = entry(
        assignOperationSource(AF.createJoin([ entries[1].operation ]), other),
        await entries[1].output.metadata(),
      );
      entries[2] = entry(
        assignOperationSource(AF.createJoin([ entries[2].operation ]), other),
        await entries[2].output.metadata(),
      );
      await expect(ActorRdfJoinMultiIndexNestedLoop.canLookUp(entries[1], context)).resolves.toBe(true);
      const sideData = (await actor.test({ type: 'inner', entries, context })).getSideData();
      expect(sideData.first).toBe(2);
      expect(sideData.order).toEqual([ 0, 1 ]);
    });

    it('should fail on sources without synchronous lookups', async() => {
      const other: IQuerySourceWrapper = <any> {
        source: { getSelectorShape: async() => ({ type: 'operation', operation: { operationType: 'wildcard' }}) },
      };
      const entries = reviewEntries();
      entries[0] = entry(pattern('?review', 'ex:reviewer', '?reviewer', other), await entries[0].output.metadata());
      entries[2] = entry(pattern('?reviewer', 'ex:name', '?name', other), await entries[2].output.metadata());
      await expect(actor.test({ type: 'inner', entries, context })).resolves
        .toFailTest(`Actor actor requires all entries but one to be operations over sources that support synchronous lookups`);
    });

    it('should fail on entries without source', async() => {
      const entries = reviewEntries();
      entries[0] = entry(AF.createPattern(term('?review'), term('ex:reviewer'), term('?reviewer')), await entries[0]
        .output.metadata());
      entries[2] = entry(AF.createPattern(term('?reviewer'), term('ex:name'), term('?name')), await entries[2]
        .output.metadata());
      await expect(actor.test({ type: 'inner', entries, context })).resolves
        .toFailTest(`Actor actor requires all entries but one to be operations over sources that support synchronous lookups`);
    });

    it('should not look up modified operations', async() => {
      const entries = reviewEntries();
      entries[0] = { ...entries[0], operationModified: true };
      entries[2] = { ...entries[2], operationModified: true };
      await expect(actor.test({ type: 'inner', entries, context })).resolves
        .toFailTest(`Actor actor requires all entries but one to be operations over sources that support synchronous lookups`);
    });

    it('should not start from an entry that requires its operation', async() => {
      const entries = reviewEntries();
      entries[1] = entry(
        AF.createJoin([ entries[1].operation ]),
        metadata(2, [ 'review' ], { operationRequired: true }),
      );
      await expect(actor.test({ type: 'inner', entries, context })).resolves
        .toFailTest(`actor does not work with operationRequired.`);
      await expect((<any> actor).getJoinCoefficients({ type: 'inner', entries, context }, {
        metadatas: await Promise.all(entries.map(joinEntry => joinEntry.output.metadata())),
      })).resolves.toFailTest(`Actor actor requires all entries but one to be operations over sources that support synchronous lookups`);
    });

    it('should take the time to receive the results of lookups if enabled', async() => {
      const entries = reviewEntries();
      entries[0] = entry(entries[0].operation, metadata(2, [ 'review', 'reviewer' ], { requestTime: 20, pageSize: 2 }));
      await expect(actor.test({ type: 'inner', entries, context })).resolves.toPassTest(expect.objectContaining({
        requestTime: 0,
      }));
      (<any> ActorRdfJoinMultiIndexNestedLoop).LOOKUP_REQUEST_TIME = true;
      try {
        const result = await actor.test({ type: 'inner', entries, context });
        expect(result.getSideData().first).toBe(2);
        expect(result.get()!.requestTime).toBe(10);
      } finally {
        (<any> ActorRdfJoinMultiIndexNestedLoop).LOOKUP_REQUEST_TIME = false;
      }
    });

    it('should weigh the request time of first entries against iterations', async() => {
      const entries = reviewEntries();
      entries[2] = entry(entries[2].operation, metadata(1, [ 'reviewer', 'name' ], { requestTime: 100 }));
      const result = await actor.test({ type: 'inner', entries, context });
      expect(result.getSideData().first).not.toBe(2);
      expect(result.get()!.requestTime).toBe(0);
    });

    it('should only count the request time of the first entry', async() => {
      const entries = reviewEntries();
      entries[0] = entry(entries[0].operation, metadata(2, [ 'review', 'reviewer' ], { requestTime: 10 }));
      entries[2] = entry(AF.createJoin([ entries[2].operation ]), metadata(1, [ 'reviewer', 'name' ], {
        requestTime: 100,
        pageSize: 10,
      }));
      await expect(actor.test({ type: 'inner', entries, context })).resolves.toPassTest({
        iterations: 1 + 1 * (1 + 1) + 1 * (1 + 1),
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 10,
      });
    });
  });

  describe('with asynchronous lookups', () => {
    let asyncSource: IQuerySourceWrapper;
    let queryBindings: jest.Mock;

    beforeEach(() => {
      (<any> ActorRdfJoinMultiIndexNestedLoop).ASYNC_CONCURRENCY = 4;
      queryBindings = jest.fn((operation: Algebra.Pattern) => new ArrayIterator(
        store.getBindings(BF, operation.subject, operation.predicate, operation.object, DF.defaultGraph()),
        { autoStart: false },
      ));
      asyncSource = <any> {
        source: {
          getSelectorShape: async() => ({ type: 'operation', operation: { operationType: 'wildcard' }}),
          queryBindings,
        },
      };
    });

    afterEach(() => {
      (<any> ActorRdfJoinMultiIndexNestedLoop).ASYNC_CONCURRENCY = 0;
    });

    it('should look up entries over sources without synchronous lookups', async() => {
      const entries = reviewEntries();
      entries[0] = entry(
        pattern('?review', 'ex:reviewer', '?reviewer', asyncSource),
        await entries[0].output.metadata(),
      );
      entries[2] = entry(pattern('?reviewer', 'ex:name', '?name', asyncSource), await entries[2].output.metadata());
      await expect(ActorRdfJoinMultiIndexNestedLoop.canLookUp(entries[0], context)).resolves.toBe(true);
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      await expect(result.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('review'), DF.namedNode('ex:review1') ],
          [ DF.variable('reviewer'), DF.namedNode('ex:person1') ],
          [ DF.variable('name'), DF.namedNode('ex:name1') ],
        ]),
      ]);
      // Starts from the name pattern, so ex:person1 is looked up once.
      expect(queryBindings).toHaveBeenCalledTimes(1);
    });

    it('should look up synchronously if all sources support it', async() => {
      const entries = reviewEntries();
      const queryBindingsSynchronous = jest.spyOn(<any> source.source, 'queryBindingsSynchronous');
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      await expect(result.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('review'), DF.namedNode('ex:review1') ],
          [ DF.variable('reviewer'), DF.namedNode('ex:person1') ],
          [ DF.variable('name'), DF.namedNode('ex:name1') ],
        ]),
      ]);
      expect(queryBindingsSynchronous).toHaveBeenCalledTimes(2);
    });
  });

  describe('with encoded terms', () => {
    beforeEach(() => {
      (<any> ActorRdfJoinMultiIndexNestedLoop).ENCODED_TERMS = true;
      (<any> ActorRdfJoinMultiIndexNestedLoop).READ_VARIABLES = true;
    });

    afterEach(() => {
      (<any> ActorRdfJoinMultiIndexNestedLoop).ENCODED_TERMS = false;
      (<any> ActorRdfJoinMultiIndexNestedLoop).READ_VARIABLES = false;
      (<any> ActorRdfJoinMultiIndexNestedLoop).ASYNC_CONCURRENCY = 0;
    });

    const joined = [
      BF.bindings([
        [ DF.variable('review'), DF.namedNode('ex:review1') ],
        [ DF.variable('reviewer'), DF.namedNode('ex:person1') ],
        [ DF.variable('name'), DF.namedNode('ex:name1') ],
      ]),
    ];

    it('should request the first entry again with encoded terms of the source of its lookups', async() => {
      const entries = reviewEntries();
      const queryBindings = jest.spyOn(<any> source.source, 'queryBindings');
      const queryBindingsSynchronous = jest.spyOn(<any> source.source, 'queryBindingsSynchronous');
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const sideData = (await actor.test(action)).getSideData();
      const result = await actor.run(action, sideData);
      await expect(result.bindingsStream).toEqualBindingsStream(joined);
      expect(entries[sideData.first].output.bindingsStream.destroyed).toBe(true);
      expect(queryBindings).toHaveBeenCalledWith(entries[sideData.first].operation, context, { encodedTerms: true });
      expect(queryBindingsSynchronous.mock.calls[0][2]).toEqual({ encodedTerms: true });
    });

    it('should request the first entry again within the context of its source', async() => {
      const wrapper: IQuerySourceWrapper = { source: source.source, context: new ActionContext({ x: 'y' }) };
      const entries = reviewEntries();
      for (const [ i, joinEntry ] of entries.entries()) {
        const op = <Algebra.Pattern> joinEntry.operation;
        entries[i] = entry(
          assignOperationSource(AF.createPattern(op.subject, op.predicate, op.object), wrapper),
          await joinEntry.output.metadata(),
        );
      }
      const queryBindings = jest.spyOn(<any> source.source, 'queryBindings');
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      await expect(result.bindingsStream).toEqualBindingsStream(joined);
      expect(queryBindings.mock.calls[0][1]).toEqual(context.merge(new ActionContext({ x: 'y' })));
    });

    it('should not request the first entry again if it is not a pattern', async() => {
      const entries = reviewEntries();
      entries[2] = entry(
        assignOperationSource(AF.createJoin([ entries[2].operation ]), source),
        await entries[2].output.metadata(),
      );
      const queryBindings = jest.spyOn(<any> source.source, 'queryBindings');
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const sideData = (await actor.test(action)).getSideData();
      expect(sideData.first).toBe(2);
      const result = await actor.run(action, sideData);
      await expect(result.bindingsStream).toEqualBindingsStream(joined);
      expect(queryBindings).not.toHaveBeenCalled();
    });

    it('should not request the first entry again for synchronous lookups in other sources', async() => {
      const other: IQuerySourceWrapper = { source: new QuerySourceRdfJs(store, DF, BF) };
      const entries = reviewEntries();
      entries[2] = entry(pattern('?reviewer', 'ex:name', '?name', other), await entries[2].output.metadata());
      const queryBindings = jest.spyOn(<any> other.source, 'queryBindings');
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const sideData = (await actor.test(action)).getSideData();
      expect(sideData.first).toBe(2);
      const result = await actor.run(action, sideData);
      await expect(result.bindingsStream).toEqualBindingsStream(joined);
      expect(queryBindings).not.toHaveBeenCalled();
    });

    describe('with asynchronous lookups', () => {
      let decodeTerms: jest.Mock;
      let asyncSource: IQuerySourceWrapper;

      beforeEach(() => {
        (<any> ActorRdfJoinMultiIndexNestedLoop).ASYNC_CONCURRENCY = 4;
        decodeTerms = jest.fn(async() => {});
        asyncSource = <any> {
          source: {
            getSelectorShape: async() => ({ type: 'operation', operation: { operationType: 'wildcard' }}),
            queryBindings: jest.fn((operation: Algebra.Pattern) => new ArrayIterator(
              store.getBindings(BF, operation.subject, operation.predicate, operation.object, DF.defaultGraph()),
              { autoStart: false },
            )),
            decodeTerms,
          },
        };
      });

      async function run(
        query?: Algebra.Operation,
        joinFilters?: (entries: IJoinEntry[]) => IJoinFilter[],
      ): Promise<RDF.Term[][]> {
        const entries = reviewEntries();
        for (const i of [ 0, 2 ]) {
          const op = <Algebra.Pattern> entries[i].operation;
          entries[i] = entry(
            assignOperationSource(AF.createPattern(op.subject, op.predicate, op.object), asyncSource),
            await entries[i].output.metadata(),
          );
        }
        let actionContext = query ? context.set(KeysInitQuery.query, query) : context;
        if (joinFilters) {
          actionContext = actionContext.set(KeysQueryOperation.joinFilters, joinFilters(entries));
        }
        const action: IActionRdfJoin = { type: 'inner', entries, context: actionContext };
        const result = await actor.run(action, (await actor.test(action)).getSideData());
        await expect(result.bindingsStream).toEqualBindingsStream(joined);
        return decodeTerms.mock.calls.map(call => call[0]);
      }

      it('should decode all variables of results without a query', async() => {
        const decoded = await run();
        expect(decoded.flat().map(term => term.value).sort())
          .toEqual([ 'ex:name1', 'ex:person1', 'ex:review1' ]);
        expect((<any> asyncSource.source.queryBindings).mock.calls[0][2]).toEqual({ encodedTerms: true });
      });

      it('should only decode the variables of results that the query reads elsewhere', async() => {
        const decoded = await run(AF.createProject(
          AF.createJoin(reviewEntries().map(joinEntry => joinEntry.operation)),
          [ DF.variable('name') ],
        ));
        expect(decoded.flat().map(term => term.value)).toEqual([ 'ex:name1' ]);
      });

      it('should decode the variables of join filters before applying them', async() => {
        const test = jest.fn(() => true);
        const decoded = await run(AF.createProject(
          AF.createJoin(reviewEntries().map(joinEntry => joinEntry.operation)),
          [],
        ), entries => [
          {
            join: AF.createJoin(entries.map(joinEntry => joinEntry.operation)),
            variables: [ DF.variable('reviewer') ],
            test,
          },
          {
            join: AF.createJoin(entries.map(joinEntry => joinEntry.operation)),
            variables: [ DF.variable('review') ],
            readsValues: false,
            test,
          },
        ]);
        // The reviewer of the filter that reads values; the results read nothing
        expect(decoded.flat().map(term => term.value)).toEqual([ 'ex:person1' ]);
        expect(test).toHaveBeenCalledWith(expect.anything());
      });
    });
  });

  describe('getReadVariables', () => {
    const variables = (names: string[]): MetadataBindings[] => [ metadata(1, names) ];

    function action(query: Algebra.Operation | undefined, entries = reviewEntries()): IActionRdfJoin {
      return { type: 'inner', entries, context: query ? context.set(KeysInitQuery.query, query) : context };
    }

    it('should not know which variables are read without a query', () => {
      expect(ActorRdfJoinMultiIndexNestedLoop.getReadVariables(action(undefined), variables([ 'review' ])))
        .toBeUndefined();
    });

    it('should not know which variables are read for queries with a wildcard', () => {
      const query = AF.createGroup(AF.createJoin(reviewEntries().map(joinEntry => joinEntry.operation)), [], [
        AF.createBoundAggregate(DF.variable('c'), 'count', AF.createWildcardExpression(), false),
      ]);
      expect(ActorRdfJoinMultiIndexNestedLoop.getReadVariables(action(query), variables([ 'review' ])))
        .toBeUndefined();
    });

    it('should not know which variables are read for entries with a wildcard', () => {
      const entries = reviewEntries();
      entries[0] = { ...entries[0], operation: AF.createExtend(
        entries[0].operation,
        DF.variable('x'),
        AF.createWildcardExpression(),
      ) };
      const query = AF.createProject(AF.createJoin(reviewEntries().map(joinEntry => joinEntry.operation)), []);
      expect(ActorRdfJoinMultiIndexNestedLoop.getReadVariables(action(query, entries), variables([ 'review' ])))
        .toBeUndefined();
    });

    it('should return the variables that occur outside the entries, also within quoted triples', () => {
      const quoted = AF.createPattern(
        DF.quad(DF.variable('review'), DF.namedNode('ex:p'), DF.variable('o')),
        DF.namedNode('ex:q'),
        DF.literal('x'),
      );
      const query = AF.createProject(AF.createJoin([
        ...reviewEntries().map(joinEntry => joinEntry.operation),
        quoted,
      ]), [ DF.variable('reviewer') ]);
      expect(ActorRdfJoinMultiIndexNestedLoop.getReadVariables(
        action(query),
        [ metadata(1, [ 'review', 'reviewer' ]), metadata(1, [ 'reviewer', 'name' ]) ],
      )).toEqual([ DF.variable('review'), DF.variable('reviewer') ]);
    });
  });

  describe('run', () => {
    it('should join the first entry with lookups of the others', async() => {
      const entries = reviewEntries();
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      await expect(result.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('review'), DF.namedNode('ex:review1') ],
          [ DF.variable('reviewer'), DF.namedNode('ex:person1') ],
          [ DF.variable('name'), DF.namedNode('ex:name1') ],
        ]),
      ]);
      expect(entries[0].output.bindingsStream.done).toBeTruthy();
      expect(entries[2].output.bindingsStream.done).toBeTruthy();
      expect(mediatorMergeBindingsContext.mediate).not.toHaveBeenCalled();
    });

    it('should bind lookups that are not patterns', async() => {
      const queryBindingsSynchronous = jest.fn(() => [
        BF.bindings([[ DF.variable('review'), DF.namedNode('ex:review1') ]]),
      ]);
      const other: IQuerySourceWrapper = <any> {
        source: {
          getSelectorShape: async() => ({
            type: 'operation',
            operation: { operationType: 'wildcard' },
            synchronous: true,
          }),
          queryBindingsSynchronous,
        },
      };
      const entries = reviewEntries();
      entries[1] = entry(
        assignOperationSource(AF.createJoin([ entries[1].operation ]), other),
        await entries[1].output.metadata(),
      );
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      await expect(result.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('review'), DF.namedNode('ex:review1') ],
          [ DF.variable('reviewer'), DF.namedNode('ex:person1') ],
          [ DF.variable('name'), DF.namedNode('ex:name1') ],
        ]),
      ]);
      expect(mediatorMergeBindingsContext.mediate).toHaveBeenCalledTimes(1);
      const bound = (<any> queryBindingsSynchronous.mock.calls[0])[0];
      expect(bound.type).toBe('join');
      expect(bound.input[0].subject).toEqual(DF.namedNode('ex:review1'));
    });

    it('should look up within the context of the source', async() => {
      const queryBindingsSynchronous = jest.fn(() => []);
      const contextSource: IQuerySourceWrapper = <any> {
        source: {
          getSelectorShape: async() => ({
            type: 'operation',
            operation: { operationType: 'wildcard' },
            synchronous: true,
          }),
          queryBindingsSynchronous,
        },
        context: new ActionContext({ x: 'y' }),
      };
      const entries = reviewEntries();
      entries[0] = entry(pattern('?review', 'ex:reviewer', '?reviewer', contextSource), metadata(2, [
        'review',
        'reviewer',
      ]));
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      await expect(result.bindingsStream).toEqualBindingsStream([]);
      expect(queryBindingsSynchronous)
        .toHaveBeenCalledWith(expect.anything(), context.merge(new ActionContext({ x: 'y' })), undefined);
    });

    it('should cap the cardinality by its own estimate', async() => {
      const entries = reviewEntries();
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      await expect(result.metadata()).resolves.toMatchObject({ cardinality: { type: 'estimate', value: 1 }});
    });

    it('should keep the term order of the first entry', async() => {
      const termOrder = [{ term: DF.variable('reviewer'), direction: <const> 'asc' }];
      const entries = reviewEntries();
      entries[1] = entry(pattern('?review', 'ex:reviewFor', 'ex:product'), metadata(2, [ 'review' ], {
        termOrder: [{ term: DF.variable('review'), direction: 'asc' }],
      }));
      entries[2] = entry(pattern('?reviewer', 'ex:name', '?name'), metadata(1, [ 'reviewer', 'name' ], { termOrder }));
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const sideData = (await actor.test(action)).getSideData();
      expect(sideData.first).toBe(2);
      const result = await actor.run(action, sideData);
      await expect(result.metadata()).resolves.toMatchObject({ termOrder });
    });

    it('should have no term order if the first entry has none', async() => {
      const entries = reviewEntries();
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const result = await actor.run(action, (await actor.test(action)).getSideData());
      expect((await result.metadata()).termOrder).toBeUndefined();
    });

    it('should keep the default cardinality when it is lower', async() => {
      const entries = reviewEntries();
      const action: IActionRdfJoin = { type: 'inner', entries, context };
      const sideData = (await actor.test(action)).getSideData();
      const result = await actor.run(action, <any> { ...sideData, cardinality: 1_000 });
      await expect(result.metadata()).resolves.toMatchObject({ cardinality: { type: 'estimate', value: 2 }});
    });
  });
});
