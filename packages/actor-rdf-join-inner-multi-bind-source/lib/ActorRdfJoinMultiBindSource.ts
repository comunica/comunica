import type {
  MediatorAnalyzeQueryOperation,
  OperationVariableNamesLookup,
} from '@comunica/bus-analyze-query-operation';
import { analyzeVariableNamesOf, createSyntacticVariableNamesLookup } from '@comunica/bus-analyze-query-operation';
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
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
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
  public readonly maxActiveBlocks: number;
  public readonly minMaxCardinalityRatio: number;
  public readonly mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  public readonly mediatorJoin?: MediatorRdfJoin;
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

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
    this.maxActiveBlocks = args.maxActiveBlocks ?? 64;
    this.minMaxCardinalityRatio = args.minMaxCardinalityRatio ?? 60;
    this.mediatorJoinEntriesSort = args.mediatorJoinEntriesSort;
    this.mediatorJoin = args.mediatorJoin;
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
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
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param targets The targets.
   * @param chunk The bindings.
   * @param metadata The metadata of the bindings.
   * @param context The action context.
   * @param dataFactory The data factory.
   * @param variableNamesOf Gives the variable names of each target operation, taken from their syntax if absent.
   * @return The results of all targets.
   */
  public queryTargets(
    targets: IBindTarget[],
    chunk: AsyncIterator<RDF.Bindings>,
    metadata: IJoinEntryWithMetadata['metadata'],
    context: IActionContext,
    dataFactory: ComunicaDataFactory,
    variableNamesOf?: OperationVariableNamesLookup,
  ): AsyncIterator<RDF.Bindings> {
    if (targets.length === 1) {
      return ActorRdfJoinMultiBindSource
        .queryTarget(targets[0], chunk, metadata, context, dataFactory, variableNamesOf);
    }
    // Each target reads all bindings of the chunk
    return new UnionIterator(
      targets.map(target => ActorRdfJoinMultiBindSource
        .queryTarget(target, chunk.clone(), metadata, context, dataFactory, variableNamesOf)),
      { autoStart: false },
    );
  }

  /**
   * Send bindings to a target.
   *
   * If all bindings bind the relevant variables of the target operation to terms other than blank nodes,
   * this makes sure that only variables that are part of the bound operation
   * end up in the VALUES clauses.
   * Otherwise, the bindings are sent as a whole.
   *
   * Since blank nodes are scoped to sources,
   * we don't send bindings with blank nodes for variables the target operation binds in every solution.
   * Other blank nodes are sent as dummy IRIs, as we need to keep track of how they connect to the results on our end:
   * they match solutions that leave their variables unbound.
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param target The target.
   * @param bindings The bindings.
   * @param metadata The metadata of the bindings.
   * @param context The action context.
   * @param dataFactory The data factory.
   * @param variableNamesOf Gives the variable names of the target operation, taken from its syntax if absent.
   * @return The results of the target, joined with the bindings.
   */
  public static queryTarget(
    target: IBindTarget,
    bindings: AsyncIterator<RDF.Bindings>,
    metadata: IJoinEntryWithMetadata['metadata'],
    context: IActionContext,
    dataFactory: ComunicaDataFactory,
    variableNamesOf?: OperationVariableNamesLookup,
  ): AsyncIterator<RDF.Bindings> {
    return new TransformIterator<RDF.Bindings>(async() => {
      const { possible: variables, certain: certainVariables } =
        (variableNamesOf ?? createSyntacticVariableNamesLookup())(target.operation);
      const sendableBindings = (await bindings.toArray()).filter(binding => ![ ...binding ]
        .some(([ variable, term ]) => term.termType === 'BlankNode' && certainVariables.has(variable.value)));
      if (sendableBindings.length === 0) {
        return new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      }
      const targetContext = target.sourceWrapper.context ? context.merge(target.sourceWrapper.context) : context;

      // If all bindings bind the variables of the operation, send their distinct values, and join results locally
      const keyVariables = metadata.variables
        .map(({ variable }) => variable)
        .filter(variable => variables.has(variable.value));
      // Blank nodes are sent as dummy IRIs, so their bindings are sent as a whole
      const keys = sendableBindings.map(binding => keyVariables
        .some(variable => binding.get(variable)?.termType === 'BlankNode') ?
        undefined :
        ActorRdfJoinMultiBindSource.getKey(binding, keyVariables));
      if (keys.every(Boolean)) {
        const bindingsByKey = new Map<string, RDF.Bindings[]>();
        const keyBindings: RDF.Bindings[] = [];
        for (const [ index, binding ] of sendableBindings.entries()) {
          const bindingsOfKey = bindingsByKey.get(keys[index]!);
          if (bindingsOfKey) {
            bindingsOfKey.push(binding);
          } else {
            bindingsByKey.set(keys[index]!, [ binding ]);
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
      const joinBindings = sendableBindings.map(binding => binding.map((term) => {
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
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param bindings The bindings.
   * @param metadata The metadata of the bindings.
   * @param operations The operations to which the bindings will be sent.
   * @param blockSize The maximum number of distinct values per block.
   * @param maxBlockBindings The maximum number of bindings per block.
   * @param variableNamesOf Gives the variable names of each of the operations.
   * @return The blocks of bindings.
   */
  public static createBlocks(
    bindings: AsyncIterator<RDF.Bindings>,
    metadata: MetadataBindings,
    operations: Algebra.Operation[],
    blockSize: number,
    maxBlockBindings: number,
    variableNamesOf: OperationVariableNamesLookup = createSyntacticVariableNamesLookup(),
  ): AsyncIterator<AsyncIterator<RDF.Bindings>> {
    const variables = new Set(operations.flatMap(operation => [ ...variableNamesOf(operation).possible ]));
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
    const targetOperations = targets.map(({ operation }) => operation);
    const variableNamesOf = await analyzeVariableNamesOf(
      this.mediatorAnalyzeQueryOperation,
      targetOperations,
      action.context,
    );
    const chunkedStreams = ActorRdfJoinMultiBindSource.createBlocks(
      smallestStream.bindingsStream,
      smallestMetadata,
      targetOperations,
      this.blockSize,
      this.maxBlockBindings,
      variableNamesOf,
    );

    // For each chunk, pass the query and the bindings to the sources for execution.
    // Bounding the blocks that are read in parallel avoids sending all blocks before any results are needed.
    const bindingsStream = new UnionIterator(
      chunkedStreams.map(chunk => this
        .queryTargets(targets, chunk, smallestMetadata, action.context, dataFactory, variableNamesOf)),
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
   * The maximum number of blocks that are read in parallel.
   * @range {integer}
   * @default {64}
   */
  maxActiveBlocks?: number;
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
  /**
   * The mediator over the analyze query operation bus, to analyze the variables of operations with.
   * Without it, the variables are taken from the syntax of operations.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}

export interface IBindTarget {
  sourceWrapper: IQuerySourceWrapper;
  operation: Algebra.Operation;
}

export interface IActorRdfJoinMultiBindSourceTestSideData extends IActorRdfJoinTestSideData {
  entriesUnsorted: IJoinEntryWithMetadata[];
  entriesSorted: IJoinEntryWithMetadata[];
  targets: IBindTarget[];
  bindIndex: number;
}
