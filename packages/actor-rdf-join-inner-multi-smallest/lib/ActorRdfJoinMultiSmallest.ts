import type {
  IActionRdfJoin,
  IActorRdfJoinOutputInner,
  IActorRdfJoinArgs,
  MediatorRdfJoin,
  IActorRdfJoinTestSideData,
} from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import type { MediatorRdfJoinEntriesSort } from '@comunica/bus-rdf-join-entries-sort';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { TestResult } from '@comunica/core';
import { passTestWithSideData } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type {
  IJoinEntry,
  IActionContext,
  IJoinEntryWithMetadata,
  ComunicaDataFactory,
  IQueryOperationResultBindings,
} from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { readAhead } from '@comunica/utils-iterator';
import { getSafeBindings } from '@comunica/utils-query-operation';

/**
 * A Multi Smallest RDF Join Actor.
 * It accepts 3 or more streams, joins the smallest two, and joins the result with the remaining streams.
 */
export class ActorRdfJoinMultiSmallest extends ActorRdfJoin<IActorRdfJoinMultiSmallestTestSideData> {
  public readonly mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  public readonly mediatorJoin: MediatorRdfJoin;
  public readonly readAheadLimit: number;

  public constructor(args: IActorRdfJoinMultiSmallestArgs) {
    super(args, {
      logicalType: 'inner',
      physicalName: 'multi-smallest',
      limitEntries: 3,
      limitEntriesMin: true,
      canHandleUndefs: true,
    });
    this.mediatorJoinEntriesSort = args.mediatorJoinEntriesSort;
    this.mediatorJoin = args.mediatorJoin;
    // A missing limit, as in configs that were compiled before it existed, disables reading ahead
    this.readAheadLimit = args.readAheadLimit ?? 0;
  }

  /**
   * Finds join indexes of lowest cardinality result sets, with priority on result sets that have common variables
   * @param entries A sorted array of entries, sorted on cardinality
   */
  public getJoinIndexes(entries: IJoinEntryWithMetadata[]): [number, number] {
    // Iterate over all combinations of join indexes,
    // return the first combination that does not lead to a cartesian product
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        if (this.hasCommonVariables(entries[i], entries[j])) {
          return [ i, j ];
        }
      }
    }
    // If all result sets are disjoint we just want the sets with lowest cardinality
    return [ 0, 1 ];
  }

  public hasCommonVariables(entry1: IJoinEntryWithMetadata, entry2: IJoinEntryWithMetadata): boolean {
    const variableNames1 = entry1.metadata.variables.map(x => x.variable.value);
    const variableNames2 = new Set(entry2.metadata.variables.map(x => x.variable.value));
    return variableNames1.some(v => variableNames2.has(v));
  }

  /**
   * Order the given join entries using the join-entries-sort bus.
   * @param {IJoinEntryWithMetadata[]} entries An array of join entries.
   * @param context The action context.
   * @return {IJoinEntryWithMetadata[]} The sorted join entries.
   */
  public async sortJoinEntries(
    entries: IJoinEntryWithMetadata[],
    context: IActionContext,
  ): Promise<IJoinEntryWithMetadata[]> {
    return (await this.mediatorJoinEntriesSort.mediate({ entries, context })).entries;
  }

  protected async getOutput(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinMultiSmallestTestSideData,
  ): Promise<IActorRdfJoinOutputInner> {
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);

    // Determine the two smallest streams by sorting (e.g. via cardinality)
    const entries: IJoinEntry[] = sideData.sortedEntries;
    const entriesMetaData = await ActorRdfJoin.getEntriesWithMetadatas(entries);
    const bestJoinIndexes: number[] = this.getJoinIndexes(entriesMetaData);

    const smallestEntry1 = entries[bestJoinIndexes[0]];
    const smallestEntry2 = entries[bestJoinIndexes[1]];
    entries.splice(bestJoinIndexes[1], 1);
    entries.splice(bestJoinIndexes[0], 1);

    // Join the two selected streams, and then join the result with the remaining streams
    const firstEntry: IJoinEntry = {
      output: getSafeBindings(await this.mediatorJoin
        .mediate({ type: action.type, entries: [ smallestEntry1, smallestEntry2 ], context: action.context })),
      operation: algebraFactory
        .createJoin([ smallestEntry1.operation, smallestEntry2.operation ], false),
    };
    if (await this.readAheadEstimate(firstEntry.output, action.context)) {
      firstEntry.operationModified = true;
    }
    entries.push(firstEntry);
    return {
      result: await this.mediatorJoin.mediate({
        type: action.type,
        entries,
        context: action.context,
      }),
    };
  }

  /**
   * If the cardinality of the given output is an estimate, read its first bindings ahead,
   * so that the remaining entries are joined with its actual cardinality if it has fewer bindings than that,
   * and otherwise with at least the number of bindings that were read.
   * This is not done under a LIMIT, as reading ahead would delay its first results and read bindings it may not need.
   * The output is changed in place, so that it remains linked to its node in the physical query plan.
   * @param output The output of a join.
   * @param context The action context.
   * @return If all bindings of the output were read.
   */
  public async readAheadEstimate(output: IQueryOperationResultBindings, context: IActionContext): Promise<boolean> {
    if (this.readAheadLimit <= 0 || context.has(KeysQueryOperation.limitIndicator)) {
      return false;
    }
    const metadataOriginal = output.metadata;
    const { cardinality } = await metadataOriginal();
    if (cardinality.type === 'exact') {
      return false;
    }
    const { items, ended, iterator } = await readAhead(output.bindingsStream, this.readAheadLimit);
    output.bindingsStream = iterator;
    output.metadata = async() => {
      const metadata = await metadataOriginal();
      if (ended) {
        return { ...metadata, cardinality: { type: 'exact', value: items.length }};
      }
      return metadata.cardinality.value < items.length ?
          { ...metadata, cardinality: { type: 'estimate', value: items.length }} :
        metadata;
    };
    return ended;
  }

  protected async getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinMultiSmallestTestSideData>> {
    let { metadatas } = sideData;
    metadatas = [ ...metadatas ];
    // Determine the two smallest streams by sorting (e.g. via cardinality)
    const sortedEntries = await this.sortJoinEntries(action.entries
      .map((entry, i) => ({ ...entry, metadata: metadatas[i] })), action.context);
    metadatas = sortedEntries.map(entry => entry.metadata);
    const requestInitialTimes = ActorRdfJoin.getRequestInitialTimes(metadatas);
    const requestItemTimes = ActorRdfJoin.getRequestItemTimes(metadatas);

    // This actor joins the entries one at a time, in the order they were just sorted into: it joins the first two,
    // then joins that result with the third, and so on. Each of those joins reads both of its inputs, so the work
    // is the size of the result so far plus the size of the entry being added to it, summed over the steps.
    // Entries are joined on a variable they share, so a join produces at most as many rows as its smaller input.
    let rows = metadatas[0].cardinality.value;
    let iterations = rows;
    for (const metadata of metadatas.slice(1)) {
      iterations += rows + metadata.cardinality.value;
      rows = Math.min(rows, metadata.cardinality.value);
    }

    return passTestWithSideData({
      iterations,
      persistedItems: 0,
      blockingItems: 0,
      requestTime: metadatas.reduce((sum, metadata, i) => sum + requestInitialTimes[i] +
          metadata.cardinality.value * requestItemTimes[i], 0),
    }, { ...sideData, sortedEntries });
  }
}

export interface IActorRdfJoinMultiSmallestArgs extends IActorRdfJoinArgs<IActorRdfJoinMultiSmallestTestSideData> {
  /**
   * The join entries sort mediator
   */
  mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  /**
   * A mediator for joining Bindings streams
   */
  mediatorJoin: MediatorRdfJoin;
  /**
   * The maximum number of bindings to read from the join of the two smallest streams
   * before the remaining streams are joined, if its cardinality is an estimate.
   * 0 disables reading ahead.
   * @range {integer}
   * @default {1000}
   */
  readAheadLimit?: number;
}

export interface IActorRdfJoinMultiSmallestTestSideData extends IActorRdfJoinTestSideData {
  sortedEntries: IJoinEntryWithMetadata[];
}
