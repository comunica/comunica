import { KeysHttp, KeysInitQuery, KeysQueryOperation, KeysQuerySourceIdentify } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { BindingsStream, IActionContext, IQuerySourceWrapper } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import {
  ActorOptimizeQueryOperationPruneEmptySourceOperations,
} from '../lib/ActorOptimizeQueryOperationPruneEmptySourceOperations';
import '@comunica/utils-jest';

const AF = new AlgebraFactory();
const DF = new DataFactory();

/**
 * Match a context that equals the given context, extended with an abort signal for ASK requests.
 * @param context The expected context without abort signal.
 */
function contextWithAbortSignal(context: ActionContext): any {
  return {
    asymmetricMatch(actual: ActionContext): boolean {
      if (!(actual.get(KeysHttp.httpAbortSignal) instanceof AbortSignal)) {
        return false;
      }
      try {
        expect(actual.delete(KeysHttp.httpAbortSignal)).toEqual(context);
        return true;
      } catch {
        return false;
      }
    },
    toString: () => 'contextWithAbortSignal',
  };
}

/**
 * Match a context that equals the given context, extended with ASK and COUNT batch entries.
 * @param context The expected context without batch entries.
 */
function contextWithBatchEntries(context: ActionContext): any {
  return {
    asymmetricMatch(actual: ActionContext): boolean {
      if (!actual.get(KeysQueryOperation.askBatchEntry) || !actual.get(KeysQueryOperation.countBatchEntry)) {
        return false;
      }
      try {
        expect(actual.delete(KeysQueryOperation.askBatchEntry).delete(KeysQueryOperation.countBatchEntry))
          .toEqual(context);
        return true;
      } catch {
        return false;
      }
    },
    toString: () => 'contextWithBatchEntries',
  };
}

describe('ActorOptimizeQueryOperationPruneEmptySourceOperations', () => {
  let bus: any;

  const ctx = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
  let source1: IQuerySourceWrapper;
  let sourceAsk: IQuerySourceWrapper;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    source1 = <any> {
      source: {
        referenceValue: 'source1',
        getSelectorShape: () => ({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.NOP,
              },
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.PATTERN,
              },
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.LINK,
              },
            },
          ],
        }),
        queryBindings: jest.fn((op) => {
          const bindingsStream = new ArrayIterator([], { autoStart: false });
          let card = 0;
          switch (op.type) {
            case Algebra.Types.NOP:
              card = 10;
              break;
            case Algebra.Types.PATTERN:
              card = op.predicate.value === 'empty' ? 0 : 10;
              break;
            case Algebra.Types.LINK:
              card = op.value === 'empty' ? 0 : 10;
              break;
          }
          bindingsStream.setProperty('metadata', { cardinality: { value: card }});
          return bindingsStream;
        }),
      },
    };
    sourceAsk = <any> {
      source: {
        referenceValue: 'source1',
        getSelectorShape: () => ({
          type: 'disjunction',
          children: [
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.ASK,
              },
            },
            {
              type: 'operation',
              operation: {
                operationType: 'type',
                type: Algebra.Types.NOP,
              },
            },
          ],
        }),
        async queryBoolean() {
          return true;
        },
      },
    };
  });

  describe('An ActorOptimizeQueryOperationPruneEmptySourceOperations instance', () => {
    let actor: ActorOptimizeQueryOperationPruneEmptySourceOperations;

    beforeEach(() => {
      actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
        name: 'actor',
        bus,
        useAskIfSupported: false,
      });
    });

    describe('test', () => {
      it('should handle operations without top-level source', async() => {
        await expect(actor.test({ context: new ActionContext(), operation: AF.createNop() })).resolves.toBeTruthy();
      });

      it('should not handle operations with top-level source', async() => {
        await expect(actor.test({
          context: new ActionContext(),
          operation: assignOperationSource(AF.createNop(), <any>{}),
        })).resolves.toFailTest(`Actor actor does not work with top-level operation sources.`);
      });
    });

    describe('run', () => {
      it('should not modify a nop', async() => {
        const opIn = AF.createNop();
        const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
        expect(opOut).toBe(opIn);
      });

      describe('with unions', () => {
        it('should not modify 0 children', async() => {
          const opIn = AF.createUnion([]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toBe(opIn);
        });

        it('should prune empty children', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
          ]));
        });

        it('should not prune non-patterns', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF.createNop(), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF.createNop(), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
          ]));
        });

        it('should not prune patterns without source', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            AF.createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            AF.createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
          ]));
        });

        it('should not prune for no empty children', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
          ]));
        });

        it('should prune all empty children', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([]));
        });

        it('should push up a single non-empty child', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
          );
        });

        it('should prune nested children', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p1.1'), DF.namedNode('o')), source1),
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p1.1.1'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              ]),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
            ]),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p1.1'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p1.1.1'), DF.namedNode('o')), source1),
            ]),
          ]));
        });
      });

      describe('with alts', () => {
        it('should not modify 0 children', async() => {
          const opIn = AF.createAlt([]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toBe(opIn);
        });

        it('should prune empty children', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
          ]));
        });

        it('should not prune non-links', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createSeq([]), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createSeq([]), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
          ]));
        });

        it('should not prune links without source', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            AF.createLink(DF.namedNode('empty')),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            AF.createLink(DF.namedNode('empty')),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
          ]));
        });

        it('should check links via patterns with valid variables', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
          ]);
          await actor.run({ operation: opIn, context: ctx });
          expect(source1.source.queryBindings).toHaveBeenCalledTimes(2);
          expect(source1.source.queryBindings).toHaveBeenCalledWith(
            AF.createPattern(DF.variable('s'), DF.namedNode('p1'), DF.variable('o')),
            contextWithBatchEntries(ctx),
          );
          expect(source1.source.queryBindings).toHaveBeenCalledWith(
            AF.createPattern(DF.variable('s'), DF.namedNode('empty'), DF.variable('o')),
            contextWithBatchEntries(ctx),
          );
        });

        it('should not prune for no empty children', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
          ]));
        });

        it('should prune all empty children', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createAlt([]));
        });

        it('should push up a single non-empty child', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
          );
        });

        it('should prune nested children', async() => {
          const opIn = AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('p1.1')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              AF.createAlt([
                assignOperationSource(AF.createLink(DF.namedNode('p1.1.1')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              ]),
            ]),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('p1.1')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('p1.1.1')), source1),
            ]),
          ]));
        });
      });

      describe('with mixed operations', () => {
        it('should prune alt in union', async() => {
          const opIn = AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
            ]),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
            assignOperationSource(AF
              .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            ]),
          ]));
        });

        it('should prune union in join in union', async() => {
          const opIn = AF.createUnion([
            AF.createNop(),
            AF.createJoin([
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              ]),
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p1.2'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p2.2'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              ]),
            ]),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([
            AF.createNop(),
            AF.createJoin([
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
              ]),
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p1.2'), DF.namedNode('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('p2.2'), DF.namedNode('o')), source1),
              ]),
            ]),
          ]));
        });
      });

      describe('with service operations', () => {
        it('should not modify children', async() => {
          const opIn = AF.createService(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              AF.createAlt([
                assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              ]),
            ]),
            DF.namedNode('source'),
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createService(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p2'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              AF.createAlt([
                assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              ]),
            ]),
            DF.namedNode('source'),
          ));
        });
      });

      describe('with from operations', () => {
        it('should not modify children', async() => {
          // The graphs of the patterns within a FROM are only rewritten when that FROM is executed,
          // so their emptiness may not be determined against the source's dataset here.
          const opIn = AF.createFrom(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              AF.createAlt([
                assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              ]),
            ]),
            [ DF.namedNode('g1') ],
            [ DF.namedNode('g2') ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createFrom(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('p1'), DF.namedNode('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.namedNode('o')), source1),
              AF.createAlt([
                assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              ]),
            ]),
            [ DF.namedNode('g1') ],
            [ DF.namedNode('g2') ],
          ));
        });
      });

      describe('with projections', () => {
        it('should prune if the projection now has missing variables in union', async() => {
          const opIn = AF.createProject(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([]));
        });

        it('should prune if the projection now has missing variables in alt', async() => {
          const opIn = AF.createProject(
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([]));
        });

        it('should not prune if the projection does not have missing variables in alt', async() => {
          const opIn = AF.createProject(
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('nonempty')), source1),
              AF.createAlt([
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
                assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              ]),
              assignOperationSource(AF.createLink(DF.namedNode('nonempty')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createProject(AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('nonempty')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('nonempty')), source1),
          ]), [ DF.variable('o') ]));
        });

        it('should not prune if the projection now has partial missing variables in alt', async() => {
          const opIn = AF.createProject(
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createProject(
            AF.createAlt([
              assignOperationSource(AF.createLink(DF.namedNode('p1')), source1),
              assignOperationSource(AF.createLink(DF.namedNode('p2')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          ));
        });

        it('should not prune if the projection has no missing variables', async() => {
          const opIn = AF.createProject(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createProject(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          ));
        });

        it('should not prune if the projection had other valid operations', async() => {
          const opIn = AF.createProject(
            AF.createUnion([
              AF.createJoin([
                AF.createUnion([
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                ]),
              ]),
              AF.createJoin([
                AF.createUnion([
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                ]),
              ]),
              AF.createJoin([
                AF.createUnion([
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                ]),
              ]),
            ]),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createProject(
            AF.createUnion([
              AF.createJoin([
                AF.createUnion([
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                ]),
              ]),
              AF.createJoin([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              ]),
            ]),
            [
              DF.variable('o'),
            ],
          ));
        });

        it('should prune if the projection contains mixed unions and joins', async() => {
          const opIn = AF.createProject(
            AF.createUnion([
              AF.createJoin([
                AF.createUnion([
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                ]),
              ]),
              AF.createJoin([
                AF.createUnion([
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                ]),
              ]),
              AF.createJoin([
                AF.createUnion([
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                  assignOperationSource(AF
                    .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                ]),
              ]),
            ]),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([]));
        });

        it('should prune out left joins with empty left operation', async() => {
          const opIn = AF.createProject(
            AF.createLeftJoin(
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
              ]),
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              ]),
            ),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createUnion([]));
        });

        it('should not prune out left joins with non-empty left operation', async() => {
          const opIn = AF.createProject(
            AF.createLeftJoin(
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              ]),
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              ]),
            ),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createProject(
            AF.createLeftJoin(
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              ]),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
            ),
            [
              DF.variable('o'),
            ],
          ));
        });

        it('should remove left joins operator with empty right operation', async() => {
          const opIn = AF.createProject(
            AF.createLeftJoin(
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              ]),
              AF.createUnion([
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
                assignOperationSource(AF
                  .createPattern(DF.namedNode('s'), DF.namedNode('empty'), DF.variable('o')), source1),
              ]),
            ),
            [
              DF.variable('o'),
            ],
          );
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(AF.createProject(
            AF.createUnion([
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
              assignOperationSource(AF
                .createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), DF.variable('o')), source1),
            ]),
            [
              DF.variable('o'),
            ],
          ));
        });

        describe('depending on the operations around empty ones', () => {
          const variable = DF.variable('o');
          const unionOf = (predicate: string): Algebra.Operation => AF.createUnion([
            assignOperationSource(AF.createPattern(DF.namedNode('s'), DF.namedNode(predicate), variable), source1),
            assignOperationSource(AF.createPattern(DF.namedNode('s'), DF.namedNode(predicate), variable), source1),
          ]);
          const altOf = (predicate: string): Algebra.Operation => AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode(predicate)), source1),
            assignOperationSource(AF.createLink(DF.namedNode(predicate)), source1),
          ]);
          const nonEmptyPattern = (): Algebra.Operation =>
            assignOperationSource(AF.createPattern(DF.namedNode('s'), DF.namedNode('nonEmpty'), variable), source1);
          // Becomes the non-empty pattern, so that the operations around it are rewritten while staying non-empty
          const partlyEmptyUnion = (): Algebra.Operation => AF.createUnion([
            nonEmptyPattern(),
            assignOperationSource(AF.createPattern(DF.namedNode('s'), DF.namedNode('empty'), variable), source1),
          ]);
          const pathOf = (predicate: Algebra.Operation): Algebra.Operation =>
            AF.createPath(DF.namedNode('s'), predicate, variable);
          const count = AF.createBoundAggregate(DF.variable('c'), 'count', AF.createWildcardExpression(), false);
          const booleanOf = (value: boolean): Algebra.Expression => AF.createTermExpression(DF.literal(
            String(value),
            DF.namedNode('http://www.w3.org/2001/XMLSchema#boolean'),
          ));

          it.each(<[string, () => Algebra.Operation][]> [
            [ 'join', () => AF.createJoin([ unionOf('nonEmpty'), unionOf('empty') ]) ],
            [ 'left join with an empty left', () => AF.createLeftJoin(unionOf('empty'), unionOf('nonEmpty')) ],
            [ 'minus with an empty left', () => AF.createMinus(unionOf('empty'), unionOf('nonEmpty')) ],
            [ 'filter', () => AF.createFilter(unionOf('empty'), AF.createTermExpression(variable)) ],
            [ 'extend', () => AF.createExtend(unionOf('empty'), DF.variable('x'), AF.createTermExpression(variable)) ],
            [ 'project', () => AF.createProject(unionOf('empty'), [ variable ]) ],
            [ 'distinct', () => AF.createDistinct(unionOf('empty')) ],
            [ 'reduced', () => AF.createReduced(unionOf('empty')) ],
            [ 'slice', () => AF.createSlice(unionOf('empty'), 1) ],
            [ 'order by', () => AF.createOrderBy(unionOf('empty'), [ AF.createTermExpression(variable) ]) ],
            [ 'graph', () => AF.createGraph(unionOf('empty'), DF.namedNode('g')) ],
            [ 'group with keys', () => AF.createGroup(unionOf('empty'), [ variable ], [ count ]) ],
            [ 'one-or-more path', () => pathOf(AF.createOneOrMorePath(altOf('empty'))) ],
            [ 'inverse path', () => pathOf(AF.createInv(altOf('empty'))) ],
            [ 'sequence path', () => pathOf(AF.createSeq([ altOf('nonEmpty'), altOf('empty') ])) ],
          ])('should prune if the projection has an empty %s', async(_, createOperation) => {
            const { operation: opOut } = await actor
              .run({ operation: AF.createProject(createOperation(), [ variable ]), context: ctx });
            expect(opOut).toEqual(AF.createUnion([]));
          });

          it.each(<[string, () => Algebra.Operation][]> [
            [ 'filter expression', () => AF.createFilter(
              unionOf('nonEmpty'),
              AF.createExistenceExpression(true, unionOf('empty')),
            ) ],
            [ 'extend expression', () => AF.createExtend(
              unionOf('nonEmpty'),
              DF.variable('x'),
              AF.createExistenceExpression(true, unionOf('empty')),
            ) ],
            [ 'minus right', () => AF.createMinus(unionOf('nonEmpty'), unionOf('empty')) ],
            [ 'group without keys', () => AF.createGroup(unionOf('empty'), [], [ count ]) ],
            [ 'values', () => AF.createJoin([ unionOf('nonEmpty'), AF.createValues([], [{}]) ]) ],
          ])('should not prune if the projection has an empty %s', async(_, createOperation) => {
            const { operation: opOut } = await actor
              .run({ operation: AF.createProject(createOperation(), [ variable ]), context: ctx });
            expect(opOut.type).toBe(Algebra.Types.PROJECT);
          });

          it.each(<[string, (path: Algebra.Operation) => Algebra.Operation][]> [
            [ 'zero-or-more', path => AF.createZeroOrMorePath(path) ],
            [ 'zero-or-one', path => AF.createZeroOrOnePath(path) ],
          ])('should keep the empty links of a %s path', async(_, createPath) => {
            const opIn = AF.createProject(pathOf(createPath(altOf('empty'))), [ variable ]);
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(opIn);
          });

          it.each(<[string, (path: Algebra.Operation) => Algebra.Operation][]> [
            [ 'inverse', path => AF.createInv(path) ],
            [ 'one-or-more', path => AF.createOneOrMorePath(path) ],
          ])('should keep a non-empty %s path', async(_, createPath) => {
            const nonEmptyLink = (): Algebra.Operation =>
              assignOperationSource(AF.createLink(DF.namedNode('nonEmpty')), source1);
            const opIn = AF.createProject(pathOf(createPath(AF.createAlt([
              nonEmptyLink(),
              assignOperationSource(AF.createLink(DF.namedNode('empty')), source1),
            ]))), [ variable ]);
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(AF.createProject(pathOf(createPath(nonEmptyLink())), [ variable ]));
          });

          it('should remove minus operations with empty right operation', async() => {
            const opIn = AF.createProject(AF.createMinus(unionOf('nonEmpty'), unionOf('empty')), [ variable ]);
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(AF.createProject(unionOf('nonEmpty'), [ variable ]));
          });

          it('should keep minus operations with non-empty right operation', async() => {
            const opIn = AF.createProject(AF.createMinus(unionOf('nonEmpty'), partlyEmptyUnion()), [ variable ]);
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(AF.createProject(
              AF.createMinus(unionOf('nonEmpty'), nonEmptyPattern()),
              [ variable ],
            ));
          });

          it.each([ true, false ])('should replace an existence with not %s over an empty operation', async(not) => {
            const { operation: opOut } = await actor.run({
              operation: AF.createProject(AF.createFilter(
                unionOf('nonEmpty'),
                AF.createOperatorExpression('&&', [
                  AF.createTermExpression(variable),
                  AF.createExistenceExpression(not, unionOf('empty')),
                ]),
              ), [ variable ]),
              context: ctx,
            });
            expect(opOut).toEqual(AF.createProject(AF.createFilter(
              unionOf('nonEmpty'),
              AF.createOperatorExpression('&&', [
                AF.createTermExpression(variable),
                booleanOf(not),
              ]),
            ), [ variable ]));
          });

          it('should keep an existence over a non-empty operation', async() => {
            const opIn = AF.createProject(AF.createExtend(
              unionOf('nonEmpty'),
              DF.variable('x'),
              AF.createExistenceExpression(true, AF.createJoin([ unionOf('nonEmpty'), partlyEmptyUnion() ])),
            ), [ variable ]);
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(AF.createProject(AF.createExtend(
              unionOf('nonEmpty'),
              DF.variable('x'),
              AF.createExistenceExpression(true, AF.createJoin([ unionOf('nonEmpty'), nonEmptyPattern() ])),
            ), [ variable ]));
          });

          it('should remove children of unions that have become empty', async() => {
            const opIn = AF.createProject(AF.createUnion([
              AF.createJoin([ unionOf('nonEmpty'), unionOf('empty') ]),
              unionOf('nonEmpty'),
              unionOf('nonEmpty'),
            ]), [ variable ]);
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(AF.createProject(AF.createUnion([
              unionOf('nonEmpty'),
              unionOf('nonEmpty'),
            ]), [ variable ]));
          });

          it('should replace the empty operation of a group without keys', async() => {
            const opIn = AF.createProject(
              AF.createGroup(AF.createJoin([ unionOf('nonEmpty'), unionOf('empty') ]), [], [ count ]),
              [ variable ],
            );
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(AF.createProject(
              AF.createGroup(AF.createValues([], []), [], [ count ]),
              [ variable ],
            ));
          });

          it('should keep the non-empty operation of a group without keys', async() => {
            const opIn = AF.createProject(AF.createGroup(partlyEmptyUnion(), [], [ count ]), [ variable ]);
            const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
            expect(opOut).toEqual(AF.createProject(AF.createGroup(nonEmptyPattern(), [], [ count ]), [ variable ]));
          });
        });
      });

      describe('with batched ASK queries', () => {
        let sourceAsk2: IQuerySourceWrapper;
        let send: jest.Mock;

        function pattern(predicate: string, source: IQuerySourceWrapper): Algebra.Pattern {
          const operation = AF.createPattern(DF.namedNode('s'), DF.namedNode(predicate), DF.namedNode('o'));
          return assignOperationSource(operation, source);
        }

        beforeEach(() => {
          actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
            name: 'actor',
            bus,
            useAskIfSupported: true,
            askTimeout: 0,
          });
          send = jest.fn(async(queries: any[]) => queries
            .map(({ operation }) => operation.input.predicate.value !== 'empty'));
          const queryBoolean = async(operation: Algebra.Ask, context: IActionContext): Promise<boolean> =>
            context.getSafe(KeysQueryOperation.askBatchEntry).fill({ operation, context }, send);
          sourceAsk.source.queryBoolean = queryBoolean;
          sourceAsk.source.getSelectorShape = async() => ({
            type: 'operation',
            operation: { operationType: 'wildcard' },
          });
          sourceAsk2 = <any> { source: { ...sourceAsk.source, referenceValue: 'source2' }};
        });

        it('should send the ASK queries of a source in a single batch', async() => {
          const opIn = AF.createUnion([
            pattern('p1', sourceAsk),
            pattern('empty', sourceAsk),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(
            pattern('p1', sourceAsk),
          );
          expect(send).toHaveBeenCalledTimes(1);
          expect(send.mock.calls[0][0]).toHaveLength(2);
        });

        it('should not pass a batch entry to the ASK queries if batching is disabled', async() => {
          actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
            name: 'actor',
            bus,
            useAskIfSupported: true,
            askTimeout: 0,
            batchAskQueries: false,
          });
          const queryBoolean = jest.fn(async(_operation: Algebra.Ask, context: IActionContext) =>
            !context.has(KeysQueryOperation.askBatchEntry));
          sourceAsk.source.queryBoolean = queryBoolean;
          const opIn = AF.createUnion([
            pattern('p1', sourceAsk),
            pattern('p2', sourceAsk),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(opIn);
          expect(queryBoolean).toHaveBeenCalledTimes(2);
        });

        it('should send the ASK queries of different sources in different batches', async() => {
          const opIn = AF.createUnion([
            pattern('p1', sourceAsk),
            pattern('p1', sourceAsk2),
          ]);
          await actor.run({ operation: opIn, context: ctx });
          expect(send).toHaveBeenCalledTimes(2);
          expect(send.mock.calls[0][0]).toHaveLength(1);
          expect(send.mock.calls[1][0]).toHaveLength(1);
        });

        it('should send the ASK queries of a source once the other checks of that source are answered', async() => {
          // The first check uses ASK, the second one COUNT, without results
          let checks = 0;
          const queryBindings = jest.fn((): BindingsStream => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.setProperty('metadata', { cardinality: { type: 'exact', value: 0 }});
            return bindingsStream;
          });
          sourceAsk.source.queryBindings = queryBindings;
          sourceAsk.source.getSelectorShape = async() => checks++ === 0 ?
              { type: 'operation', operation: { operationType: 'wildcard' }} :
              { type: 'operation', operation: { operationType: 'type', type: Algebra.Types.NOP }};
          const opIn = AF.createUnion([
            pattern('p1', sourceAsk),
            pattern('p2', sourceAsk),
          ]);
          const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
          expect(opOut).toEqual(
            pattern('p1', sourceAsk),
          );
          expect(queryBindings).toHaveBeenCalledTimes(1);
          expect(send).toHaveBeenCalledTimes(1);
          expect(send.mock.calls[0][0]).toHaveLength(1);
        });
      });
    });

    describe('with batched COUNT queries', () => {
      let sourceCount: IQuerySourceWrapper;
      let sourceCount2: IQuerySourceWrapper;
      let sendCount: jest.Mock;
      let sendAsk: jest.Mock;

      function pattern(predicate: string, source: IQuerySourceWrapper): Algebra.Pattern {
        const operation = AF.createPattern(DF.namedNode('s'), DF.namedNode(predicate), DF.namedNode('o'));
        return assignOperationSource(operation, source);
      }

      beforeEach(() => {
        actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
          name: 'actor',
          bus,
          useAskIfSupported: false,
          askTimeout: 0,
        });
        sendCount = jest.fn(async(queries: any[]) => queries
          .map(({ operation }) => operation.predicate.value === 'empty' ? 0 : 10));
        sendAsk = jest.fn(async(queries: any[]) => queries
          .map(({ operation }) => operation.input.predicate.value !== 'empty'));
        // Patterns with predicate 'estimate' have an estimated cardinality, which is verified with ASK
        const queryBindings = jest.fn((operation: Algebra.Pattern, context: IActionContext): BindingsStream => {
          const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
          const cardinality = operation.predicate.value === 'estimate' ?
            Promise.resolve({ type: 'estimate', value: 5 }) :
            context.getSafe(KeysQueryOperation.countBatchEntry).fill({ operation, context }, sendCount)
              .then(value => ({ type: 'exact', value }));
          // eslint-disable-next-line ts/no-floating-promises
          cardinality.then(value => bindingsStream.setProperty('metadata', { cardinality: value }));
          return bindingsStream;
        });
        const queryBoolean = async(operation: Algebra.Ask, context: IActionContext): Promise<boolean> =>
          context.getSafe(KeysQueryOperation.askBatchEntry).fill({ operation, context }, sendAsk);
        sourceCount = <any> {
          source: {
            referenceValue: 'source1',
            getSelectorShape: async() => ({ type: 'operation', operation: { operationType: 'wildcard' }}),
            queryBindings,
            queryBoolean,
          },
        };
        sourceCount2 = <any> { source: { ...sourceCount.source, referenceValue: 'source2' }};
      });

      it('should send the COUNT queries of a source in a single batch', async() => {
        const opIn = AF.createUnion([
          pattern('p1', sourceCount),
          pattern('empty', sourceCount),
        ]);
        const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
        expect(opOut).toEqual(
          pattern('p1', sourceCount),
        );
        expect(sendCount).toHaveBeenCalledTimes(1);
        expect(sendCount.mock.calls[0][0]).toHaveLength(2);
      });

      it('should not pass a batch entry to the COUNT queries if batching is disabled', async() => {
        actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
          name: 'actor',
          bus,
          useAskIfSupported: false,
          batchCountQueries: false,
        });
        const queryBindings = jest.fn((_operation: Algebra.Operation, context: IActionContext): BindingsStream => {
          const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
          bindingsStream.setProperty('metadata', {
            cardinality: { type: 'exact', value: context.has(KeysQueryOperation.countBatchEntry) ? 0 : 10 },
          });
          return bindingsStream;
        });
        sourceCount.source.queryBindings = queryBindings;
        const opIn = AF.createUnion([
          pattern('p1', sourceCount),
          pattern('p2', sourceCount),
        ]);
        const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
        expect(opOut).toEqual(opIn);
        expect(queryBindings).toHaveBeenCalledTimes(2);
      });

      it('should send the COUNT queries of different sources in different batches', async() => {
        const opIn = AF.createUnion([
          pattern('p1', sourceCount),
          pattern('p1', sourceCount2),
        ]);
        await actor.run({ operation: opIn, context: ctx });
        expect(sendCount).toHaveBeenCalledTimes(2);
        expect(sendCount.mock.calls[0][0]).toHaveLength(1);
        expect(sendCount.mock.calls[1][0]).toHaveLength(1);
      });

      it('should not let the COUNT queries of a source wait for checks of that source that use ASK', async() => {
        actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
          name: 'actor',
          bus,
          useAskIfSupported: true,
          askTimeout: 0,
        });
        // The first check uses ASK, the second one COUNT
        let checks = 0;
        sourceCount.source.getSelectorShape = async() => checks++ === 0 ?
            { type: 'operation', operation: { operationType: 'wildcard' }} :
            { type: 'operation', operation: { operationType: 'type', type: Algebra.Types.NOP }};
        const opIn = AF.createUnion([
          pattern('p1', sourceCount),
          pattern('empty', sourceCount),
        ]);
        const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
        expect(opOut).toEqual(
          pattern('p1', sourceCount),
        );
        expect(sendAsk).toHaveBeenCalledTimes(1);
        expect(sendCount).toHaveBeenCalledTimes(1);
      });

      it('should not let the COUNT queries of a source wait for checks of it that verify an estimate', async() => {
        const opIn = AF.createUnion([
          pattern('estimate', sourceCount),
          pattern('empty', sourceCount),
        ]);
        const { operation: opOut } = await actor.run({ operation: opIn, context: ctx });
        expect(opOut).toEqual(
          pattern('estimate', sourceCount),
        );
        expect(sendAsk).toHaveBeenCalledTimes(1);
        expect(sendCount).toHaveBeenCalledTimes(1);
      });
    });

    describe('hasSourceResults', () => {
      describe('for ask false', () => {
        it('should be true for cardinality > 0', async() => {
          await expect(actor.hasSourceResults(AF, source1, AF.createNop(), ctx)).resolves.toBeTruthy();
        });

        it('should be false for cardinality === 0', async() => {
          source1.source.queryBindings = () => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.setProperty('metadata', { cardinality: { type: 'exact', value: 0 }});
            return bindingsStream;
          };
          await expect(actor.hasSourceResults(AF, source1, AF.createNop(), ctx)).resolves.toBeFalsy();
        });

        it('should verify cardinality estimates via ASK', async() => {
          sourceAsk.source.queryBindings = () => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.setProperty('metadata', { cardinality: { type: 'estimate', value: 1 }});
            return bindingsStream;
          };
          jest.spyOn(sourceAsk.source, 'queryBoolean').mockResolvedValueOnce(false);
          expect(sourceAsk.source.queryBoolean).not.toHaveBeenCalled();
          await expect(actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx)).resolves.toBeFalsy();
          expect(sourceAsk.source.queryBoolean).toHaveBeenCalledTimes(1);
        });

        it('should not verify cardinality estimates via ASK if source does not support it', async() => {
          sourceAsk.source.queryBindings = () => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.setProperty('metadata', { cardinality: { type: 'estimate', value: 1 }});
            return bindingsStream;
          };
          sourceAsk.source.getSelectorShape = async() => ({
            type: 'operation',
            operation: {
              operationType: 'pattern',
              pattern: AF.createPattern(
                DF.variable('s'),
                DF.variable('p'),
                DF.variable('o'),
                DF.variable('g'),
              ),
            },
          });
          jest.spyOn(sourceAsk.source, 'queryBoolean').mockResolvedValueOnce(false);
          expect(sourceAsk.source.queryBoolean).not.toHaveBeenCalled();
          await expect(actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx)).resolves.toBeTruthy();
          expect(sourceAsk.source.queryBoolean).not.toHaveBeenCalled();
        });

        it('should reject for an erroring query', async() => {
          source1.source.queryBindings = () => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.emit('error', new Error(`queryBindings error in ActorOptimizeQueryOperationPruneEmptySourceOperations`));
            return bindingsStream;
          };
          await expect(actor.hasSourceResults(AF, source1, AF.createNop(), ctx)).rejects
            .toThrow(`queryBindings error in ActorOptimizeQueryOperationPruneEmptySourceOperations`);
        });

        it('should not wrap the operation', async() => {
          await actor.hasSourceResults(AF, source1, AF.createNop(), ctx);
          expect(source1.source.queryBindings).toHaveBeenCalledWith(AF.createNop(), ctx);
        });

        it('should merge action and source contexts', async() => {
          const sourceContext = new ActionContext({ 'urn:sckey': true });
          const actionContext = new ActionContext({ 'urn:ackey': false });
          const mergedContext = sourceContext.merge(actionContext);
          const op = AF.createNop();
          await actor.hasSourceResults(AF, { ...source1, context: sourceContext }, op, actionContext);
          expect(source1.source.queryBindings).toHaveBeenCalledWith(op, mergedContext);
        });

        it('should be true for 0 cardinality on source with traversal enabled', async() => {
          source1.context = new ActionContext().set(KeysQuerySourceIdentify.traverse, true);
          source1.source.queryBindings = () => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.setProperty('metadata', { cardinality: { type: 'exact', value: 0 }});
            return bindingsStream;
          };
          await expect(actor.hasSourceResults(AF, source1, AF.createNop(), ctx)).resolves.toBeTruthy();
        });

        it('should be true for 0 cardinality on the target of a SERVICE SILENT clause', async() => {
          source1.context = new ActionContext().set(KeysQueryOperation.silent, true);
          source1.source.queryBindings = () => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.setProperty('metadata', { cardinality: { type: 'exact', value: 0 }});
            return bindingsStream;
          };
          await expect(actor.hasSourceResults(AF, source1, AF.createNop(), ctx)).resolves.toBeTruthy();
        });

        it('should be true for 0 cardinality on source with traversal enabled via action context', async() => {
          const actionContext = new ActionContext({ [KeysQuerySourceIdentify.traverse.name]: true });
          source1.context = new ActionContext();
          source1.source.queryBindings = () => {
            const bindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
            bindingsStream.setProperty('metadata', { cardinality: { type: 'exact', value: 0 }});
            return bindingsStream;
          };
          await expect(actor.hasSourceResults(AF, source1, AF.createNop(), actionContext)).resolves.toBeTruthy();
        });
      });

      describe('for ask true', () => {
        beforeEach(() => {
          actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
            name: 'actor',
            bus,
            useAskIfSupported: true,
          });
        });

        it('should be true for a source supporting ask and returning true', async() => {
          await expect(actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx)).resolves.toBeTruthy();
        });

        it('should be false for a source supporting ask and returning false', async() => {
          sourceAsk.source.queryBoolean = async() => false;
          await expect(actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx)).resolves.toBeFalsy();
        });

        it('should wrap the operation in an ask operation', async() => {
          jest.spyOn(sourceAsk.source, 'queryBoolean').mockImplementation(async() => true);
          await actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx);
          expect(sourceAsk.source.queryBoolean)
            .toHaveBeenCalledWith(AF.createAsk(AF.createNop()), contextWithAbortSignal(ctx));
        });

        it('should assume results if the ASK query fails without timeout', async() => {
          actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
            name: 'actor',
            bus,
            useAskIfSupported: true,
            askTimeout: 0,
          });
          jest.spyOn(sourceAsk.source, 'queryBoolean').mockRejectedValue(new Error('ASK error'));
          await expect(actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx)).resolves.toBeTruthy();
        });

        it('should pass the ASK query context as-is if the timeout is disabled', async() => {
          actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
            name: 'actor',
            bus,
            useAskIfSupported: true,
            askTimeout: 0,
          });
          jest.spyOn(sourceAsk.source, 'queryBoolean').mockImplementation(async() => false);
          await expect(actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx)).resolves.toBeFalsy();
          expect(sourceAsk.source.queryBoolean).toHaveBeenCalledWith(AF.createAsk(AF.createNop()), ctx);
        });

        it('should combine an existing abort signal with the ASK abort signal', async() => {
          const existingAbortController = new AbortController();
          const ctxSignal = ctx.set(KeysHttp.httpAbortSignal, existingAbortController.signal);
          let signal: AbortSignal | undefined;
          jest.spyOn(sourceAsk.source, 'queryBoolean').mockImplementation(async(_op, context) => {
            signal = context.get(KeysHttp.httpAbortSignal);
            return true;
          });
          await actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctxSignal);
          expect(signal).not.toBe(existingAbortController.signal);
          existingAbortController.abort();
          expect(signal!.aborted).toBeTruthy();
        });

        describe('with a slow ASK query', () => {
          let signal: AbortSignal | undefined;
          let rejectAsk: (error: Error) => void;

          beforeEach(() => {
            jest.useFakeTimers();
            actor = new ActorOptimizeQueryOperationPruneEmptySourceOperations({
              name: 'actor',
              bus,
              useAskIfSupported: true,
              askTimeout: 1000,
            });
            jest.spyOn(sourceAsk.source, 'queryBoolean').mockImplementation((_op, context) => {
              signal = context.get(KeysHttp.httpAbortSignal);
              return new Promise((_resolve, reject) => {
                rejectAsk = reject;
              });
            });
          });

          afterEach(() => {
            jest.useRealTimers();
          });

          it('should assume results and abort the request on timeout', async() => {
            const promise = actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx);
            await jest.advanceTimersByTimeAsync(999);
            expect(signal!.aborted).toBeFalsy();
            await jest.advanceTimersByTimeAsync(1);
            await expect(promise).resolves.toBeTruthy();
            expect(signal!.aborted).toBeTruthy();
            rejectAsk(new Error('aborted'));
          });

          it('should assume results if the ASK query fails before the timeout', async() => {
            const promise = actor.hasSourceResults(AF, sourceAsk, AF.createNop(), ctx);
            await jest.advanceTimersByTimeAsync(10);
            rejectAsk(new Error('ASK error'));
            await expect(promise).resolves.toBeTruthy();
            expect(jest.getTimerCount()).toBe(0);
          });
        });

        it('should fallback to queryBindings if the source does not accept ask', async() => {
          await expect(actor.hasSourceResults(AF, source1, AF.createNop(), ctx)).resolves.toBeTruthy();
          expect(source1.source.queryBindings).toHaveBeenCalledTimes(1);
        });
      });
    });
  });
});
