import type {
  MediatorAnalyzeQueryOperation,
  OperationVariableNamesLookup,
} from '@comunica/bus-analyze-query-operation';
import { analyzeVariableNamesWithin, createSyntacticVariableNamesLookup } from '@comunica/bus-analyze-query-operation';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
import type {
  IActionRdfJoin,
  IActorRdfJoinOutputInner,
  IActorRdfJoinArgs,
  IActorRdfJoinTestSideData,
} from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import type { MediatorRdfJoinEntriesSort } from '@comunica/bus-rdf-join-entries-sort';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { TestResult } from '@comunica/core';
import { passTestWithSideData, failTest } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type {
  Bindings,
  BindingsStream,
  ComunicaDataFactory,
  IActionContext,
  IJoinEntryWithMetadata,
  IQueryOperationResultBindings,
} from '@comunica/types';
import { AlgebraFactory, Algebra, algebraUtils } from '@comunica/utils-algebra';
import { BindingsFactory, bindingsToString } from '@comunica/utils-bindings-factory';
import {
  getExpressionVariables,
  getOperationSource,
  getSafeBindings,
  groupRepeatedSubOperations,
  materializeOperation,
} from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import {
  ArrayIterator,
  MultiTransformIterator,
  TransformIterator,
  UnionIterator,
} from 'asynciterator';
import { EndNotifyingMappingIterator } from './EndNotifyingMappingIterator';

/**
 * A comunica Multi-way Bind RDF Join Actor.
 */
export class ActorRdfJoinMultiBind extends ActorRdfJoin<IActorRdfJoinMultiBindTestSideData> {
  public static readonly REUSE_BINDINGS_MAX = 1_000;
  public static readonly REUSE_BINDINGS_TOTAL_MAX = 10_000;

  public readonly bindOrder: BindOrder;
  public readonly selectivityModifier: number;
  public readonly minMaxCardinalityRatio: number;
  public readonly reuseBindingsMax: number;
  public readonly reuseBindingsTotalMax: number;
  public readonly subQueryCost: number;
  public readonly lookupCost: number;
  public readonly mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  public readonly mediatorQueryOperation: MediatorQueryOperation;
  public readonly mediatorMergeBindingsContext: MediatorMergeBindingsContext;
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorRdfJoinMultiBindArgs) {
    super(args, {
      logicalType: 'inner',
      physicalName: 'bind',
      canHandleUndefs: true,
      canHandleOperationRequired: true,
    });
    this.bindOrder = args.bindOrder;
    this.selectivityModifier = args.selectivityModifier;
    this.minMaxCardinalityRatio = args.minMaxCardinalityRatio;
    this.reuseBindingsMax = args.reuseBindingsMax ?? ActorRdfJoinMultiBind.REUSE_BINDINGS_MAX;
    this.reuseBindingsTotalMax = args.reuseBindingsTotalMax ?? ActorRdfJoinMultiBind.REUSE_BINDINGS_TOTAL_MAX;
    this.subQueryCost = args.subQueryCost ?? 100;
    this.lookupCost = args.lookupCost ?? 25;
    this.mediatorJoinEntriesSort = args.mediatorJoinEntriesSort;
    this.mediatorQueryOperation = args.mediatorQueryOperation;
    this.mediatorMergeBindingsContext = args.mediatorMergeBindingsContext;
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  /**
   * Wrap an operation binder so it avoids duplicate identical requests.
   * @param operations The operations that are bound.
   * @param operationBinder A callback to retrieve the bindings stream of bound operations.
   * @param bindingsMax The max bindings of a bound operation to keep, or 0 to disable reuse.
   * @param bindingsTotalMax The max bindings to keep over all bound operations of a join, or 0 to disable reuse.
   */
  public static createReusingOperationBinder(
    operations: Algebra.Operation[],
    operationBinder: (boundOperations: Algebra.Operation[], operationBindings: Bindings) => Promise<BindingsStream>,
    bindingsMax: number,
    bindingsTotalMax: number,
  ): (boundOperations: Algebra.Operation[], operationBindings: Bindings) => Promise<BindingsStream> {
    if (bindingsMax <= 0 || bindingsTotalMax <= 0) {
      return operationBinder;
    }
    // Intermediary results with equal variables produce the same bound operations
    const variables = algebraUtils.getVariableNames(operations);
    const reusableBindings = new Map<string, Bindings[]>();
    // Keep track of evaluating bound operations, so we can reuse them.
    const pendingBindings = new Map<string, Promise<Bindings[] | undefined>>();
    let reusableBindingsTotal = 0;
    return async(boundOperations: Algebra.Operation[], operationBindings: Bindings): Promise<BindingsStream> => {
      const key = bindingsToString(operationBindings.filter((_, variable) => variables.has(variable.value)));
      const reused = reusableBindings.get(key);
      if (reused) {
        return new ArrayIterator(reused, { autoStart: false });
      }
      const pending = pendingBindings.get(key);
      if (pending) {
        const pendingReused = await pending;
        if (pendingReused) {
          return new ArrayIterator(pendingReused, { autoStart: false });
        }
      }

      // Record bindings, and let identical bound operations await them.
      let recorded: Bindings[] | undefined = [];
      let resolvePending: ((bindings: Bindings[] | undefined) => void) | undefined;
      if (!pendingBindings.has(key)) {
        pendingBindings.set(key, new Promise((resolve) => {
          resolvePending = resolve;
        }));
      }
      const settlePending = (): void => {
        if (resolvePending) {
          pendingBindings.delete(key);
          resolvePending(recorded);
          resolvePending = undefined;
        }
      };
      const keepRecorded = (): void => {
        if (recorded && !reusableBindings.has(key)) {
          if (reusableBindingsTotal + recorded.length > bindingsTotalMax) {
            reusableBindings.clear();
            reusableBindingsTotal = 0;
          }
          reusableBindings.set(key, recorded);
          reusableBindingsTotal += recorded.length;
        }
        settlePending();
      };
      const discardRecorded = (): void => {
        recorded = undefined;
        settlePending();
      };

      let source: BindingsStream;
      try {
        source = await operationBinder(boundOperations, operationBindings);
      } catch (error: unknown) {
        discardRecorded();
        throw error;
      }
      source.on('end', keepRecorded);
      source.on('error', discardRecorded);
      return new EndNotifyingMappingIterator(source, (bindings) => {
        if (recorded && recorded.length < bindingsMax) {
          recorded.push(bindings);
        } else {
          discardRecorded();
        }
        return bindings;
      }, discardRecorded);
    };
  }

  /**
   * Create a new bindings stream that takes every binding of the base stream
   * and binds it to the remaining patterns, evaluates those patterns, and emits all their bindings.
   *
   * @param bindOrder The order in which elements should be bound.
   * @param baseStream The base stream.
   * @param operations The operations to bind with each binding of the base stream.
   * @param operationBinder A callback to retrieve the bindings stream of bound operations.
   * @param optional If the original bindings should be emitted when the resulting bindings stream is empty.
   * @param algebraFactory The algebra factory.
   * @param bindingsFactory The bindings factory.
   * @param reuseBindingsMax The max bindings of a bound operation to keep, or 0 to disable reuse.
   * @param reuseBindingsTotalMax The max bindings to keep over all bound operations of a join, or 0 to disable reuse.
   * @return {BindingsStream}
   */
  public static createBindStream(
    bindOrder: BindOrder,
    baseStream: BindingsStream,
    operations: Algebra.Operation[],
    operationBinder: (boundOperations: Algebra.Operation[], operationBindings: Bindings)
    => Promise<BindingsStream>,
    optional: boolean,
    algebraFactory: AlgebraFactory,
    bindingsFactory: BindingsFactory,
    reuseBindingsMax = ActorRdfJoinMultiBind.REUSE_BINDINGS_MAX,
    reuseBindingsTotalMax = ActorRdfJoinMultiBind.REUSE_BINDINGS_TOTAL_MAX,
  ): BindingsStream {
    // Enable auto-start on sub-bindings during depth-first binding for best performance.
    const autoStartSubBindings = bindOrder === 'depth-first';

    const getBoundStream = ActorRdfJoinMultiBind.createReusingOperationBinder(
      operations,
      operationBinder,
      reuseBindingsMax,
      reuseBindingsTotalMax,
    );

    // Create bindings function
    const binder = (bindings: Bindings): BindingsStream => {
      // We don't bind the filter because filters are always handled last,
      // and we need to avoid binding filters of sub-queries, which are to be handled first. (see spec test bind10)
      const subOperations = operations.map(operation => materializeOperation(
        operation,
        bindings,
        algebraFactory,
        bindingsFactory,
        { bindFilter: true },
      ));
      const bindingsMerger = (subBindings: Bindings): Bindings | undefined => subBindings.merge(bindings);
      return new TransformIterator(async() => (await getBoundStream(subOperations, bindings))
        .transform({ map: bindingsMerger }), { maxBufferSize: 128, autoStart: autoStartSubBindings });
    };

    // Create an iterator that binds elements from the base stream in different orders
    switch (bindOrder) {
      case 'depth-first':
        return new MultiTransformIterator(baseStream, { autoStart: false, multiTransform: binder, optional });
      case 'breadth-first':
        return new UnionIterator(baseStream.transform({
          map: binder,
          optional,
          autoStart: false,
        }), { autoStart: false });
      default:
        // eslint-disable-next-line ts/restrict-template-expressions
        throw new Error(`Received request for unknown bind order: ${bindOrder}`);
    }
  }

  public async getOutput(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinMultiBindTestSideData,
  ): Promise<IActorRdfJoinOutputInner> {
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    const bindingsFactory = await BindingsFactory.create(
      this.mediatorMergeBindingsContext,
      action.context,
      dataFactory,
    );

    const entries = sideData.entriesSorted;
    this.logDebug(
      action.context,
      'First entry for Bind Join: ',
      () => ({
        entry: { ...entries[0].operation, metadata: undefined },
        cardinality: entries[0].metadata.cardinality,
        order: entries[0].metadata.order,
        availableOrders: entries[0].metadata.availableOrders,
      }),
    );

    // Destroy the non-smallest streams
    for (const [ i, element ] of entries.entries()) {
      if (i !== 0) {
        element.output.bindingsStream.destroy();
      }
    }

    // Take the stream with the lowest cardinality
    const smallestStream: IQueryOperationResultBindings = entries[0].output;
    const remainingEntries = [ ...entries ];
    remainingEntries.splice(0, 1);

    // Bind the remaining patterns for each binding in the stream
    const subContext = groupRepeatedSubOperations(action.context, 'bindings', this.name)
      .set(KeysQueryOperation.joinLeftMetadata, entries[0].metadata)
      .set(KeysQueryOperation.joinRightMetadatas, remainingEntries.map(entry => entry.metadata));
    const bindingsStream: BindingsStream = ActorRdfJoinMultiBind.createBindStream(
      this.bindOrder,
      smallestStream.bindingsStream,
      remainingEntries.map(entry => entry.operation),
      async(operations: Algebra.Operation[], operationBindings: Bindings) => {
        // Send the materialized patterns to the mediator for recursive join evaluation.
        const operation = operations.length === 1 ?
          operations[0] :
          // Flattening should only take place if none of the input operations have associated metadata
          algebraFactory.createJoin(operations, operations.every(op => !op.metadata));
        const output = getSafeBindings(await this.mediatorQueryOperation.mediate(
          { operation, context: subContext?.set(KeysQueryOperation.joinBindings, operationBindings) },
        ));
        return output.bindingsStream;
      },
      false,
      algebraFactory,
      bindingsFactory,
      this.reuseBindingsMax,
      this.reuseBindingsTotalMax,
    );

    return {
      result: {
        type: 'bindings',
        bindingsStream,
        metadata: () => this.constructResultMetadata(entries, entries.map(entry => entry.metadata), action.context),
      },
      physicalPlanMetadata: {
        bindIndex: sideData.entriesUnsorted.indexOf(entries[0]),
        bindOrder: this.bindOrder,
      },
    };
  }

  /**
   * Check if bindings of the given variables can be bound into the given operation,
   * first by the syntax of the operation, then by the variables analysis if there is a mediator for it.
   * @param mediator The mediator over the analyze query operation bus, if any.
   * @param operation The operation to bind into.
   * @param boundVariables The variables of the bindings.
   * @param context The action context.
   * @return If either check allows binding.
   */
  public static async canBindWithAnalyzedOperation(
    mediator: MediatorAnalyzeQueryOperation | undefined,
    operation: Algebra.Operation,
    boundVariables: RDF.Variable[],
    context: IActionContext,
  ): Promise<boolean> {
    return ActorRdfJoinMultiBind.canBindWithOperation(operation, boundVariables) || (mediator !== undefined &&
      ActorRdfJoinMultiBind.canBindWithOperation(
        operation,
        boundVariables,
        await analyzeVariableNamesWithin(mediator, operation, context),
      ));
  }

  /**
   * Check if bindings of the given variables can be bound into the given operation:
   * it may not contain extends or groups, nor left joins, minuses or filters whose results binding would change.
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param operation The operation to bind into.
   * @param boundVariables The variables of the bindings.
   * @param variableNamesOf Gives the variable names of each operation within the given one.
   * @return If binding is allowed.
   */
  public static canBindWithOperation(
    operation: Algebra.Operation,
    boundVariables?: RDF.Variable[],
    variableNamesOf: OperationVariableNamesLookup = createSyntacticVariableNamesLookup(),
  ): boolean {
    let valid = true;
    const boundVarNames = boundVariables ? boundVariables.map(v => v.value) : [];

    const skipHandler = {
      preVisitor: () => {
        valid = false;
        return { shortcut: true };
      },
    };

    algebraUtils.visitOperation(operation, {
      [Algebra.Types.EXTEND]: skipHandler,
      [Algebra.Types.GROUP]: skipHandler,
      [Algebra.Types.LEFT_JOIN]: {
        preVisitor: (op: Algebra.LeftJoin) => {
          // Default: valid
          if (!boundVariables) {
            return { shortcut: false };
          }

          // Binding a variable the left side does not bind in every solution changes which right solutions match
          const rightNames = ActorRdfJoinMultiBind.getLeftJoinRightVariableNames(op, variableNamesOf);
          const leftCertainNames = variableNamesOf(op.input[0]).certain;
          if (!rightNames || boundVarNames.some(name => !leftCertainNames.has(name) && rightNames.has(name))) {
            valid = false;
            return { shortcut: true };
          }
          return { shortcut: false };
        },
      },
      [Algebra.Types.MINUS]: {
        preVisitor: (op: Algebra.Minus) => {
          // Default: valid
          if (!boundVariables) {
            return { shortcut: false };
          }

          // Binding a variable the right side may bind changes which left solutions it removes
          const rightNames = variableNamesOf(op.input[1]).possible;
          const conflict = boundVarNames.some(name => rightNames.has(name));
          if (conflict) {
            valid = false;
            return { shortcut: true };
          }
          return { shortcut: false };
        },
      },
      [Algebra.Types.FILTER]: {
        preVisitor: (op: Algebra.Filter) => {
          // A FILTER that is a direct child of LEFT_JOIN may always use bound variables.
          if (op.metadata?.isHoistedLeftJoinFilter) {
            return { shortcut: false };
          }
          // Also bind if the source operation is wrapped with a local FILTER
          if (!boundVariables || !(getOperationSource(op) ?? getOperationSource(op.input)) ||
            ActorRdfJoinMultiBind.filterUsesOutOfScopeVariables(op, boundVarNames, variableNamesOf)) {
            valid = false;
            return { shortcut: true };
          }
          return { shortcut: false };
        },
      },
      [Algebra.Types.EXPRESSION]: {
        preVisitor: (op: Algebra.Expression) => {
          // Don't descend into the sub-pattern of a FILTER (NOT) EXISTS:
          // it is evaluated as its own independent query
          if (op.subType === Algebra.ExpressionTypes.EXISTENCE) {
            return { continue: false };
          }
          return { shortcut: false };
        },
      },
    });

    return valid;
  }

  /**
   * The names of the variables the right side of a left join uses: those it may bind, those of the expression,
   * and those of a hoisted filter.
   * @param leftJoin A left join.
   * @param variableNamesOf Gives the variable names of the right side.
   * @return The names, or undefined if an expression is of an unknown type.
   */
  private static getLeftJoinRightVariableNames(
    leftJoin: Algebra.LeftJoin,
    variableNamesOf: OperationVariableNamesLookup,
  ): Set<string> | undefined {
    const rightOperation = leftJoin.input[1];
    try {
      const expressionVariables = [
        ...leftJoin.expression ? getExpressionVariables(leftJoin.expression) : [],
        ...algebraUtils.isKnownOperation(rightOperation, Algebra.Types.FILTER) &&
          rightOperation.metadata?.isHoistedLeftJoinFilter ?
          getExpressionVariables(rightOperation.expression) :
            [],
      ];
      return new Set([ ...variableNamesOf(rightOperation).possible, ...expressionVariables.map(({ value }) => value) ]);
    } catch {
      return undefined;
    }
  }

  /**
   * Check if the expression of the given FILTER uses any of the given variables
   * that the FILTER's input does not bind in every solution.
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param filter A FILTER operation.
   * @param variableNames Variable names.
   * @param variableNamesOf Gives the variable names of the FILTER's input.
   */
  public static filterUsesOutOfScopeVariables(
    filter: Algebra.Filter,
    variableNames: string[],
    variableNamesOf: OperationVariableNamesLookup = createSyntacticVariableNamesLookup(),
  ): boolean {
    let expressionVariables: RDF.Variable[];
    try {
      expressionVariables = getExpressionVariables(filter.expression);
    } catch {
      // Unknown expression types are considered unsafe
      return true;
    }
    const inputVariableNames = variableNamesOf(filter.input).certain;
    return expressionVariables
      .some(variable => variableNames.includes(variable.value) && !inputVariableNames.has(variable.value));
  }

  public async getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, IActorRdfJoinMultiBindTestSideData>> {
    let { metadatas } = sideData;

    // Order the entries so we can pick the first one (usually the one with the lowest cardinality)
    const entriesUnsorted = action.entries
      .map((entry, i) => ({ ...entry, metadata: metadatas[i] }));
    const entriesTest = await ActorRdfJoin
      .sortJoinEntries(this.mediatorJoinEntriesSort, entriesUnsorted, action.context);
    if (entriesTest.isFailed()) {
      return entriesTest;
    }
    const entriesSorted = entriesTest.get();

    // Find the first entry that does not require operation pushdown.
    const bindableIndex = entriesSorted
      .findIndex(entry => !ActorRdfJoin.isOperationRequired(entry, entry.metadata));
    if (bindableIndex < 0) {
      return failTest(`Actor ${this.name} requires at least one entry of which the operation does not need to be pushed down`);
    }
    // This case could occur for variable SERVICE targets, which need to be bound later.
    if (bindableIndex > 0) {
      entriesSorted.unshift(...entriesSorted.splice(bindableIndex, 1));
    }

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

    // Reject binding into operations whose results change when the variables are bound beforehand:
    // extends, groups, and left joins, minuses or filters that may see them unbound, e.g. from a UNION branch
    const boundVariables = metadatas[0].variables.map(variable => variable.variable);
    const canBindEntries = await Promise.all(remainingEntries.map(entry => ActorRdfJoinMultiBind
      .canBindWithAnalyzedOperation(
        this.mediatorAnalyzeQueryOperation,
        entry.operation,
        boundVariables,
        action.context,
      )));
    if (canBindEntries.includes(false)) {
      return failTest(`Actor ${this.name} can not bind on Extend, Group, or conflicting LeftJoin/Minus/Filter operations`);
    }

    // Reject binding on modified operations, since using the output directly would be significantly more efficient.
    if (remainingEntries.some(entry => entry.operationModified)) {
      return failTest(`Actor ${this.name} can not be used over remaining entries with modified operations`);
    }

    // Only run this actor if the smallest stream is significantly smaller than the largest stream.
    // We must use Math.max, because the last metadata is not necessarily the biggest, but it's the least preferred.
    // If join entries are produced locally, we increase the possibility of doing this bind join, as it's cheap.
    const isRemoteAccess = requestItemTimes.some(time => time > 0);
    if (metadatas[0].cardinality.value * this.minMaxCardinalityRatio / (isRemoteAccess ? 1 : 3) >
      Math.max(...metadatas.map(metadata => metadata.cardinality.value))) {
      return failTest(`Actor ${this.name} can only run if the smallest stream is much smaller than largest stream`);
    }

    // Determine selectivities of smallest entry with all other entries
    const selectivities = await Promise.all(remainingEntries
      .map(async entry => (await this.mediatorJoinSelectivity.mediate({
        entries: [ entriesSorted[0], entry ],
        context: action.context,
      })).selectivity * this.selectivityModifier));

    // Bindings each remaining entry adds per binding of the first: their pairwise join capped by the
    // variables they share, spread over the first entry's cardinality, so at most one. Entries sharing no
    // variable have no such cap and keep using the join selectivity.
    const cardinalityFirst = metadatas[0].cardinality.value;
    let entriesWithoutSharedVariable = 0;
    const cardinalityRemaining = remainingEntries
      .map((entry, i) => {
        const joined = ActorRdfJoin.getSharedVariableJoinCardinality([ metadatas[0], entry.metadata ]);
        if (joined === undefined) {
          entriesWithoutSharedVariable++;
          return entry.metadata.cardinality.value * selectivities[i];
        }
        return joined / cardinalityFirst;
      })
      .reduce((sum, element) => sum + element, 0);
    const receiveInitialCostRemaining = remainingRequestInitialTimes
      .reduce((sum, element) => sum + element, 0);
    const receiveItemCostRemaining = remainingRequestItemTimes
      .reduce((sum, element) => sum + element, 0);

    // Each binding re-plans and re-runs every remaining operation.
    // This does not apply to remote sources, where this cost is already incorporated into requestTime.
    let subPlanCost = 0;
    if (!isRemoteAccess) {
      subPlanCost = entriesWithoutSharedVariable === 0 &&
        remainingEntries.every(entry => entry.operation.type === Algebra.Types.PATTERN) ?
        this.lookupCost * remainingEntries.length :
        this.subQueryCost * remainingEntries.length * (1 + entriesWithoutSharedVariable);
    }

    return passTestWithSideData({
      iterations: cardinalityFirst * (cardinalityRemaining + subPlanCost),
      persistedItems: 0,
      blockingItems: 0,
      requestTime: requestInitialTimes[0] +
        ActorRdfJoin.getRequestItemsTime(
          cardinalityFirst,
          requestItemTimes[0] +
          receiveInitialCostRemaining +
          ActorRdfJoin.getRequestItemsTime(cardinalityRemaining, receiveItemCostRemaining),
        ),
    }, { ...sideData, entriesUnsorted, entriesSorted });
  }
}

export interface IActorRdfJoinMultiBindArgs extends IActorRdfJoinArgs<IActorRdfJoinMultiBindTestSideData> {
  /**
   * The order in which elements should be bound
   * @default {depth-first}
   */
  bindOrder: BindOrder;
  /**
   * Multiplier for selectivity values
   * @range {double}
   * @default {0.0001}
   */
  selectivityModifier: number;
  /**
   * The number of times the smallest cardinality should fit in the maximum cardinality.
   * @range {double}
   * @default {60}
   */
  minMaxCardinalityRatio: number;
  // TODO: in next major, make mandatory.
  /**
   * The cost of planning and evaluating one bound operation, expressed in produced rows.
   * Not applied to remote sources.
   * @range {double}
   * @default {100}
   */
  subQueryCost?: number;
  // TODO: in next major, make mandatory.
  /**
   * The cost of looking up a single bound pattern, in number of produced results.
   * This is used for local sources instead of subQueryCost.
   * @range {double}
   * @default {25}
   */
  lookupCost?: number;
  // TODO: in next major, make mandatory.
  /**
   * The max bindings of a bound operation to keep.
   * Set to 0 to disable reuse.
   * @range {integer}
   * @default {1000}
   */
  reuseBindingsMax?: number;
  // TODO: in next major, make mandatory.
  /**
   * The max bindings to keep over all bound operations of a join.
   * Set to 0 to disable reuse.
   * @range {integer}
   * @default {10000}
   */
  reuseBindingsTotalMax?: number;
  /**
   * The join entries sort mediator
   */
  mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  /**
   * The query operation mediator
   */
  mediatorQueryOperation: MediatorQueryOperation;
  /**
   * A mediator for creating binding context merge handlers
   */
  mediatorMergeBindingsContext: MediatorMergeBindingsContext;
  /**
   * The mediator over the analyze query operation bus, to analyze the variables of operations with.
   * Without it, the variables are taken from the syntax of operations.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}

export type BindOrder = 'depth-first' | 'breadth-first';

export interface IActorRdfJoinMultiBindTestSideData extends IActorRdfJoinTestSideData {
  entriesUnsorted: IJoinEntryWithMetadata[];
  entriesSorted: IJoinEntryWithMetadata[];
}
