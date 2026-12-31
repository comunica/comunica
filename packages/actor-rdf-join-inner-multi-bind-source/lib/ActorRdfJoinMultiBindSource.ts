import type {
  IActionRdfJoin,
  IActorRdfJoinArgs,
  IActorRdfJoinOutputInner,
  IActorRdfJoinTestSideData,
  MediatorRdfJoin,
} from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import type { MediatorRdfJoinEntriesSort } from '@comunica/bus-rdf-join-entries-sort';
import { KeysInitQuery } from '@comunica/context-entries';
import type { TestResult } from '@comunica/core';
import { passTestWithSideData, failTest, passTest } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type {
  IJoinEntryWithMetadata,
  IQueryOperationResultBindings,
  IQuerySourceWrapper,
  IActionContext,
  ComunicaDataFactory,
  MetadataBindings,
} from '@comunica/types';
import { Algebra, AlgebraFactory, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';
import { KeyedChunkedIterator } from '@comunica/utils-iterator';
import {
  doesShapeAcceptOperationInContext,
  getOperationSource,
  getSourceSelectorShape,
} from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, MultiTransformIterator, TransformIterator, UnionIterator } from 'asynciterator';
import { termsToUniqueKey } from 'rdf-string';

/**
 * A comunica Inner Multi Bind Source RDF Join Actor.
 */
export class ActorRdfJoinMultiBindSource extends ActorRdfJoin<IActorRdfJoinMultiBindSourceTestSideData> {
  public static readonly BLANK_NODE_IRI_PREFIX = 'urn:comunica:bind-source:blank-node:';

  public readonly selectivityModifier: number;
  public readonly blockSize: number;
  public readonly maxBlockSize: number;
  public readonly maxBlockBindings: number;
  public readonly maxActiveBlocks: number;
  public readonly minMaxCardinalityRatio: number;
  public readonly mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  public readonly mediatorJoin?: MediatorRdfJoin;

  public constructor(args: IActorRdfJoinInnerMultiBindSourceArgs) {
    super(args, {
      logicalType: 'inner',
      physicalName: 'bind-source',
      pushesBindingsToSource: true,
      canHandleUndefs: true,
    });
    this.selectivityModifier = args.selectivityModifier;
    this.blockSize = args.blockSize;
    this.maxBlockSize = args.maxBlockSize ?? 256;
    this.maxBlockBindings = args.maxBlockBindings ?? 1024;
    this.maxActiveBlocks = args.maxActiveBlocks ?? 8;
    this.minMaxCardinalityRatio = args.minMaxCardinalityRatio ?? 4;
    this.mediatorJoinEntriesSort = args.mediatorJoinEntriesSort;
    this.mediatorJoin = args.mediatorJoin;
  }

  /**
   * Determine the sources to which the operation will be sent.
   * @param operation An operation.
   */
  public static getBindTargets(operation: Algebra.Operation): IBindTarget[] | undefined {
    const sourceWrapper = getOperationSource(operation);
    if (sourceWrapper) {
      return [{ sourceWrapper, operation }];
    }
    if (operation.type === Algebra.Types.UNION) {
      const targets = (<Algebra.Union> operation).input
        .map(input => ({ sourceWrapper: getOperationSource(input), operation: input }));
      if (targets.every(target => target.sourceWrapper)) {
        return <IBindTarget[]> targets;
      }
    }
  }

  /**
   * Send a chunk of bindings to each target, and union the results.
   */
  public queryTargets(
    targets: IBindTarget[],
    chunk: AsyncIterator<RDF.Bindings>,
    metadata: IJoinEntryWithMetadata['metadata'],
    context: IActionContext,
    dataFactory: ComunicaDataFactory,
  ): AsyncIterator<RDF.Bindings> {
    const query = (target: IBindTarget, bindings: AsyncIterator<RDF.Bindings>): AsyncIterator<RDF.Bindings> =>
      target.oneByOne ?
        ActorRdfJoinMultiBindSource.queryTargetOneByOne(target, bindings, context, dataFactory) :
        ActorRdfJoinMultiBindSource.queryTarget(target, bindings, metadata, context, dataFactory);
    if (targets.length === 1) {
      return query(targets[0], chunk);
    }
    // Each target reads all bindings of the chunk
    return new UnionIterator(targets.map(target => query(target, chunk.clone())), { autoStart: false });
  }

  /**
   * Send bindings to a target.
   *
   * If all bindings bind the relevant variables of the target operation,
   * this makes sure that only variables that are part of the bound operation
   * end up in the VALUES clauses.
   * Otherwise, the bindings are sent as a whole.
   *
   * Since blank nodes are scoped to sources,
   * we don't send blank nodes bound to variables of the target operation.
   * For blank nodes that are not bound to variables of the target operation,
   * we will need to send them because we need to keep track of how they
   * connect to the results on our end, even though the source won't need it,
   * so we send dummy IRIs instead.
   */
  public static queryTarget(
    target: IBindTarget,
    bindings: AsyncIterator<RDF.Bindings>,
    metadata: IJoinEntryWithMetadata['metadata'],
    context: IActionContext,
    dataFactory: ComunicaDataFactory,
  ): AsyncIterator<RDF.Bindings> {
    return new TransformIterator<RDF.Bindings>(async() => {
      const variables = new Set(algebraUtils.inScopeVariables(target.operation).map(variable => variable.value));
      const bindingsWithoutBlankNodes = (await bindings.toArray()).filter(binding => ![ ...binding ]
        .some(([ variable, term ]) => term.termType === 'BlankNode' && variables.has(variable.value)));
      if (bindingsWithoutBlankNodes.length === 0) {
        return new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      }
      const targetContext = target.sourceWrapper.context ? context.merge(target.sourceWrapper.context) : context;

      // If all bindings bind the variables of the operation, send their distinct values, and join results locally
      const keyVariables = metadata.variables
        .map(({ variable }) => variable)
        .filter(variable => variables.has(variable.value));
      const keys = bindingsWithoutBlankNodes.map(binding => ActorRdfJoinMultiBindSource.getKey(binding, keyVariables));
      if (keys.every(key => key !== undefined)) {
        const bindingsByKey = new Map<string, RDF.Bindings[]>();
        const keyBindings: RDF.Bindings[] = [];
        for (const [ index, binding ] of bindingsWithoutBlankNodes.entries()) {
          const bindingsOfKey = bindingsByKey.get(keys[index]);
          if (bindingsOfKey) {
            bindingsOfKey.push(binding);
          } else {
            bindingsByKey.set(keys[index], [ binding ]);
            keyBindings.push(binding
              .filter((_, variable) => keyVariables.some(keyVariable => keyVariable.equals(variable))));
          }
        }
        return target.sourceWrapper.source.queryBindings(target.operation, targetContext, {
          joinBindings: {
            bindings: new ArrayIterator(keyBindings, { autoStart: false }),
            metadata: {
              ...metadata,
              variables: metadata.variables
                .filter(({ variable }) => keyVariables.some(keyVariable => keyVariable.equals(variable))),
            },
          },
        }).transform<RDF.Bindings>({
          autoStart: false,
          transform(result, done, push) {
            for (const binding of bindingsByKey.get(ActorRdfJoinMultiBindSource.getKey(result, keyVariables)!) ?? []) {
              push(binding.merge(result)!);
            }
            done();
          },
        });
      }

      // Otherwise, send the bindings as a whole, with blank nodes replaced by dummy IRIs
      const blankNodes = new Map<string, RDF.Term>();
      const joinBindings = bindingsWithoutBlankNodes.map(binding => binding.map((term) => {
        if (term.termType !== 'BlankNode') {
          return term;
        }
        const iri = `${ActorRdfJoinMultiBindSource.BLANK_NODE_IRI_PREFIX}${blankNodes.size}`;
        blankNodes.set(iri, term);
        return dataFactory.namedNode(iri);
      }));
      const results = target.sourceWrapper.source.queryBindings(target.operation, targetContext, {
        joinBindings: { bindings: new ArrayIterator(joinBindings, { autoStart: false }), metadata },
      });
      if (blankNodes.size === 0) {
        return results;
      }
      return results.map(result => result
        .map(term => (term.termType === 'NamedNode' ? blankNodes.get(term.value) : undefined) ?? term));
    }, { autoStart: false });
  }

  /**
   * Bind each binding into the pattern of a target whose source can not handle bindings, and query it.
   * Blank nodes are bound as well, as they may come from this source.
   * @param target A target with a pattern.
   * @param bindings The bindings.
   * @param context The action context.
   * @param dataFactory The data factory.
   */
  public static queryTargetOneByOne(
    target: IBindTarget,
    bindings: AsyncIterator<RDF.Bindings>,
    context: IActionContext,
    dataFactory: ComunicaDataFactory,
  ): AsyncIterator<RDF.Bindings> {
    const algebraFactory = new AlgebraFactory(dataFactory);
    const targetContext = target.sourceWrapper.context ? context.merge(target.sourceWrapper.context) : context;
    const pattern = <Algebra.Pattern> target.operation;
    return new MultiTransformIterator<RDF.Bindings, RDF.Bindings>(bindings, {
      autoStart: false,
      multiTransform(binding) {
        const bind = (term: RDF.Term): RDF.Term => {
          if (term.termType === 'Variable') {
            return binding.get(term) ?? term;
          }
          if (term.termType === 'Quad') {
            return dataFactory.quad(
              <RDF.Quad_Subject> bind(term.subject),
              <RDF.Quad_Predicate> bind(term.predicate),
              <RDF.Quad_Object> bind(term.object),
              <RDF.Quad_Graph> bind(term.graph),
            );
          }
          return term;
        };
        const boundPattern = algebraFactory
          .createPattern(bind(pattern.subject), bind(pattern.predicate), bind(pattern.object), bind(pattern.graph));
        return target.sourceWrapper.source.queryBindings(boundPattern, targetContext)
          .map(result => binding.merge(result) ?? null);
      },
    });
  }

  /**
   * Create a key from the values of the given variables.
   * @param binding A binding.
   * @param keyVariables The variables of the key.
   * @return The key, or undefined if the binding does not bind all variables.
   */
  public static getKey(binding: RDF.Bindings, keyVariables: RDF.Variable[]): string | undefined {
    const terms = keyVariables.map(variable => binding.get(variable));
    if (terms.every(Boolean)) {
      return termsToUniqueKey(terms);
    }
  }

  /**
   * Split bindings into blocks to send to the sources of the given operations.
   * As the sources receive the distinct values of the variables of these operations,
   * a block holds the bindings of a limited number of distinct values of these variables.
   * Bindings that do not bind all these variables count as distinct, as they are sent as a whole.
   * @param bindings The bindings.
   * @param metadata The metadata of the bindings.
   * @param operations The operations to which the bindings will be sent.
   * @param blockSize The maximum number of distinct values in the first block.
   * @param maxBlockBindings The maximum number of bindings per block.
   * @param maxBlockSize The maximum number of distinct values per block, up to which blockSize doubles with each block.
   * @return The blocks of bindings.
   */
  public static createBlocks(
    bindings: AsyncIterator<RDF.Bindings>,
    metadata: MetadataBindings,
    operations: Algebra.Operation[],
    blockSize: number,
    maxBlockBindings: number,
    maxBlockSize?: number,
  ): AsyncIterator<AsyncIterator<RDF.Bindings>> {
    const variables = new Set(operations
      .flatMap(operation => algebraUtils.inScopeVariables(operation).map(variable => variable.value)));
    const keyVariables = metadata.variables
      .map(({ variable }) => variable)
      .filter(variable => variables.has(variable.value));
    return new KeyedChunkedIterator(
      bindings,
      blockSize,
      maxBlockBindings,
      binding => ActorRdfJoinMultiBindSource.getKey(binding, keyVariables),
      // Blocks are created as they are needed, so the bindings are not read far ahead
      { autoStart: false, maxBufferSize: 1 },
      maxBlockSize,
    );
  }

  public async getOutput(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinMultiBindSourceTestSideData,
  ): Promise<IActorRdfJoinOutputInner> {
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);

    // Order the entries so we can pick the first one (usually the one with the lowest cardinality)
    const entries = sideData.entriesSorted;
    this.logDebug(
      action.context,
      'First entry for Bind Join Source: ',
      () => ({
        entry: entries[0].operation,
        cardinality: entries[0].metadata.cardinality,
        order: entries[0].metadata.order,
        availableOrders: entries[0].metadata.availableOrders,
      }),
    );

    // Take the stream with the lowest cardinality
    const smallestStream: IQueryOperationResultBindings = entries[0].output;
    const smallestMetadata = entries[0].metadata;
    const remainingEntries = [ ...entries ];
    remainingEntries.splice(0, 1);
    const { targets, bindIndex } = sideData;
    const boundEntries = bindIndex < 0 ? remainingEntries : [ remainingEntries[bindIndex] ];
    const otherEntries = bindIndex < 0 ? [] : remainingEntries.filter((_, i) => i !== bindIndex);

    // Close the streams of the entries that bindings are passed to
    for (const entry of boundEntries) {
      entry.output.bindingsStream.close();
    }

    // Slice the smallest stream into blocks, so we avoid blocking too long, unless all bindings fit into one block.
    const { type: cardinalityType, value: cardinality } = smallestMetadata.cardinality;
    const chunkedStreams = ActorRdfJoinMultiBindSource.createBlocks(
      smallestStream.bindingsStream,
      smallestMetadata,
      targets.map(target => target.operation),
      cardinalityType === 'exact' && cardinality <= this.maxBlockSize ? this.maxBlockSize : this.blockSize,
      this.maxBlockBindings,
      this.maxBlockSize,
    );

    // For each chunk, pass the query and the bindings to the sources for execution.
    // Bounding the blocks that are read in parallel avoids sending all blocks before any results are needed.
    const bindingsStream = new UnionIterator(
      chunkedStreams.map(chunk => this.queryTargets(targets, chunk, smallestMetadata, action.context, dataFactory)),
      { autoStart: false, maxActiveSources: this.maxActiveBlocks },
    );

    // Join the result with the entries that were not bound
    if (otherEntries.length > 0) {
      const boundJoinEntries = [ entries[0], ...boundEntries ];
      const result = await this.mediatorJoin!.mediate({
        type: action.type,
        entries: [
          {
            output: {
              type: 'bindings',
              bindingsStream,
              metadata: () => this.constructResultMetadata(
                boundJoinEntries,
                boundJoinEntries.map(entry => entry.metadata),
                action.context,
              ),
            },
            operation: algebraFactory.createJoin(boundJoinEntries.map(entry => entry.operation), false),
            operationModified: true,
          },
          ...otherEntries.map(entry => ({
            output: entry.output,
            operation: entry.operation,
            operationModified: entry.operationModified,
          })),
        ],
        context: action.context,
      });
      return {
        result,
        physicalPlanMetadata: {
          bindIndex: sideData.entriesUnsorted.indexOf(entries[0]),
        },
      };
    }

    return {
      result: {
        type: 'bindings',
        bindingsStream,
        metadata: () => this.constructResultMetadata(entries, entries.map(entry => entry.metadata), action.context),
      },
      physicalPlanMetadata: {
        bindIndex: sideData.entriesUnsorted.indexOf(entries[0]),
      },
    };
  }

  protected async sortJoinEntries(
    entries: IJoinEntryWithMetadata[],
    context: IActionContext,
  ): Promise<TestResult<IJoinEntryWithMetadata[]>> {
    const entriesTest = await ActorRdfJoin.sortJoinEntries(this.mediatorJoinEntriesSort, entries, context);
    if (entriesTest.isFailed()) {
      return entriesTest;
    }
    entries = entriesTest.get();

    // Prioritize entries with modified operations, so these are not re-executed
    entries = entries.sort((entryLeft, entryRight) => {
      if (entryLeft.operationModified && !entryRight.operationModified) {
        return -1;
      }
      return 0;
    });

    return passTest(entries);
  }

  public async getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinMultiBindSourceTestSideData>> {
    let { metadatas } = sideData;

    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);

    // Order the entries so we can pick the first one (usually the one with the lowest cardinality)
    const entriesUnsorted = action.entries.map((entry, i) => ({ ...entry, metadata: metadatas[i] }));
    const entriesTest = await this.sortJoinEntries(entriesUnsorted, action.context);
    if (entriesTest.isFailed()) {
      return entriesTest;
    }
    const entriesSorted = entriesTest.get();
    metadatas = entriesSorted.map(entry => entry.metadata);

    const requestInitialTimes = ActorRdfJoin.getRequestInitialTimes(metadatas);
    const requestItemTimes = ActorRdfJoin.getRequestItemTimes(metadatas);

    // Determine first stream and remaining ones
    const remainingEntries = [ ...entriesSorted ];
    const remainingRequestInitialTimes = [ ...requestInitialTimes ];
    const remainingRequestItemTimes = [ ...requestItemTimes ];
    remainingEntries.splice(0, 1);
    remainingRequestInitialTimes.splice(0, 1);
    remainingRequestItemTimes.splice(0, 1);

    // Bind on all remaining operations if they have the same source.
    const sources = remainingEntries.map(entry => getOperationSource(entry.operation));
    let targets: IBindTarget[];
    let bindIndex = -1;
    if (sources.every(source => source && source === sources[0])) {
      targets = [{
        sourceWrapper: sources[0]!,
        operation: this.createOperationFromEntries(algebraFactory, remainingEntries),
      }];
    } else if (this.mediatorJoin) {
      // Otherwise, bind on the first remaining operation that shares a variable with the first one,
      // and that has many more results than the number of bindings to send to all of its sources,
      // and join the result with the other operations.
      const firstVariables = new Set(metadatas[0].variables.map(variable => variable.variable.value));
      const bindCandidates = remainingEntries.map(entry => entry.metadata.variables
        .some(variable => firstVariables.has(variable.variable.value)) ?
        ActorRdfJoinMultiBindSource.getBindTargets(entry.operation) :
        undefined);
      if (!bindCandidates.some(Boolean)) {
        return failTest(`Actor ${this.name} found no remaining operation with sources that shares variables to bind on`);
      }
      // If the number of bindings is unknown, rely on the order of the entries.
      const bindingsCount = metadatas[0].cardinality.value;
      bindIndex = bindCandidates.findIndex((candidate, i) => candidate && (!Number.isFinite(bindingsCount) ||
        bindingsCount * candidate.length * this.minMaxCardinalityRatio <=
        remainingEntries[i].metadata.cardinality.value));
      if (bindIndex < 0) {
        return failTest(`Actor ${this.name} can only bind across sources if the smallest stream is much smaller than the stream to bind on`);
      }
      targets = bindCandidates[bindIndex]!;
    } else if (sources.some(source => !source)) {
      return failTest(`Actor ${this.name} can not bind on remaining operations without source annotation`);
    } else {
      return failTest(`Actor ${this.name} can not bind on remaining operations with non-equal source annotation`);
    }

    // Bindings are bound one by one into the patterns of sources that can not handle bindings, if another source can.
    const acceptsBindings = await Promise.all(targets.map(async target => doesShapeAcceptOperationInContext(
      await getSourceSelectorShape(target.sourceWrapper, action.context),
      target.operation,
      action.context,
      { joinBindings: true },
    )));
    if (!acceptsBindings.some(Boolean) || targets.some((target, i) => !acceptsBindings[i] &&
      !isKnownOperation(target.operation, Algebra.Types.PATTERN))) {
      return failTest(`Actor ${this.name} detected a source that can not handle passing down join bindings`);
    }
    targets = targets.map((target, i) => acceptsBindings[i] ? target : { ...target, oneByOne: true });
    const oneByOneShare = acceptsBindings.filter(accepts => !accepts).length / targets.length;

    // Determine selectivities of smallest entry with all other entries
    const selectivities = await Promise.all(remainingEntries
      .map(async entry => (await this.mediatorJoinSelectivity.mediate({
        entries: [ entriesSorted[0], entry ],
        context: action.context,
      })).selectivity * this.selectivityModifier));

    // Determine coefficients for remaining entries
    const cardinalityRemaining = remainingEntries
      .map((entry, i) => entry.metadata.cardinality.value * selectivities[i])
      .reduce((sum, element) => sum + element, 0);

    // Each binding is a lookup in each source that it is bound into one by one
    const oneByOneLookups = metadatas[0].cardinality.value * oneByOneShare * targets.length;
    return passTestWithSideData({
      iterations: 1 + oneByOneLookups,
      persistedItems: metadatas[0].cardinality.value,
      blockingItems: metadatas[0].cardinality.value,
      requestTime: requestInitialTimes[0] +
        ActorRdfJoin.getRequestItemsTime(metadatas[0].cardinality.value, requestItemTimes[0]) +
        requestInitialTimes[1] + ActorRdfJoin.getRequestItemsTime(cardinalityRemaining, requestItemTimes[1]) +
        ActorRdfJoin.getRequestItemsTime(metadatas[0].cardinality.value, requestInitialTimes[1] * oneByOneShare),
    }, { ...sideData, entriesUnsorted, entriesSorted, targets, bindIndex });
  }

  public createOperationFromEntries(
    algebraFactory: AlgebraFactory,
    remainingEntries: IJoinEntryWithMetadata[],
  ): Algebra.Operation {
    if (remainingEntries.length === 1) {
      return remainingEntries[0].operation;
    }
    return algebraFactory.createJoin(remainingEntries.map(entry => entry.operation), true);
  }
}

export interface IActorRdfJoinInnerMultiBindSourceArgs
  extends IActorRdfJoinArgs<IActorRdfJoinMultiBindSourceTestSideData> {
  /**
   * Multiplier for selectivity values
   * @range {double}
   * @default {0.0001}
   */
  selectivityModifier: number;
  /**
   * The maximum amount of bindings to send to the source in the first block.
   * @default {25}
   */
  blockSize: number;
  /**
   * The maximum amount of bindings to send to the source per block, up to which blockSize doubles with each block.
   * @range {integer}
   * @default {256}
   */
  maxBlockSize?: number;
  /**
   * The maximum amount of bindings to scan to ensure distinctness within a block.
   * @default {1024}
   */
  maxBlockBindings?: number;
  /**
   * The maximum number of blocks that are read in parallel.
   * @range {integer}
   * @default {8}
   */
  maxActiveBlocks?: number;
  /**
   * When binding across sources, only bind on an operation if it has at least this many times more results
   * than the bindings that would be sent to all its sources.
   * @range {double}
   * @default {4}
   */
  minMaxCardinalityRatio?: number;
  /**
   * The join entries sort mediator
   */
  mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  // TODO: next/major - make this mandatory
  /**
   * The join mediator, to join the remaining operations that were not bound,
   * when these do not all have the same source.
   * If not set, the remaining operations must all have the same source.
   * @default {<urn:comunica:default:rdf-join/mediators#main>}
   */
  mediatorJoin?: MediatorRdfJoin;
}

export interface IBindTarget {
  sourceWrapper: IQuerySourceWrapper;
  operation: Algebra.Operation;
  /**
   * If bindings are bound into the pattern one by one, as the source can not handle bindings.
   */
  oneByOne?: boolean;
}

export interface IActorRdfJoinMultiBindSourceTestSideData extends IActorRdfJoinTestSideData {
  entriesUnsorted: IJoinEntryWithMetadata[];
  entriesSorted: IJoinEntryWithMetadata[];
  targets: IBindTarget[];
  bindIndex: number;
}
