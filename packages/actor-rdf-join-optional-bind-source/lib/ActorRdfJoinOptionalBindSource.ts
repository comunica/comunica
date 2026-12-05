import { ActorRdfJoinMultiBind } from '@comunica/actor-rdf-join-inner-multi-bind';
import type { IBindTarget } from '@comunica/actor-rdf-join-inner-multi-bind-source';
import { ActorRdfJoinMultiBindSource } from '@comunica/actor-rdf-join-inner-multi-bind-source';
import { ActorRdfJoinOptionalBind } from '@comunica/actor-rdf-join-optional-bind';
import type {
  IActionRdfJoin,
  IActorRdfJoinArgs,
  IActorRdfJoinOutputInner,
  IActorRdfJoinTestSideData,
} from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import { KeysInitQuery } from '@comunica/context-entries';
import type { TestResult } from '@comunica/core';
import { failTest, passTestWithSideData } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type { ComunicaDataFactory, IActionContext, MetadataBindings } from '@comunica/types';
import { getVariableNames, inScopeVariables } from '@comunica/utils-algebra';
import { KeyedChunkedIterator } from '@comunica/utils-iterator';
import {
  doesShapeAcceptOperationInContext,
  getOperationSource,
  getSourceSelectorShape,
} from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, MultiTransformIterator, TransformIterator } from 'asynciterator';

/**
 * A comunica Optional Bind Source RDF Join Actor.
 * It sends blocks of left bindings to the source of the right operation, and adds the left bindings without results.
 */
export class ActorRdfJoinOptionalBindSource extends ActorRdfJoin {
  public readonly selectivityModifier: number;
  public readonly blockSize: number;
  public readonly maxBlockBindings: number;

  public constructor(args: IActorRdfJoinOptionalBindSourceArgs) {
    super(args, {
      logicalType: 'optional',
      physicalName: 'bind-source',
      limitEntries: 2,
      canHandleUndefs: true,
      requiresVariableOverlap: true,
      canHandleExpression: true,
      pushesBindingsToSource: true,
    });
    this.selectivityModifier = args.selectivityModifier;
    this.blockSize = args.blockSize;
    this.maxBlockBindings = args.maxBlockBindings;
  }

  protected async getOutput(action: IActionRdfJoin): Promise<IActorRdfJoinOutputInner> {
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);

    // Destroy the right stream, since its results are obtained by binding
    action.entries[1].output.bindingsStream.destroy();

    const target: IBindTarget = {
      sourceWrapper: getOperationSource(action.entries[1].operation)!,
      operation: ActorRdfJoinOptionalBind.getBindOperation(action),
    };
    const metadata = await action.entries[0].output.metadata();
    // The source receives the distinct values of the left variables in scope of the operation
    const variables = new Set(inScopeVariables(target.operation).map(variable => variable.value));
    const keyVariables = metadata.variables
      .map(({ variable }) => variable)
      .filter(variable => variables.has(variable.value));
    let unkeyedCounter = 0;
    const getKey = (binding: RDF.Bindings): string => ActorRdfJoinMultiBindSource
      .getKey(binding, keyVariables) ?? `unkeyed:${unkeyedCounter++}`;

    // Slice the left stream into blocks of distinct values, and join each block with the right operation in the source
    const chunks: AsyncIterator<AsyncIterator<RDF.Bindings>> = new KeyedChunkedIterator(
      action.entries[0].output.bindingsStream,
      this.blockSize,
      this.maxBlockBindings,
      getKey,
      { autoStart: false },
    );
    // A block is joined as soon as it is read, so that the blocks in the buffer are joined in parallel
    const joinChunk = (chunk: AsyncIterator<RDF.Bindings>): AsyncIterator<RDF.Bindings> => {
      const results = chunk.toArray().then(bindings => ActorRdfJoinOptionalBindSource
        .joinBlock(target, bindings, metadata, action.context, dataFactory));
      results.catch(() => {
        // Errors are emitted by the iterator once it is read
      });
      return new TransformIterator(
        async() => new ArrayIterator(await results, { autoStart: false }),
        { autoStart: false },
      );
    };
    // Blocks are only read as results are needed, so the left stream is not read far ahead, e.g., for a LIMIT
    const bindingsStream = new MultiTransformIterator(chunks, { autoStart: false, multiTransform: joinChunk });

    return {
      result: {
        type: 'bindings',
        bindingsStream,
        metadata: async() => await this.constructResultMetadata(
          action.entries,
          await ActorRdfJoin.getMetadatas(action.entries),
          action.context,
          {},
          true,
        ),
      },
    };
  }

  /**
   * Left join a block of bindings with an operation in a source.
   * Blank nodes are handled as in {@link ActorRdfJoinMultiBindSource.queryTarget}.
   * @param target The operation and its source.
   * @param bindings The left bindings.
   * @param metadata The metadata of the left bindings.
   * @param context The action context.
   * @param dataFactory The data factory.
   * @return The joined bindings, and the left bindings without results.
   */
  public static async joinBlock(
    target: IBindTarget,
    bindings: RDF.Bindings[],
    metadata: MetadataBindings,
    context: IActionContext,
    dataFactory: ComunicaDataFactory,
  ): Promise<RDF.Bindings[]> {
    const results = await ActorRdfJoinMultiBindSource
      .queryTarget(target, new ArrayIterator(bindings, { autoStart: false }), metadata, context, dataFactory)
      .toArray();

    // Results contain the values of the left bindings, so the left bindings without results are those that no
    // result agrees with.
    const unmatched = bindings.filter(binding => !results
      .some(result => [ ...binding ].every(([ variable, term ]) => result.get(variable)?.equals(term))));
    return [ ...results, ...unmatched ];
  }

  public async getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinTestSideData>> {
    const { metadatas } = sideData;

    // Fetching an empty right side once is cheaper than one request per block.
    // This is not captured by the costs below if request times are unknown, as all binding joins would cost 0.
    if (metadatas[1].cardinality.value === 0) {
      return failTest(`Actor ${this.name} can not bind on an empty right entry`);
    }

    // The right operation must have a source that accepts bindings for it
    const sourceWrapper = getOperationSource(action.entries[1].operation);
    if (!sourceWrapper) {
      return failTest(`Actor ${this.name} can only bind on a right operation with a source annotation`);
    }
    const operation = ActorRdfJoinOptionalBind.getBindOperation(action);
    const selectorShape = await getSourceSelectorShape(sourceWrapper, action.context);
    if (!doesShapeAcceptOperationInContext(selectorShape, operation, action.context, { joinBindings: true })) {
      return failTest(`Actor ${this.name} detected a source that can not handle passing down join bindings`);
    }
    if (!ActorRdfJoinMultiBind.canBindWithOperation(operation, inScopeVariables(action.entries[0].operation))) {
      return failTest(`Actor ${this.name} can not bind on Extend, Group, or conflicting LeftJoin/Minus operations`);
    }
    // The source evaluates the expression before joining with the left bindings, so it must not use their variables
    if (action.expression) {
      const expressionVariables = getVariableNames(action.expression);
      if (metadatas[0].variables.some(({ variable }) => expressionVariables.has(variable.value))) {
        return failTest(`Actor ${this.name} can not bind with an expression over variables of the left entry`);
      }
    }

    const requestInitialTimes = ActorRdfJoin.getRequestInitialTimes(metadatas);
    const requestItemTimes = ActorRdfJoin.getRequestItemTimes(metadatas);
    const selectivity = (await this.mediatorJoinSelectivity.mediate({
      entries: action.entries,
      context: action.context,
    })).selectivity * this.selectivityModifier;

    // As the optional bind join, but with one request per block of left bindings
    return passTestWithSideData({
      iterations: metadatas[0].cardinality.value * (1 + metadatas[1].cardinality.value * selectivity / this.blockSize),
      persistedItems: 0,
      blockingItems: 0,
      requestTime: requestInitialTimes[0] +
        metadatas[0].cardinality.value * (
          requestItemTimes[0] +
          (requestInitialTimes[1] + selectivity * metadatas[1].cardinality.value * requestItemTimes[1]) /
          this.blockSize
        ),
    }, sideData);
  }
}

export interface IActorRdfJoinOptionalBindSourceArgs extends IActorRdfJoinArgs {
  /**
   * Multiplier for selectivity values
   * @range {double}
   * @default {0.000001}
   */
  selectivityModifier: number;
  /**
   * The maximum amount of distinct values of the left bindings for the variables of the right operation
   * to send to the source per request.
   * @default {16}
   */
  blockSize: number;
  /**
   * The maximum amount of left bindings per request, which may share their values for these variables.
   * @default {1024}
   */
  maxBlockBindings: number;
}
