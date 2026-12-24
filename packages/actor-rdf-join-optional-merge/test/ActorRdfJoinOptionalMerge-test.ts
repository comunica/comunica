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
import { ActorRdfJoinOptionalMerge } from '../lib/ActorRdfJoinOptionalMerge';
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

describe('ActorRdfJoinOptionalMerge', () => {
  let context: IActionContext;
  let actor: ActorRdfJoinOptionalMerge;

  beforeEach(() => {
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    actor = new ActorRdfJoinOptionalMerge({
      name: 'actor',
      bus: new Bus({ name: 'bus' }),
      mediatorJoinSelectivity: <any> { mediate: async() => ({ selectivity: 1 }) },
    });
  });

  function action(left: IJoinEntry, right: IJoinEntry, args: Partial<IActionRdfJoin> = {}): IActionRdfJoin {
    return { type: 'optional', entries: [ left, right ], context, ...args };
  }

  it('should be an RDF join actor', () => {
    expect(actor).toBeInstanceOf(ActorRdfJoin);
  });

  describe('test', () => {
    it('should not handle inner joins', async() => {
      await expect(actor.test(action(entry('ab', 5), entry('ac', 4), { type: 'inner' }))).resolves
        .toFailTest(`actor can only handle logical joins of type 'optional', while 'inner' was given.`);
    });

    it('should not handle entries that are not sorted on a shared variable', async() => {
      await expect(actor.test(action(entry('ab', 5), entry('ca', 4)))).resolves
        .toFailTest('Actor actor can only join entries that are sorted on a shared variable');
    });

    it('should not handle undefs', async() => {
      const variables = [{ variable: DF.variable('a'), canBeUndef: true }];
      await expect(actor.test(action(entry('ab', 5), entry('a', 4, [], { variables })))).resolves
        .toFailTest('Actor actor can not join streams containing undefs');
    });

    it('should read both entries in full if the right one can not skip', async() => {
      await expect(actor.test(action(
        entry('ab', 10, [], { requestTime: 10, pageSize: 100, canSeek: true }),
        entry('ac', 1000, [], { requestTime: 20, pageSize: 100 }),
      ))).resolves.toPassTest({
        iterations: 1010 * 0.3,
        persistedItems: 0,
        blockingItems: 0,
        requestTime: 10 * 0.1 + 1000 * 0.2,
      });
    });

    it.each([
      [ 'skip for every left binding', 1000, 10 + 10 * 4 + 10 ],
      [ 'read in full if that is cheaper', 30, 10 + 30 ],
    ])('should let the right entry %s if it can skip', async(_, cardinality, reads) => {
      await expect(actor.test(action(entry('ab', 10), entry('ac', cardinality, [], { canSeek: true })))).resolves
        .toPassTest({ iterations: reads * 0.3, persistedItems: 0, blockingItems: 0, requestTime: 0 });
    });
  });

  describe('run', () => {
    it('should left-join sorted entries and keep the order of the left entry', async() => {
      const join = action(
        entry('ab', 4, [{ a: '1', b: '1' }, { a: '2', b: '1' }, { a: '2', b: '2' }, { a: '4', b: '1' }]),
        entry('ac', 3, [{ a: '2', c: '1' }, { a: '2', c: '2' }, { a: '3', c: '1' }]),
      );
      const output = await actor.run(join, (await actor.test(join)).getSideData());
      await expect(output.metadata()).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'estimate', value: expect.any(Number) },
        variables: [
          { variable: DF.variable('a'), canBeUndef: false },
          { variable: DF.variable('b'), canBeUndef: false },
          { variable: DF.variable('c'), canBeUndef: true },
        ],
        termOrder: order('a', 'b'),
      });
      await expect(output.bindingsStream.toArray()).resolves.toEqualBindingsArray([
        bind({ a: '1', b: '1' }),
        bind({ a: '2', b: '1', c: '1' }),
        bind({ a: '2', b: '1', c: '2' }),
        bind({ a: '2', b: '2', c: '1' }),
        bind({ a: '2', b: '2', c: '2' }),
        bind({ a: '4', b: '1' }),
      ]);
    });
  });
});
