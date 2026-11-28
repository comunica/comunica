import type {
  IActionRdfJoin,
  IActorRdfJoinOutputInner,
  IActorRdfJoinArgs,
  IActorRdfJoinTestSideData,
  MediatorRdfJoin,
} from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import { KeysInitQuery } from '@comunica/context-entries';
import type { TestResult } from '@comunica/core';
import { passTestWithSideData, failTest } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type {
  BindingsStream,
  ComunicaDataFactory,
  IJoinEntry,
  IPhysicalQueryPlanLogger,
  MetadataBindings,
} from '@comunica/types';
import { readFirstItemAndRestream } from '@comunica/utils-iterator';
import { isCardinalityExactlyEmpty, MetadataValidationState } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';

/**
 * A comunica Multi Empty RDF Join Actor.
 * It produces no results if an entry has a cardinality of zero.
 * Entries estimated to be empty are read first, as estimators may underestimate.
 */
export class ActorRdfJoinMultiEmpty extends ActorRdfJoin {
  public readonly mediatorJoin: MediatorRdfJoin;

  public constructor(args: IActorRdfJoinMultiEmptyArgs) {
    super(args, {
      logicalType: 'inner',
      physicalName: 'multi-empty',
      canHandleUndefs: true,
      canHandleOperationRequired: true,
    });
    this.mediatorJoin = args.mediatorJoin;
  }

  /**
   * Find an entry with a cardinality of zero, preferring exact over estimated cardinalities.
   * Entries whose operation must be pushed into the join are skipped, as their output can not be read.
   * @param entries The join entries.
   * @param metadatas The metadata of the join entries.
   * @return The index of the found entry, or undefined if there is none.
   */
  public static findEmptyEntryIndex(entries: IJoinEntry[], metadatas: MetadataBindings[]): number | undefined {
    const readableIndexes = entries
      .map((entry, index) => index)
      .filter(index => !ActorRdfJoin.isOperationRequired(entries[index], metadatas[index]));
    return readableIndexes.find(index => isCardinalityExactlyEmpty(metadatas[index].cardinality)) ??
      readableIndexes.find(index => metadatas[index].cardinality.value === 0);
  }

  /**
   * Replace the output of an entry estimated to be empty by one that turned out to produce results.
   * @param entry A join entry with an estimated cardinality of zero.
   * @param bindingsStream A stream producing all bindings of the entry.
   * @return The join entry with the given stream, and an unknown cardinality if it was estimated to be zero.
   */
  public static replaceUnderestimatedEntryStream(entry: IJoinEntry, bindingsStream: BindingsStream): IJoinEntry {
    const { output } = entry;
    return {
      ...entry,
      output: {
        ...output,
        bindingsStream,
        async metadata() {
          // The replaced stream can not seek, and its cardinality may be off by any amount
          const { canSeek: _canSeek, ...metadata } = await output.metadata();
          return metadata.cardinality.value === 0 ?
              { ...metadata, cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY }} :
            metadata;
        },
      },
    };
  }

  /**
   * Destroy the streams of join entries that will not be read anymore.
   * @param entries Join entries.
   */
  public static destroyEntries(entries: IJoinEntry[]): void {
    for (const entry of entries) {
      entry.output.bindingsStream.destroy();
    }
  }

  protected override async getOutput(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<IActorRdfJoinOutputInner> {
    const emptyEntryIndex = ActorRdfJoinMultiEmpty.findEmptyEntryIndex(action.entries, sideData.metadatas)!;
    const emptyEntry = action.entries[emptyEntryIndex];
    if (!isCardinalityExactlyEmpty(sideData.metadatas[emptyEntryIndex].cardinality)) {
      let restream: BindingsStream | null;
      try {
        restream = await readFirstItemAndRestream(emptyEntry.output.bindingsStream);
      } catch (error: unknown) {
        ActorRdfJoinMultiEmpty.destroyEntries(action.entries);
        throw error;
      }
      if (restream) {
        const entries = [ ...action.entries ];
        entries[emptyEntryIndex] = ActorRdfJoinMultiEmpty.replaceUnderestimatedEntryStream(emptyEntry, restream);
        // Let the join that receives the replaced output adopt the plan node of the original output
        action.context.get<IPhysicalQueryPlanLogger>(KeysInitQuery.physicalQueryPlanLogger)
          ?.getNodeForOutput(emptyEntry.output)?.setOutput(entries[emptyEntryIndex].output);
        return { result: await this.mediatorJoin.mediate({ ...action, entries }) };
      }
    }

    ActorRdfJoinMultiEmpty.destroyEntries(action.entries);
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    return {
      result: {
        bindingsStream: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
        metadata: async() => ({
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 0 },
          variables: ActorRdfJoin.joinVariables(dataFactory, sideData.metadatas),
        }),
        type: 'bindings',
      },
    };
  }

  protected async getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinTestSideData>> {
    if (ActorRdfJoinMultiEmpty.findEmptyEntryIndex(action.entries, sideData.metadatas) === undefined) {
      return failTest(`Actor ${this.name} can only join entries where at least one has a cardinality of zero`);
    }
    return passTestWithSideData({
      iterations: 0,
      persistedItems: 0,
      blockingItems: 0,
      requestTime: 0,
    }, sideData);
  }
}

export interface IActorRdfJoinMultiEmptyArgs extends IActorRdfJoinArgs {
  /**
   * The join mediator, used when an entry estimated to be empty turns out to produce results.
   * @default {<urn:comunica:default:rdf-join/mediators#main>}
   */
  mediatorJoin: MediatorRdfJoin;
}
