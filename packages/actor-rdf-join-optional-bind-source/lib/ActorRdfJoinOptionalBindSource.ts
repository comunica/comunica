import { ActorRdfJoinMultiBind } from '@comunica/actor-rdf-join-inner-multi-bind';
import { ActorRdfJoinOptionalBind } from '@comunica/actor-rdf-join-optional-bind';
import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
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
import type { Bindings, ComunicaDataFactory, IActionContext } from '@comunica/types';
import {
  Algebra,
  AlgebraFactory,
  algebraUtils,
  getBoundVariableNames,
  getVariableNames,
  isKnownOperation,
} from '@comunica/utils-algebra';
import { BindingsFactory, bindingsToCompactString } from '@comunica/utils-bindings-factory';
import { KeyedChunkedIterator } from '@comunica/utils-iterator';
import {
  doesShapeAcceptOperationInContext,
  getOperationSource,
  getSafeBindings,
  getSourceSelectorShape,
  materializeOperation,
} from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, MultiTransformIterator, TransformIterator } from 'asynciterator';

/**
 * A comunica Optional Bind Source RDF Join Actor.
 *
 * As the inner bind-source join, it slices the left stream into blocks of distinct values,
 * and passes each block to the sources of the right operation.
 * Instead of querying these sources directly, it joins each block with the right operation as VALUES,
 * which is planned like any other inner join, so that the inner bind-source join passes the block
 * to the source of the right operation, or to each of its sources.
 * It then adds the left bindings without results.
 */
export class ActorRdfJoinOptionalBindSource extends ActorRdfJoin {
  /**
   * The variable that numbers the rows of a block, which is removed from the results.
   */
  public static readonly ROW_VARIABLE = '__comunica_optional_bind_source_row';

  public readonly selectivityModifier: number;
  public readonly blockSize: number;
  public readonly maxBlockBindings: number;
  public readonly mediatorQueryOperation: MediatorQueryOperation;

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
    this.mediatorQueryOperation = args.mediatorQueryOperation;
  }

  /**
   * Create a key from the values of the given variables.
   * In contrast to the inner bind-source join, unbound variables are part of the key,
   * as they are passed as UNDEF in VALUES.
   * @param binding A binding.
   * @param keyVariables The variables of the key.
   * @return The key.
   */
  public static getKey(binding: RDF.Bindings, keyVariables: RDF.Variable[]): string {
    return bindingsToCompactString(binding, keyVariables);
  }

  /**
   * Split bindings into blocks to join with the right operation.
   * As the right operation is joined with the distinct values of the given variables,
   * a block holds the bindings of at most blockSize distinct values of these variables.
   * @param bindings The bindings.
   * @param keyVariables The variables of the bindings that occur in the right operation or the expression.
   * @param blockSize The maximum number of distinct values per block.
   * @param maxBlockBindings The maximum number of bindings per block.
   * @return The blocks of bindings.
   */
  public static createBlocks(
    bindings: AsyncIterator<Bindings>,
    keyVariables: RDF.Variable[],
    blockSize: number,
    maxBlockBindings: number,
  ): AsyncIterator<AsyncIterator<Bindings>> {
    return new KeyedChunkedIterator(
      bindings,
      blockSize,
      maxBlockBindings,
      binding => ActorRdfJoinOptionalBindSource.getKey(binding, keyVariables),
      { autoStart: false },
    );
  }

  /**
   * The variables of the right operation that it can be bound on without changing its results.
   * Unless the operation is sent to a single source as a whole,
   * this excludes, for instance, a variable that only occurs in a nested OPTIONAL.
   * @param operation The right operation.
   * @param leftVariables The variables of the left bindings.
   */
  public static getBindableVariables(operation: Algebra.Operation, leftVariables: RDF.Variable[]): RDF.Variable[] {
    const variables = getVariableNames(operation);
    const wholeToSource = getOperationSource(operation) !== undefined;
    return leftVariables.filter(variable => variables.has(variable.value) &&
      (wholeToSource || ActorRdfJoinMultiBind.canBindWithOperation(operation, [ variable ])));
  }

  /**
   * The variables of the left bindings to pass to the right operation:
   * those it can be bound on, and those of the expression, as that is evaluated over the joined results.
   * @param action The join action.
   * @param leftVariables The variables of the left bindings.
   */
  public static getKeyVariables(action: IActionRdfJoin, leftVariables: RDF.Variable[]): RDF.Variable[] {
    const bindableVariables = ActorRdfJoinOptionalBindSource
      .getBindableVariables(action.entries[1].operation, leftVariables);
    const expressionVariables = action.expression ? getVariableNames(action.expression) : new Set<string>();
    return leftVariables.filter(variable => bindableVariables.includes(variable) ||
      expressionVariables.has(variable.value));
  }

  protected async getOutput(action: IActionRdfJoin): Promise<IActorRdfJoinOutputInner> {
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);

    // Destroy the right stream, since its results are obtained per block
    action.entries[1].output.bindingsStream.destroy();

    const keyVariables = ActorRdfJoinOptionalBindSource.getKeyVariables(
      action,
      (await action.entries[0].output.metadata()).variables.map(({ variable }) => variable),
    );

    // Slice the left stream into blocks, so we avoid blocking too long.
    const chunks = ActorRdfJoinOptionalBindSource.createBlocks(
      action.entries[0].output.bindingsStream,
      keyVariables,
      this.blockSize,
      this.maxBlockBindings,
    );
    // A block is joined as soon as it is read, so that the blocks in the buffer are joined in parallel
    const joinChunk = (chunk: AsyncIterator<Bindings>): AsyncIterator<Bindings> => {
      const results = chunk.toArray()
        .then(bindings => this.joinBlock(action, keyVariables, bindings, algebraFactory, dataFactory));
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
   * Left join a block of bindings with the right operation.
   *
   * The distinct values of the bindings for the key variables are joined with the right operation as VALUES,
   * each with a row number, so that results can be traced back to their producing rows.
   *
   * Blank nodes can not be passed in VALUES, so bindings with a blank node for a key variable
   * are bound into the right operation one by one instead, as by the optional bind join.
   *
   * @param action The join action.
   * @param keyVariables The variables of the left bindings that occur in the right operation or the expression.
   * @param bindings The left bindings.
   * @param algebraFactory The algebra factory.
   * @param dataFactory The data factory.
   * @return The joined bindings, and the left bindings without results.
   */
  public async joinBlock(
    action: IActionRdfJoin,
    keyVariables: RDF.Variable[],
    bindings: Bindings[],
    algebraFactory: AlgebraFactory,
    dataFactory: ComunicaDataFactory,
  ): Promise<Bindings[]> {
    // Turn the distinct keys of the block into VALUES rows, and keep those with blank nodes to bind one by one
    const rowVariable = dataFactory.variable(ActorRdfJoinOptionalBindSource.ROW_VARIABLE);
    const keys = new Set<string>();
    const rowKeys: string[] = [];
    const rows: Record<string, RDF.NamedNode | RDF.Literal>[] = [];
    const blankNodeBindings: [ string, Bindings ][] = [];
    for (const binding of bindings) {
      const key = ActorRdfJoinOptionalBindSource.getKey(binding, keyVariables);
      if (!keys.has(key)) {
        keys.add(key);
        if (keyVariables.some(variable => binding.get(variable)?.termType === 'BlankNode')) {
          blankNodeBindings.push([ key, binding ]);
        } else {
          const row: Record<string, RDF.NamedNode | RDF.Literal> = {
            [rowVariable.value]: dataFactory.literal(`${rows.length}`),
          };
          for (const variable of keyVariables) {
            const term = binding.get(variable);
            if (term) {
              row[variable.value] = <RDF.NamedNode | RDF.Literal> term;
            }
          }
          rowKeys.push(key);
          rows.push(row);
        }
      }
    }

    // Group the results by the key of the left bindings that produced them
    const resultsByKey = new Map<string, Bindings[]>();
    const addResult = (key: string, result: Bindings): void => {
      const keyResults = resultsByKey.get(key);
      if (keyResults) {
        keyResults.push(result);
      } else {
        resultsByKey.set(key, [ result ]);
      }
    };
    const evaluations: Promise<void>[] = [];
    if (rows.length > 0) {
      const values = algebraFactory.createValues([ ...keyVariables, rowVariable ], rows);
      let operation = ActorRdfJoinOptionalBindSource.joinValues(algebraFactory, values, action.entries[1].operation);
      if (action.expression) {
        operation = algebraFactory.createFilter(operation, action.expression);
      }
      evaluations.push(this.evaluate(operation, action.context).then((results) => {
        for (const result of results) {
          addResult(rowKeys[Number.parseInt(result.get(rowVariable)!.value, 10)], result.delete(rowVariable));
        }
      }));
    }
    if (blankNodeBindings.length > 0) {
      const bindOperation = ActorRdfJoinOptionalBind.getBindOperation(action);
      const bindingsFactory = new BindingsFactory(dataFactory);
      for (const [ key, binding ] of blankNodeBindings) {
        const keyBinding = binding.filter((_, variable) => keyVariables.some(key => key.equals(variable)));
        const operation = materializeOperation(bindOperation, keyBinding, algebraFactory, bindingsFactory, {
          bindFilter: true,
        });
        evaluations.push(this.evaluate(operation, action.context).then((results) => {
          for (const result of results) {
            addResult(key, result);
          }
        }));
      }
    }
    await Promise.all(evaluations);

    // Merge each left binding with the results for its key
    return bindings.flatMap((binding) => {
      const joined = (resultsByKey.get(ActorRdfJoinOptionalBindSource.getKey(binding, keyVariables)) ?? [])
        .map(result => binding.merge(result))
        .filter((result): result is Bindings => result !== undefined);
      return joined.length > 0 ? joined : [ binding ];
    });
  }

  /**
   * Evaluate an operation into an array of bindings.
   * @param operation An operation.
   * @param context The action context.
   */
  protected async evaluate(operation: Algebra.Operation, context: IActionContext): Promise<Bindings[]> {
    return await getSafeBindings(await this.mediatorQueryOperation.mediate({ operation, context }))
      .bindingsStream.toArray();
  }

  /**
   * Join values with an operation.
   *
   * Values are passed on into operations where that does not change the results,
   * so that they reach the operations that are sent to sources:
   * into each branch of a union, and into the input of a BIND, FILTER, OPTIONAL or MINUS
   * if each of their variables that the rest of that operation uses is bound in every solution of that input.
   * The inputs of a join without source annotation become inputs of the new join, so they are planned together.
   * An operation with a source annotation is kept as a whole, so that it is still sent to its source.
   *
   * @param algebraFactory The algebra factory.
   * @param values The values.
   * @param operation The operation.
   */
  public static joinValues(
    algebraFactory: AlgebraFactory,
    values: Algebra.Values,
    operation: Algebra.Operation,
  ): Algebra.Operation {
    if (getOperationSource(operation)) {
      return algebraFactory.createJoin([ values, operation ], false);
    }
    const variables = values.variables.map(variable => variable.value);
    const canJoinInto = (input: Algebra.Operation, others: (object | undefined)[]): boolean => {
      const used = getVariableNames(others);
      const bound = getBoundVariableNames(input);
      return variables.every(variable => !used.has(variable) || bound.has(variable));
    };
    if (isKnownOperation(operation, Algebra.Types.UNION)) {
      return algebraFactory.createUnion(operation.input
        .map(input => ActorRdfJoinOptionalBindSource.joinValues(algebraFactory, values, input)), false);
    }
    if (isKnownOperation(operation, Algebra.Types.EXTEND) && !variables.includes(operation.variable.value) &&
      canJoinInto(operation.input, [ operation.expression ])) {
      return algebraFactory.createExtend(
        ActorRdfJoinOptionalBindSource.joinValues(algebraFactory, values, operation.input),
        operation.variable,
        operation.expression,
      );
    }
    if (isKnownOperation(operation, Algebra.Types.FILTER) && canJoinInto(operation.input, [ operation.expression ])) {
      return algebraFactory.createFilter(
        ActorRdfJoinOptionalBindSource.joinValues(algebraFactory, values, operation.input),
        operation.expression,
      );
    }
    if (isKnownOperation(operation, Algebra.Types.LEFT_JOIN) &&
      canJoinInto(operation.input[0], [ operation.input[1], operation.expression ])) {
      return algebraFactory.createLeftJoin(
        ActorRdfJoinOptionalBindSource.joinValues(algebraFactory, values, operation.input[0]),
        operation.input[1],
        operation.expression,
      );
    }
    if (isKnownOperation(operation, Algebra.Types.MINUS) && canJoinInto(operation.input[0], [ operation.input[1] ])) {
      return algebraFactory.createMinus(
        ActorRdfJoinOptionalBindSource.joinValues(algebraFactory, values, operation.input[0]),
        operation.input[1],
      );
    }
    const inputs = isKnownOperation(operation, Algebra.Types.JOIN) ? operation.input : [ operation ];
    return algebraFactory.createJoin([ values, ...inputs ], false);
  }

  /**
   * Obtain the operations with a source annotation in the given operation, without descending into these.
   * Operations within expressions, such as those of EXISTS, are not included.
   * @param operation An algebra operation.
   * @return The given operation if it has a source annotation, or else such operations nested within it.
   */
  public static getSourceOperations(operation: Algebra.Operation): Algebra.Operation[] {
    if (getOperationSource(operation)) {
      return [ operation ];
    }
    return algebraUtils.getSubOperations(operation)
      .flatMap(subOperation => ActorRdfJoinOptionalBindSource.getSourceOperations(subOperation));
  }

  /**
   * Check if an operation with a source annotation in the given operation has a source that accepts join bindings.
   * @param operation An operation.
   * @param context The action context.
   */
  public static async hasSourceAcceptingBindings(
    operation: Algebra.Operation,
    context: IActionContext,
  ): Promise<boolean> {
    for (const sourceOperation of ActorRdfJoinOptionalBindSource.getSourceOperations(operation)) {
      const shape = await getSourceSelectorShape(getOperationSource(sourceOperation)!, context);
      if (doesShapeAcceptOperationInContext(shape, sourceOperation, context, { joinBindings: true })) {
        return true;
      }
    }
    return false;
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
    // Blocks that do not restrict the right operation would read all of it once per block
    const leftVariables = metadatas[0].variables.map(({ variable }) => variable);
    if (ActorRdfJoinOptionalBindSource.getBindableVariables(action.entries[1].operation, leftVariables).length === 0) {
      return failTest(`Actor ${this.name} can not bind any variable into the right entry`);
    }
    // Blocks only save requests to sources that accept bindings, e.g., SPARQL endpoints, but not local files
    if (!await ActorRdfJoinOptionalBindSource.hasSourceAcceptingBindings(action.entries[1].operation, action.context)) {
      return failTest(`Actor ${this.name} detected no source that can handle passing down join bindings`);
    }

    const requestInitialTimes = ActorRdfJoin.getRequestInitialTimes(metadatas);
    const requestItemTimes = ActorRdfJoin.getRequestItemTimes(metadatas);
    const selectivity = (await this.mediatorJoinSelectivity.mediate({
      entries: action.entries,
      context: action.context,
    })).selectivity * this.selectivityModifier;

    // As the optional bind join, but with one request per block of left bindings to each source
    return passTestWithSideData({
      iterations: metadatas[0].cardinality.value * (1 + metadatas[1].cardinality.value * selectivity / this.blockSize),
      persistedItems: 0,
      blockingItems: 0,
      requestTime: requestInitialTimes[0] +
        ActorRdfJoin.getRequestItemsTime(
          metadatas[0].cardinality.value,
          requestItemTimes[0] +
          (requestInitialTimes[1] +
            selectivity * ActorRdfJoin.getRequestItemsTime(metadatas[1].cardinality.value, requestItemTimes[1])) /
          this.blockSize,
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
   * The maximum amount of bindings to send to the source per block.
   * @default {25}
   */
  blockSize: number;
  /**
   * The maximum amount of bindings to scan to ensure distinctness within a block.
   * @default {1024}
   */
  maxBlockBindings: number;
  /**
   * The query operation mediator
   */
  mediatorQueryOperation: MediatorQueryOperation;
}
