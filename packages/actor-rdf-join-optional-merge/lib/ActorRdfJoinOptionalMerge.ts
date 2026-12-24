import { ActorRdfJoinMerge, createKeyComparator, MergeJoinIterator } from '@comunica/actor-rdf-join-inner-merge';
import type {
  IActionRdfJoin,
  IActorRdfJoinArgs,
  IActorRdfJoinOutputInner,
  IActorRdfJoinTestSideData,
} from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import type { TestResult } from '@comunica/core';
import { failTest, passTestWithSideData } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type { TermsOrder } from '@comunica/types';
import type * as RDF from '@rdfjs/types';

/**
 * A comunica Optional Merge RDF Join Actor.
 *
 * Left-joins two streams that both already arrive sorted on a shared variable, by reading each side once.
 */
export class ActorRdfJoinOptionalMerge extends ActorRdfJoin<IActorRdfJoinOptionalMergeTestSideData> {
  /**
   * The cost of reading one binding, relative to the optional hash join.
   */
  public static readonly ITERATION_COST = 0.3;
  /**
   * The cost of skipping ahead on the right side, in number of read bindings.
   */
  public static readonly SEEK_COST = 4;

  public constructor(args: IActorRdfJoinOptionalMergeArgs) {
    super(args, {
      logicalType: 'optional',
      physicalName: 'merge',
      limitEntries: 2,
      requiresVariableOverlap: true,
      canHandleUndefs: false,
    });
  }

  protected async getOutput(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinOptionalMergeTestSideData,
  ): Promise<IActorRdfJoinOutputInner> {
    const { metadatas, mergeKey } = sideData;
    return {
      result: {
        type: 'bindings',
        bindingsStream: new MergeJoinIterator(
          action.entries[0].output.bindingsStream,
          action.entries[1].output.bindingsStream,
          createKeyComparator(mergeKey),
          undefined,
          'optional',
        ),
        metadata: async() => await this.constructResultMetadata(
          action.entries,
          metadatas,
          action.context,
          { termOrder: metadatas[0].termOrder },
          true,
        ),
      },
    };
  }

  protected async getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinOptionalMergeTestSideData>> {
    const { metadatas } = sideData;
    const mergeKey = ActorRdfJoinMerge.getCommonOrderPrefix(metadatas);
    if (mergeKey.length === 0) {
      return failTest(`Actor ${this.name} can only join entries that are sorted on a shared variable`);
    }

    const requestInitialTimes = ActorRdfJoin.getRequestInitialTimes(metadatas);
    const requestItemTimes = ActorRdfJoin.getRequestItemTimes(metadatas);
    const cardinalityLeft = metadatas[0].cardinality.value;
    const cardinalityRight = metadatas[1].cardinality.value;
    let readRight = cardinalityRight;
    if (metadatas[1].canSeek) {
      // In the worst case, every left binding skips ahead on the right side.
      readRight = Math.min(cardinalityRight, cardinalityLeft * ActorRdfJoinOptionalMerge.SEEK_COST +
        ActorRdfJoin.getSharedVariableJoinCardinality(metadatas)!);
    }

    return passTestWithSideData({
      iterations: (cardinalityLeft + readRight) * ActorRdfJoinOptionalMerge.ITERATION_COST,
      persistedItems: 0,
      blockingItems: 0,
      requestTime: requestInitialTimes[0] + ActorRdfJoin.getRequestItemsTime(cardinalityLeft, requestItemTimes[0]) +
        requestInitialTimes[1] + ActorRdfJoin.getRequestItemsTime(cardinalityRight, requestItemTimes[1]),
    }, { ...sideData, mergeKey });
  }
}

export interface IActorRdfJoinOptionalMergeArgs extends IActorRdfJoinArgs<IActorRdfJoinOptionalMergeTestSideData> {}

export interface IActorRdfJoinOptionalMergeTestSideData extends IActorRdfJoinTestSideData {
  /**
   * The order prefix that both entries are sorted on.
   */
  mergeKey: TermsOrder<RDF.Variable>;
}
