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
import { setCardinalityType } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';

/**
 * A comunica Minus Merge RDF Join Actor.
 *
 * Removes the left bindings that occur in the right stream, by reading each side once.
 * Both streams must already arrive sorted on all shared variables.
 */
export class ActorRdfJoinMinusMerge extends ActorRdfJoin<IActorRdfJoinMinusMergeTestSideData> {
  /**
   * The cost of reading one binding, relative to the minus hash join.
   */
  public static readonly ITERATION_COST = 0.3;

  public constructor(args: IActorRdfJoinMinusMergeArgs) {
    super(args, {
      logicalType: 'minus',
      physicalName: 'merge',
      limitEntries: 2,
      requiresVariableOverlap: true,
      canHandleUndefs: false,
    });
  }

  protected async getOutput(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinMinusMergeTestSideData,
  ): Promise<IActorRdfJoinOutputInner> {
    const output = action.entries[0].output;
    return {
      result: {
        type: 'bindings',
        bindingsStream: new MergeJoinIterator(
          output.bindingsStream,
          action.entries[1].output.bindingsStream,
          createKeyComparator(sideData.mergeKey),
          undefined,
          'minus',
        ),
        metadata: async() => ({ ...setCardinalityType(await output.metadata(), 'estimate'), canSeek: undefined }),
      },
    };
  }

  protected async getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinMinusMergeTestSideData>> {
    const { metadatas } = sideData;
    const mergeKey = ActorRdfJoinMerge.getCommonOrderPrefix(metadatas);
    if (mergeKey.length < ActorRdfJoin.overlappingVariables(metadatas).length) {
      return failTest(`Actor ${this.name} can only join entries that are sorted on all shared variables`);
    }
    // The graph variable of a surrounding GRAPH must not be compared.
    if (action.graphVariableFromParentScope) {
      return failTest(`Actor ${this.name} can not join entries within the scope of a graph variable`);
    }

    const requestInitialTimes = ActorRdfJoin.getRequestInitialTimes(metadatas);
    const requestItemTimes = ActorRdfJoin.getRequestItemTimes(metadatas);
    const cardinalityLeft = metadatas[0].cardinality.value;
    const cardinalityRight = metadatas[1].cardinality.value;

    return passTestWithSideData({
      iterations: (cardinalityLeft + cardinalityRight) * ActorRdfJoinMinusMerge.ITERATION_COST,
      persistedItems: 0,
      blockingItems: 0,
      requestTime: requestInitialTimes[0] + ActorRdfJoin.getRequestItemsTime(cardinalityLeft, requestItemTimes[0]) +
        requestInitialTimes[1] + ActorRdfJoin.getRequestItemsTime(cardinalityRight, requestItemTimes[1]),
    }, { ...sideData, mergeKey });
  }
}

export interface IActorRdfJoinMinusMergeArgs extends IActorRdfJoinArgs<IActorRdfJoinMinusMergeTestSideData> {}

export interface IActorRdfJoinMinusMergeTestSideData extends IActorRdfJoinTestSideData {
  /**
   * The order that both entries are sorted on.
   */
  mergeKey: TermsOrder<RDF.Variable>;
}
