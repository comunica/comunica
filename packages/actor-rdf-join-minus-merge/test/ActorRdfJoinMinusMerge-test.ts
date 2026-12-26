import type { IActionRdfJoin } from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { Bindings, IActionContext, IJoinEntry, MetadataBindings, TermsOrder } from '@comunica/types';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorRdfJoinMinusMerge } from '../lib/ActorRdfJoinMinusMerge';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);

function order(...variables: string[]): TermsOrder<RDF.Variable> {
  return variables.map(variable => ({ term: DF.variable(variable), direction: 'asc' }));
}

function bind(values: Record<string, string>): Bindings {
  return BF.bindings(Object.entries(values).map(([ key, value ]) => [ DF.variable(key), DF.literal(value) ]));
}

function entry(
  variables: string,
  cardinality: number,
  bindings: Record<string, string>[] = [],
  metadata: Partial<MetadataBindings> = {},
): IJoinEntry {
  return {
    output: {
      type: 'bindings',
      bindingsStream: new ArrayIterator<Bindings>(bindings.map(bind), { autoStart: false }),
      metadata: async() => ({
        state: new MetadataValidationState(),
        cardinality: { type: 'exact', value: cardinality },
        variables: [ ...variables ].map(variable => ({ variable: DF.variable(variable), canBeUndef: false })),
        termOrder: order(...variables),
        ...metadata,
      }),
    },
    operation: <any> {},
  };
}

describe('ActorRdfJoinMinusMerge', () => {
  let context: IActionContext;
  let actor: ActorRdfJoinMinusMerge;

  beforeEach(() => {
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    actor = new ActorRdfJoinMinusMerge({
      name: 'actor',
      bus: new Bus({ name: 'bus' }),
      mediatorJoinSelectivity: <any> { mediate: async() => ({ selectivity: 1 }) },
    });
  });

  function action(left: IJoinEntry, right: IJoinEntry, args: Partial<IActionRdfJoin> = {}): IActionRdfJoin {
    return { type: 'minus', entries: [ left, right ], context, ...args };
  }

  it('should be an RDF join actor', () => {
    expect(actor).toBeInstanceOf(ActorRdfJoin);
  });

  describe('test', () => {
    it('should not handle inner joins', async() => {
      await expect(actor.test(action(entry('ab', 5), entry('ac', 4), { type: 'inner' }))).resolves
        .toFailTest(`actor can only handle logical joins of type 'minus', while 'inner' was given.`);
    });

    it('should not handle entries without shared variables', async() => {
      await expect(actor.test(action(entry('ab', 5), entry('cd', 4)))).resolves
        .toFailTest('Actor actor can only join entries with at least one common variable');
    });

    it.each([
      [ 'no shared variable', 'ab', 'ca' ],
      [ 'only some of the shared variables', 'abc', 'acb' ],
    ])('should not handle entries that are sorted on %s', async(_, left, right) => {
      await expect(actor.test(action(entry(left, 5), entry(right, 4)))).resolves
        .toFailTest('Actor actor can only join entries that are sorted on all shared variables');
    });

    it('should not handle undefs', async() => {
      const variables = [{ variable: DF.variable('a'), canBeUndef: true }];
      await expect(actor.test(action(entry('ab', 5), entry('a', 4, [], { variables })))).resolves
        .toFailTest('Actor actor can not join streams containing undefs');
    });

    it('should not handle entries within the scope of a graph variable', async() => {
      const graphVariableFromParentScope = DF.variable('a');
      await expect(actor.test(action(entry('ab', 5), entry('ac', 4), { graphVariableFromParentScope }))).resolves
        .toFailTest('Actor actor can not join entries within the scope of a graph variable');
    });

    it('should pass on sorted entries', async() => {
      await expect(actor.test(action(
        entry('ab', 10, [], { requestTime: 10, pageSize: 100 }),
        entry('ac', 1000, [], { requestTime: 20, pageSize: 100 }),
      ))).resolves.toPassTest({
        iterations: 1010 * 0.3,
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 10 * 0.1 + 1000 * 0.2,
      });
    });
  });

  describe('run', () => {
    it('should remove left bindings that occur in the right entry', async() => {
      const join = action(
        entry('abc', 4, [
          { a: '1', b: '1', c: '1' },
          { a: '2', b: '1', c: '1' },
          { a: '2', b: '1', c: '2' },
          { a: '2', b: '2', c: '1' },
          { a: '4', b: '1', c: '1' },
        ], { canSeek: true }),
        entry('abd', 3, [{ a: '2', b: '1', d: '1' }, { a: '2', b: '1', d: '2' }, { a: '3', b: '1', d: '1' }]),
      );
      const output = await actor.run(join, (await actor.test(join)).getSideData());
      await expect(output.metadata()).resolves.toEqual({
        ...await join.entries[0].output.metadata(),
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: 4 },
        canSeek: undefined,
      });
      await expect(output.bindingsStream.toArray()).resolves.toEqualBindingsArray([
        bind({ a: '1', b: '1', c: '1' }),
        bind({ a: '2', b: '2', c: '1' }),
        bind({ a: '4', b: '1', c: '1' }),
      ]);
    });
  });
});
