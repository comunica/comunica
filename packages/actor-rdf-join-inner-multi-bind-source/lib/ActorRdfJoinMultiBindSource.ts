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
import { Algebra, AlgebraFactory, algebraUtils } from '@comunica/utils-algebra';
import { KeyedChunkedIterator } from '@comunica/utils-iterator';
import {
  doesShapeAcceptOperationInContext,
  getOperationSource,
  getSourceSelectorShape,
} from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, TransformIterator, UnionIterator } from 'asynciterator';
import { termToString } from 'rdf-string';

/**
 * A comunica Inner Multi Bind Source RDF Join Actor.
 */
export class ActorRdfJoinMultiBindSource extends ActorRdfJoin<IActorRdfJoinMultiBindSourceTestSideData> {
  public static readonly BLANK_NODE_IRI_PREFIX = 'urn:comunica:bind-source:blank-node:';

  public readonly selectivityModifier: number;
  public readonly blockSize: number;
  public readonly maxBlockBindings: number;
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
    this.maxBlockBindings = args.maxBlockBindings ?? 1024;
    this.minMaxCardinalityRatio = args.minMaxCardinalityRatio ?? 60;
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
    return ActorRdfJoinMultiBindSource.queryPreparedTargets(
      ActorRdfJoinMultiBindSource.prepareTargets(targets, metadata, context),
      chunk,
      metadata,
      dataFactory,
    );
  }

  /**
   * Determine what the targets of a bind join need for each block, so this is only done once per join.
   * Targets with the same key variables share the same array of key variables.
   * @param targets The targets.
   * @param metadata The metadata of the bindings that are sent to the targets.
   * @param context The action context.
   */
  public static prepareTargets(
    targets: IBindTarget[],
    metadata: IJoinEntryWithMetadata['metadata'],
    context: IActionContext,
  ): IPreparedBindTarget[] {
    const keyVariablesByName = new Map<string, RDF.Variable[]>();
    return targets.map((target) => {
      const variables = new Set(algebraUtils.inScopeVariables(target.operation).map(variable => variable.value));
      const keyVariablesOwn = metadata.variables
        .map(({ variable }) => variable)
        .filter(variable => variables.has(variable.value));
      const keyName = keyVariablesOwn.map(variable => variable.value).join(' ');
      if (!keyVariablesByName.has(keyName)) {
        keyVariablesByName.set(keyName, keyVariablesOwn);
      }
      return {
        ...target,
        context: target.sourceWrapper.context ? context.merge(target.sourceWrapper.context) : context,
        variables,
        keyVariables: keyVariablesByName.get(keyName)!,
        keyMetadata: {
          ...metadata,
          variables: metadata.variables.filter(({ variable }) => variables.has(variable.value)),
        },
      };
    });
  }

  /**
   * Send a chunk of bindings to each prepared target, and union the results.
   * The chunk is read once for all targets.
   */
  public static queryPreparedTargets(
    targets: IPreparedBindTarget[],
    chunk: AsyncIterator<RDF.Bindings>,
    metadata: IJoinEntryWithMetadata['metadata'],
    dataFactory: ComunicaDataFactory,
  ): AsyncIterator<RDF.Bindings> {
    return new TransformIterator<RDF.Bindings>(async() => {
      const bindings = await chunk.toArray();
      const hasBlankNodes = bindings.some(binding => ActorRdfJoinMultiBindSource.hasBlankNodes(binding));
      const groupsByKeyVariables = new Map<RDF.Variable[], IBindingsGroups | undefined>();
      const results = targets.map(target => ActorRdfJoinMultiBindSource
        .queryPreparedTarget(target, bindings, hasBlankNodes, groupsByKeyVariables, metadata, dataFactory));
      return results.length === 1 ? results[0] : new UnionIterator(results, { autoStart: false });
    }, { autoStart: false });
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
    return ActorRdfJoinMultiBindSource.queryPreparedTargets(
      ActorRdfJoinMultiBindSource.prepareTargets([ target ], metadata, context),
      bindings,
      metadata,
      dataFactory,
    );
  }

  /**
   * Send the bindings of a chunk to a prepared target.
   * @param target The prepared target.
   * @param bindings The bindings of the chunk.
   * @param hasBlankNodes If any of the bindings contains a blank node.
   * @param groupsByKeyVariables Bindings grouped by key, per key variables, shared by the targets of the chunk.
   * @param metadata The metadata of the bindings.
   * @param dataFactory The data factory.
   */
  public static queryPreparedTarget(
    target: IPreparedBindTarget,
    bindings: RDF.Bindings[],
    hasBlankNodes: boolean,
    groupsByKeyVariables: Map<RDF.Variable[], IBindingsGroups | undefined>,
    metadata: IJoinEntryWithMetadata['metadata'],
    dataFactory: ComunicaDataFactory,
  ): AsyncIterator<RDF.Bindings> {
    const bindingsWithoutBlankNodes = hasBlankNodes ?
      bindings.filter(binding => ![ ...binding ]
        .some(([ variable, term ]) => term.termType === 'BlankNode' && target.variables.has(variable.value))) :
      bindings;
    if (bindingsWithoutBlankNodes.length === 0) {
      return new ArrayIterator<RDF.Bindings>([], { autoStart: false });
    }

    // If all bindings bind the variables of the operation, send their distinct values, and join results locally
    // Targets with the same key variables share the groups if no bindings were skipped for blank nodes
    const { keyVariables } = target;
    let groups: IBindingsGroups | undefined;
    if (hasBlankNodes) {
      groups = ActorRdfJoinMultiBindSource.groupBindings(bindingsWithoutBlankNodes, keyVariables);
    } else {
      if (!groupsByKeyVariables.has(keyVariables)) {
        groupsByKeyVariables.set(keyVariables, ActorRdfJoinMultiBindSource.groupBindings(bindings, keyVariables));
      }
      groups = groupsByKeyVariables.get(keyVariables);
    }
    if (groups) {
      const { bindingsByKey, keyBindings } = groups;
      return target.sourceWrapper.source.queryBindings(target.operation, target.context, {
        joinBindings: {
          bindings: new ArrayIterator(keyBindings, { autoStart: false }),
          metadata: target.keyMetadata,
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
    const results = target.sourceWrapper.source.queryBindings(target.operation, target.context, {
      joinBindings: { bindings: new ArrayIterator(joinBindings, { autoStart: false }), metadata },
    });
    if (blankNodes.size === 0) {
      return results;
    }
    return results.map(result => result
      .map(term => (term.termType === 'NamedNode' ? blankNodes.get(term.value) : undefined) ?? term));
  }

  /**
   * Check if a binding binds a blank node.
   * @param binding A binding.
   */
  public static hasBlankNodes(binding: RDF.Bindings): boolean {
    for (const term of binding.values()) {
      if (term.termType === 'BlankNode') {
        return true;
      }
    }
    return false;
  }

  /**
   * Group bindings by the values of the given variables.
   * @param bindings Bindings.
   * @param keyVariables The variables to group by.
   * @return The groups, or undefined if a binding does not bind all variables.
   */
  public static groupBindings(bindings: RDF.Bindings[], keyVariables: RDF.Variable[]): IBindingsGroups | undefined {
    const bindingsByKey = new Map<string, RDF.Bindings[]>();
    const keyBindings: RDF.Bindings[] = [];
    for (const binding of bindings) {
      const key = ActorRdfJoinMultiBindSource.getKey(binding, keyVariables);
      if (key === undefined) {
        return undefined;
      }
      const bindingsOfKey = bindingsByKey.get(key);
      if (bindingsOfKey) {
        bindingsOfKey.push(binding);
      } else {
        bindingsByKey.set(key, [ binding ]);
        keyBindings.push(binding
          .filter((_, variable) => keyVariables.some(keyVariable => keyVariable.equals(variable))));
      }
    }
    return { bindingsByKey, keyBindings };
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
      return JSON.stringify(terms.map(term => termToString(term)));
    }
  }

  /**
   * Split bindings into blocks to send to the sources of the given operations.
   * As the sources receive the distinct values of the variables of these operations,
   * a block holds the bindings of at most blockSize distinct values of these variables.
   * Bindings that do not bind all these variables count as distinct, as they are sent as a whole.
   * @param bindings The bindings.
   * @param metadata The metadata of the bindings.
   * @param operations The operations to which the bindings will be sent.
   * @param blockSize The maximum number of distinct values per block.
   * @param maxBlockBindings The maximum number of bindings per block.
   * @return The blocks of bindings.
   */
  public static createBlocks(
    bindings: AsyncIterator<RDF.Bindings>,
    metadata: MetadataBindings,
    operations: Algebra.Operation[],
    blockSize: number,
    maxBlockBindings: number,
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
      { autoStart: false },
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

    // Slice the smallest stream into blocks, so we avoid blocking too long.
    const chunkedStreams = ActorRdfJoinMultiBindSource.createBlocks(
      smallestStream.bindingsStream,
      smallestMetadata,
      targets.map(target => target.operation),
      this.blockSize,
      this.maxBlockBindings,
    );

    // For each chunk, pass the query and the bindings to the sources for execution
    const preparedTargets = ActorRdfJoinMultiBindSource.prepareTargets(targets, smallestMetadata, action.context);
    const bindingsStream = new UnionIterator(
      chunkedStreams.map(chunk => ActorRdfJoinMultiBindSource
        .queryPreparedTargets(preparedTargets, chunk, smallestMetadata, dataFactory)),
      { autoStart: false },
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
      // and join the result with the other operations.
      const firstVariables = new Set(metadatas[0].variables.map(variable => variable.variable.value));
      bindIndex = remainingEntries.findIndex(entry => entry.metadata.variables
        .some(variable => firstVariables.has(variable.variable.value)) &&
        ActorRdfJoinMultiBindSource.getBindTargets(entry.operation));
      if (bindIndex < 0) {
        return failTest(`Actor ${this.name} found no remaining operation with sources that shares variables to bind on`);
      }
      targets = ActorRdfJoinMultiBindSource.getBindTargets(remainingEntries[bindIndex].operation)!;

      // As in the bind join, only bind if the smallest stream is much smaller than the largest stream.
      if (metadatas[0].cardinality.value * this.minMaxCardinalityRatio >
        Math.max(...metadatas.map(metadata => metadata.cardinality.value))) {
        return failTest(`Actor ${this.name} can only bind across sources if the smallest stream is much smaller than largest stream`);
      }
    } else if (sources.some(source => !source)) {
      return failTest(`Actor ${this.name} can not bind on remaining operations without source annotation`);
    } else {
      return failTest(`Actor ${this.name} can not bind on remaining operations with non-equal source annotation`);
    }

    // Reject if a source can not handle bindings
    for (const target of targets) {
      const selectorShape = await getSourceSelectorShape(target.sourceWrapper, action.context);
      if (!doesShapeAcceptOperationInContext(selectorShape, target.operation, action.context, { joinBindings: true })) {
        return failTest(`Actor ${this.name} detected a source that can not handle passing down join bindings`);
      }
    }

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

    return passTestWithSideData({
      iterations: 1,
      persistedItems: metadatas[0].cardinality.value,
      blockingItems: metadatas[0].cardinality.value,
      requestTime: requestInitialTimes[0] +
        ActorRdfJoin.getRequestItemsTime(metadatas[0].cardinality.value, requestItemTimes[0]) +
        requestInitialTimes[1] + ActorRdfJoin.getRequestItemsTime(cardinalityRemaining, requestItemTimes[1]),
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
   * The maximum amount of bindings to send to the source per block.
   * @default {25}
   */
  blockSize: number;
  /**
   * The maximum amount of bindings to scan to ensure distinctness within a block.
   * @default {1024}
   */
  maxBlockBindings?: number;
  /**
   * The minimum ratio between the largest and smallest stream to bind on operations of different sources.
   * @range {double}
   * @default {60}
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
}

export interface IPreparedBindTarget extends IBindTarget {
  /**
   * The context of the target's source.
   */
  context: IActionContext;
  /**
   * The names of the variables in scope of the operation.
   */
  variables: Set<string>;
  /**
   * The variables of the bindings that are in scope of the operation.
   */
  keyVariables: RDF.Variable[];
  /**
   * The metadata of the bindings, with only the key variables.
   */
  keyMetadata: IJoinEntryWithMetadata['metadata'];
}

export interface IBindingsGroups {
  /**
   * The bindings per key.
   */
  bindingsByKey: Map<string, RDF.Bindings[]>;
  /**
   * The values of the key variables of each key.
   */
  keyBindings: RDF.Bindings[];
}

export interface IActorRdfJoinMultiBindSourceTestSideData extends IActorRdfJoinTestSideData {
  entriesUnsorted: IJoinEntryWithMetadata[];
  entriesSorted: IJoinEntryWithMetadata[];
  targets: IBindTarget[];
  bindIndex: number;
}
