import type { MediatorRdfJoinEntriesSort } from '@comunica/bus-rdf-join-entries-sort';
import type {
  MediatorRdfJoinSelectivity,
} from '@comunica/bus-rdf-join-selectivity';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { IAction, IActorArgs, Mediate, TestResult } from '@comunica/core';
import { passTest, failTest, Actor } from '@comunica/core';
import type { IMediatorTypeJoinCoefficients } from '@comunica/mediatortype-join-coefficients';
import type {
  IQueryOperationResultBindings,
  MetadataBindings,
  IPhysicalQueryPlanLogger,
  IPhysicalQueryPlanNode,
  Bindings,
  IActionContext,
  IJoinEntry,
  IJoinEntryWithMetadata,
  ComunicaDataFactory,
  MetadataVariable,
  LogicalJoinType,
} from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { cachifyMetadata, MetadataValidationState } from '@comunica/utils-metadata';
import { getOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';

/**
 * A comunica actor for joining 2 binding streams.
 *
 * Actor types:
 * * Input:  IActionRdfJoin:                The streams that need to be joined.
 * * Test:   IMediatorTypeJoinCoefficients: Join coefficients.
 * * Output: IActorRdfJoinOutput:           The resulting joined stream.
 *
 * @see IActionRdfJoin
 * @see IActorQueryOperationOutput
 */
export abstract class ActorRdfJoin<TS extends IActorRdfJoinTestSideData = IActorRdfJoinTestSideData> extends Actor<
  IActionRdfJoin,
IMediatorTypeJoinCoefficients,
IQueryOperationResultBindings,
TS
> {
  public readonly mediatorJoinSelectivity: MediatorRdfJoinSelectivity;

  /**
   * If this actor will be logged in the debugger.
   * The physical query plan always includes every join actor that runs.
   */
  public includeInLogs = true;
  public readonly logicalType: LogicalJoinType;
  public readonly physicalName: string;
  /**
   * Can be used by subclasses to indicate the max or min number of streams that can be joined.
   * 0 for infinity.
   * By default, this indicates the max number, but can be inverted by setting limitEntriesMin to true.
   */
  protected readonly limitEntries: number;
  /**
   * If true, the limitEntries field is a lower limit,
   * otherwise, it is an upper limit.
   */
  protected readonly limitEntriesMin: boolean;
  /**
   * If this actor can handle undefs overlapping variable bindings.
   */
  protected readonly canHandleUndefs: boolean;
  /**
   * If this join operator must only be used for join entries with (at least partially) common variables.
   */
  protected readonly requiresVariableOverlap?: boolean;
  /**
   * If this join operator can handle join entries with `operationModified` set to true.
   * This will typically only be true for bind-join-like operators.
   */
  protected readonly canHandleOperationRequired?: boolean;
  /**
   * If this join operator can handle join actions with an expression.
   */
  protected readonly canHandleExpression?: boolean;
  /**
   * If this actor pushes bindings of one entry into the source of another entry.
   */
  protected readonly pushesBindingsToSource?: boolean;

  /* eslint-disable max-len */
  /**
   * @param args -
   *   \ @defaultNested {<default_bus> a <cc:components/Bus.jsonld#Bus>} bus
   *   \ @defaultNested {RDF joining failed: none of the configured actors were able to handle the join type ${action.type}} busFailMessage
   * @param options - Actor-specific join options.
   */
  /* eslint-enable max-len */
  public constructor(args: IActorRdfJoinArgs<TS>, options: IActorRdfJoinInternalOptions) {
    super(args);
    this.mediatorJoinSelectivity = args.mediatorJoinSelectivity;
    this.logicalType = options.logicalType;
    this.physicalName = options.physicalName;
    this.limitEntries = options.limitEntries ?? Number.POSITIVE_INFINITY;
    this.limitEntriesMin = options.limitEntriesMin ?? false;
    this.canHandleUndefs = options.canHandleUndefs ?? false;
    this.requiresVariableOverlap = options.requiresVariableOverlap ?? false;
    this.canHandleOperationRequired = options.canHandleOperationRequired ?? false;
    this.canHandleExpression = options.canHandleExpression ?? false;
    this.pushesBindingsToSource = options.pushesBindingsToSource ?? false;
  }

  /**
   * Check if the operation of the given join entry must be pushed into the join.
   * Next to entries that explicitly request this, this holds for entries whose metadata requests it,
   * such as SERVICE clauses of which the target is still an unbound variable.
   * @param entry A join entry.
   * @param metadata The metadata of that entry.
   */
  public static isOperationRequired(entry: IJoinEntry, metadata: MetadataBindings): boolean {
    return Boolean(entry.operationRequired ?? metadata.operationRequired);
  }

  /**
   * Returns an array containing all the variable names that occur in all bindings streams.
   * @param {MetadataBindings[]} metadatas An array of optional metadata objects for the entries.
   * @returns {RDF.Variable[]} An array of variables.
   */
  public static overlappingVariables(metadatas: MetadataBindings[]): MetadataVariable[] {
    const variablesIndexed: Record<string, { variable: RDF.Variable; canBeUndef: boolean; occurrences: number }> = {};
    for (const metadata of metadatas) {
      for (const variable of metadata.variables) {
        if (!variablesIndexed[variable.variable.value]) {
          variablesIndexed[variable.variable.value] = {
            variable: variable.variable,
            canBeUndef: variable.canBeUndef,
            occurrences: 0,
          };
        }
        const entry = variablesIndexed[variable.variable.value];
        entry.canBeUndef = entry.canBeUndef || variable.canBeUndef;
        entry.occurrences++;
      }
    }
    return Object.values(variablesIndexed)
      .filter(entry => entry.occurrences === metadatas.length)
      .map(entry => ({ variable: entry.variable, canBeUndef: entry.canBeUndef }));
  }

  /**
   * Returns the variables that will occur in the joined bindings.
   * @param dataFactory The data factory.
   * @param {MetadataBindings[]} metadatas An array of metadata objects for the entries.
   * @param optional If an optional join is being performed.
   * @returns {RDF.Variable[]} An array of joined variables.
   */
  public static joinVariables(
    dataFactory: ComunicaDataFactory,
    metadatas: MetadataBindings[],
    optional = false,
  ): MetadataVariable[] {
    const variablesIndexed: Record<string, boolean> = {};
    let first = true;
    for (const metadata of metadatas) {
      for (const variable of metadata.variables) {
        variablesIndexed[variable.variable.value] = variablesIndexed[variable.variable.value] || variable.canBeUndef ||
          (!first && optional && !(variable.variable.value in variablesIndexed));
      }
      first = false;
    }
    return Object.entries(variablesIndexed)
      .map(([ variableLabel, canBeUndef ]) => ({ variable: dataFactory.variable(variableLabel), canBeUndef }));
  }

  /**
   * Bound the number of distinct values of the given variables by those of the given metadata,
   * as a variable takes at most as many values as in any of them, and as there are bindings.
   * Variables for which none of the metadata reports distinct values are left without them.
   * @param variables The variables to bound.
   * @param metadatas Metadata of operations whose bindings the variables take their values from.
   * @param cardinality The number of bindings.
   */
  public static boundDistinctValues(
    variables: MetadataVariable[],
    metadatas: MetadataBindings[],
    cardinality: number,
  ): MetadataVariable[] {
    return variables.map((variable) => {
      let known = false;
      let distinctValues = cardinality;
      for (const metadata of metadatas) {
        const variableEntry = metadata.variables.find(entry => entry.variable.equals(variable.variable));
        if (variableEntry) {
          known ||= variableEntry.distinctValues !== undefined;
          distinctValues = Math.min(distinctValues, variableEntry.distinctValues ?? metadata.cardinality.value);
        }
      }
      return known ? { ...variable, distinctValues } : variable;
    });
  }

  /**
   * Returns the result of joining bindings, or `null` if no join is possible.
   * @param {Bindings[]} bindings
   * @returns {Bindings}
   */

  public static joinBindings(...bindings: Bindings[]): Bindings | null {
    if (bindings.length === 0) {
      return null;
    }
    if (bindings.length === 1) {
      return bindings[0];
    }

    let acc: Bindings = bindings[0];
    for (const binding of bindings.slice(1)) {
      const merged = acc.merge(binding);
      if (!merged) {
        return null;
      }
      acc = merged;
    }
    return acc;
  }

  /**
   * Get the estimated number of items from the given metadata.
   * @param {Record<string, any>} metadata A metadata object.
   * @return {number} The estimated number of items, or `Infinity` if cardinality is falsy.
   */
  public static getCardinality(metadata: MetadataBindings): RDF.QueryResultCardinality {
    return metadata.cardinality;
  }

  /**
   * Obtain the metadata from all given join entries.
   * @param entries Join entries.
   */
  public static async getMetadatas(entries: IJoinEntry[]): Promise<MetadataBindings[]> {
    return await Promise.all(entries.map(entry => entry.output.metadata()));
  }

  /**
   * Obtain the join entries with metadata from all given join entries.
   * @param entries Join entries.
   */
  public static async getEntriesWithMetadatas(entries: IJoinEntry[]): Promise<IJoinEntryWithMetadata[]> {
    const metadatas = await ActorRdfJoin.getMetadatas(entries);
    return entries.map((entry, i) => ({ ...entry, metadata: metadatas[i] }));
  }

  /**
   * Calculate the time to initiate a request for the given metadata entries.
   * @param metadatas An array of checked metadata.
   */
  public static getRequestInitialTimes(metadatas: MetadataBindings[]): number[] {
    return metadatas.map(metadata => metadata.pageSize ? 0 : metadata.requestTime ?? 0);
  }

  /**
   * Calculate the time to receive a single item for the given metadata entries.
   * @param metadatas An array of checked metadata.
   */
  public static getRequestItemTimes(metadatas: MetadataBindings[]): number[] {
    return metadatas
      .map(metadata => metadata.pageSize ? (metadata.requestTime ?? 0) / metadata.pageSize : 0);
  }

  /**
   * Construct a metadata validation state for the given metadata entries.
   * @param metadatas An array of checked metadata.
   */
  public constructState(metadatas: MetadataBindings[]): MetadataValidationState {
    // Propagate metadata invalidations
    const state = new MetadataValidationState();
    const invalidateListener = (): void => state.invalidate();
    for (const metadata of metadatas) {
      metadata.state.addInvalidateListener(invalidateListener);
    }
    return state;
  }

  /**
   * Estimate the cardinality of an equi-join from the cardinalities of its entries.
   *
   * Under the usual uniformity and containment assumptions, each value of a shared variable in the entry with the
   * fewest values matches in all other entries binding it, so the variable divides their cross product by the
   * number of distinct values in each of those other entries.
   * Entries that do not report that number are approximated by their cardinality, which is its upper bound.
   * For two entries sharing a variable, this yields the cardinality of the smaller entry.
   *
   * Variables are applied from most to least selective. Entries that are already joined by the previous ones count
   * as one, with the fewest values of any of them, as entries sharing several variables tend to be correlated on them.
   * At most one variable relying on the approximation is applied, as applying it more often compounds its error,
   * which would collapse the estimate far below the actual cardinality.
   *
   * @param metadatas Metadata of the join entries.
   * @return The estimated cardinality, or undefined if the entries share no variables.
   */
  public static getSharedVariableJoinCardinality(metadatas: MetadataBindings[]): number | undefined {
    // Collect, per variable, the entries binding it and their distinct value counts
    const variables: Record<string, { entries: number[]; values: number[]; approximated: boolean }> = {};
    for (const [ i, metadata ] of metadatas.entries()) {
      for (const { variable, distinctValues } of metadata.variables) {
        const entry = variables[variable.value] ??= { entries: [], values: [], approximated: false };
        entry.entries.push(i);
        entry.values.push(Math.max(1, distinctValues ?? metadata.cardinality.value));
        entry.approximated ||= distinctValues === undefined;
      }
    }
    const getDivisor = (values: number[]): number =>
      values.reduce((acc, value) => acc * value, 1) / Math.min(...values);
    const shared = Object.values(variables)
      .filter(({ entries }) => entries.length > 1)
      .sort((left, right) => getDivisor(right.values) - getDivisor(left.values));
    if (shared.length === 0) {
      return undefined;
    }

    // Track which entries are joined so far, by the representative of their group
    const groups = metadatas.map((_, i) => i);
    const find = (i: number): number => groups[i] === i ? i : find(groups[i]);
    let divisor = 1;
    let approximated = false;
    for (const variable of shared) {
      const groupValues = new Map<number, number>();
      for (const [ j, entry ] of variable.entries.entries()) {
        const group = find(entry);
        groupValues.set(group, Math.min(groupValues.get(group) ?? Number.POSITIVE_INFINITY, variable.values[j]));
      }
      if (groupValues.size > 1 && !(variable.approximated && approximated)) {
        divisor *= getDivisor([ ...groupValues.values() ]);
        approximated ||= variable.approximated;
        const [ group, ...others ] = groupValues.keys();
        for (const other of others) {
          groups[other] = group;
        }
      }
    }
    return metadatas.reduce((acc, metadata) => acc * metadata.cardinality.value, 1) / divisor;
  }

  /**
   * Helper function to create a new metadata object for the join result.
   * For required metadata entries that are not provided, sane defaults are calculated.
   * @param entries Join entries.
   * @param metadatas Metadata of the join entries.
   * @param context The action context.
   * @param partialMetadata Partial metadata entries.
   * @param optional If metadata for an optional operation must be calculated.
   */
  public async constructResultMetadata(
    entries: IJoinEntry[],
    metadatas: MetadataBindings[],
    context: IActionContext,
    partialMetadata: Partial<MetadataBindings> = {},
    optional = false,
  ): Promise<MetadataBindings> {
    let cardinalityJoined: RDF.QueryResultCardinality;
    if (partialMetadata.cardinality) {
      cardinalityJoined = partialMetadata.cardinality;
    } else {
      let hasZeroCardinality = false;
      cardinalityJoined = metadatas
        .reduce((acc: RDF.QueryResultCardinality, metadata) => {
          const cardinalityThis = ActorRdfJoin.getCardinality(metadata);
          if (cardinalityThis.value === 0) {
            hasZeroCardinality = true;
          }
          return {
            type: cardinalityThis.type === 'estimate' ? 'estimate' : acc.type,
            value: acc.value * (optional ? Math.max(1, cardinalityThis.value) : cardinalityThis.value),
          };
        }, { type: 'exact', value: 1 });
      // The cardinality should only be zero if one of the entries has zero cardinality, not due to float overflow
      if (!hasZeroCardinality || optional) {
        cardinalityJoined.value *= (await this.mediatorJoinSelectivity.mediate({ entries, context })).selectivity;
        // The selectivity heuristic is purely structural, so it can only scale down the cross product by a
        // constant factor, no matter how large the entries are. Cap the estimate with one that does look at the
        // cardinalities, so that joining two large entries on a shared variable is not estimated as their product.
        // Optional joins keep all bindings of their first entry, so their cap is at least its cardinality.
        let capped = ActorRdfJoin.getSharedVariableJoinCardinality(metadatas);
        if (capped !== undefined && optional) {
          capped = Math.max(capped, metadatas[0].cardinality.value);
        }
        if (capped !== undefined && capped < cardinalityJoined.value) {
          cardinalityJoined.value = capped;
          cardinalityJoined.type = 'estimate';
        }
        if (cardinalityJoined.value === 0) {
          cardinalityJoined.value = Number.MIN_VALUE;
        }
      }
    }

    return {
      state: this.constructState(metadatas),
      ...partialMetadata,
      cardinality: {
        type: cardinalityJoined.type,
        value: cardinalityJoined.value,
      },
      // Optional joins keep the values of their first entry only
      variables: ActorRdfJoin.boundDistinctValues(
        ActorRdfJoin.joinVariables(context.getSafe(KeysInitQuery.dataFactory), metadatas, optional),
        optional ? metadatas.slice(0, 1) : metadatas,
        cardinalityJoined.value,
      ),
    };
  }

  /**
   * Order the given join entries using the join-entries-sort bus.
   * @param mediatorJoinEntriesSort A mediator for sorting join entries.
   * @param entries The join entries to sort.
   * @param context The action context.
   * @return The sorted join entries, or a failed test if no variable is shared by at least two entries.
   */
  public static async sortJoinEntries(
    mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort,
    entries: IJoinEntryWithMetadata[],
    context: IActionContext,
  ): Promise<TestResult<IJoinEntryWithMetadata[]>> {
    const variableOccurrences: Record<string, number> = {};
    for (const entry of entries) {
      for (const { variable } of entry.metadata.variables) {
        variableOccurrences[variable.value] = (variableOccurrences[variable.value] ?? 0) + 1;
      }
    }
    if (!Object.values(variableOccurrences).some(occurrences => occurrences >= 2)) {
      return failTest(`Bind join can only join entries with at least one common variable`);
    }

    return passTest((await mediatorJoinEntriesSort.mediate({ entries, context })).entries);
  }

  /**
   * Default test function for join actors.
   * Checks whether all iterators have metadata.
   * If yes: call the abstract getIterations method, if not: return Infinity.
   * @param {IActionRdfJoin} action The input action containing the relevant iterators
   * @returns {Promise<IMediatorTypeJoinCoefficients>} The join coefficients.
   */
  public async test(
    action: IActionRdfJoin,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, TS>> {
    // Validate logical join type
    if (action.type !== this.logicalType) {
      return failTest(`${this.name} can only handle logical joins of type '${this.logicalType}', while '${action.type}' was given.`);
    }

    // Don't allow joining of one or zero streams
    if (action.entries.length <= 1) {
      return failTest(`${this.name} requires at least two join entries.`);
    }

    // Check if this actor can handle the given number of streams
    if (this.limitEntriesMin ? action.entries.length < this.limitEntries : action.entries.length > this.limitEntries) {
      return failTest(`${this.name} requires ${this.limitEntries
      } join entries at ${this.limitEntriesMin ? 'least' : 'most'
      }. The input contained ${action.entries.length}.`);
    }

    // Check if all streams are bindings streams
    for (const entry of action.entries) {
      if (entry.output.type !== 'bindings') {
        // eslint-disable-next-line ts/restrict-template-expressions
        return failTest(`Invalid type of a join entry: Expected 'bindings' but got '${entry.output.type}'`);
      }
    }

    const metadatas = await ActorRdfJoin.getMetadatas(action.entries);

    // Check if operationRequired is supported.
    const someOperationRequired = action.entries
      .some((entry, i) => ActorRdfJoin.isOperationRequired(entry, metadatas[i]));
    if (!this.canHandleOperationRequired && someOperationRequired) {
      return failTest(`${this.name} does not work with operationRequired.`);
    }

    // Check if a join expression is supported.
    if (!this.canHandleExpression && action.expression) {
      return failTest(`${this.name} can not handle join expressions.`);
    }

    // Pushing bindings into a source happens in chunks, with one source invocation per chunk.
    // The target of a SERVICE SILENT clause must produce exactly one empty solution when it fails,
    // which it could not do if it were invoked once per chunk.
    if (this.pushesBindingsToSource && action.entries
      .some(entry => getOperationSource(entry.operation)?.context?.get(KeysQueryOperation.silent))) {
      return failTest(`${this.name} can not push bindings into the target of a SERVICE SILENT clause.`);
    }

    // Check if this actor can handle undefs (for overlapping variables)
    let overlappingVariables: MetadataVariable[] | undefined;
    if (!this.canHandleUndefs) {
      overlappingVariables = ActorRdfJoin.overlappingVariables(metadatas);
      if (overlappingVariables.some(variable => variable.canBeUndef)) {
        return failTest(`Actor ${this.name} can not join streams containing undefs`);
      }
    }

    // This actor only works with common variables, unless entries are connected through a required operation
    // or a join expression.
    if (this.requiresVariableOverlap &&
      (overlappingVariables ?? ActorRdfJoin.overlappingVariables(metadatas)).length === 0 &&
      !someOperationRequired && !action.expression) {
      return failTest(`Actor ${this.name} can only join entries with at least one common variable`);
    }

    return await this.getJoinCoefficients(action, { metadatas });
  }

  /**
   * Returns default input for 0 or 1 entries. Calls the getOutput function otherwise
   * @param {IActionRdfJoin} action
   * @param sideData Side data from the test method
   * @returns {Promise<IQueryOperationResultBindings>} A bindings result.
   */
  public async run(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<IQueryOperationResultBindings> {
    // Log to physical plan.
    // This must happen before getOutput, because sub-operations need to see this node as their parent.
    const physicalQueryPlanLogger: IPhysicalQueryPlanLogger | undefined = action.context.get(KeysInitQuery
      .physicalQueryPlanLogger);
    let planNode: IPhysicalQueryPlanNode | undefined;
    let planMetadata: any;
    if (physicalQueryPlanLogger) {
      planMetadata = {};
      planNode = physicalQueryPlanLogger.logOperation({
        logicalOperator: `join-${this.logicalType}`,
        physicalOperator: this.physicalName,
        parentNode: action.context.get(KeysInitQuery.physicalQueryPlanNode),
        actor: this.name,
        metadata: planMetadata,
      });
      // The entries of this join were executed before this actor was selected,
      // so their nodes are still attached to whatever ran them. Move them under this join.
      for (const entry of action.entries) {
        const entryNode = physicalQueryPlanLogger.getNodeForOutput(entry.output);
        if (entryNode) {
          planNode.adoptInput(entryNode);
        }
      }
      action.context = action.context.set(KeysInitQuery.physicalQueryPlanNode, planNode);
    }

    // Get action output
    const { result, physicalPlanMetadata } = await this.getOutput(action, sideData);

    // Fill in the physical plan metadata after determining action output
    if (planNode) {
      // Allow consumers of this output, such as an enclosing join, to find this node.
      // This also starts the measurement of the produced results.
      planNode.setOutput(result);

      Object.assign(planMetadata, physicalPlanMetadata);
      const cardinalities = sideData.metadatas.map(ActorRdfJoin.getCardinality);
      planMetadata.cardinalities = cardinalities;
      planMetadata.joinCoefficients = (await this.getJoinCoefficients(action, sideData)).getOrThrow();

      for (const [ i, entry ] of action.entries.entries()) {
        physicalQueryPlanLogger!.getNodeForOutput(entry.output)?.appendMetadata({ cardinality: cardinalities[i] });
      }
    }

    // Cache metadata
    result.metadata = cachifyMetadata(result.metadata);

    return result;
  }

  /**
   * Returns the resulting output for joining the given entries.
   * This is called after removing the trivial cases in run.
   * @param {IActionRdfJoin} action
   * @param sideData Side data from the test method
   * @returns {Promise<IActorRdfJoinOutputInner>}
   */
  protected abstract getOutput(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<IActorRdfJoinOutputInner>;

  /**
   * Calculate the join coefficients.
   * @param {IActionRdfJoin} action Join action
   * @param sideData The test side data.
   * @returns {IMediatorTypeJoinCoefficients} The join coefficient estimates.
   */
  protected abstract getJoinCoefficients(
    action: IActionRdfJoin,
    sideData: IActorRdfJoinTestSideData,
  ): Promise<TestResult<IMediatorTypeJoinCoefficients, TS>>;
}

export interface IActorRdfJoinArgs<TS extends IActorRdfJoinTestSideData = IActorRdfJoinTestSideData> extends IActorArgs<
  IActionRdfJoin,
  IMediatorTypeJoinCoefficients,
  IQueryOperationResultBindings,
  TS
> {
  mediatorJoinSelectivity: MediatorRdfJoinSelectivity;
}

export interface IActorRdfJoinInternalOptions {
  /**
   * The logical join type this actor can handle.
   */
  logicalType: LogicalJoinType;
  /**
   * The physical name of join operation this actor implements.
   * This is used for debug and query plan logs.
   */
  physicalName: string;
  /**
   * Can be used by subclasses to indicate the max or min number of streams that can be joined.
   * 0 for infinity.
   * By default, this indicates the max number, but can be inverted by setting limitEntriesMin to true.
   */
  limitEntries?: number;
  /**
   * If true, the limitEntries field is a lower limit,
   * otherwise, it is an upper limit.
   * Defaults to false.
   */
  limitEntriesMin?: boolean;
  /**
   * If this actor can handle undefs overlapping variable bindings.
   * Defaults to false.
   */
  canHandleUndefs?: boolean;
  /**
   * If this join operator will not invoke any other join or query operations below,
   * and can therefore be considered a leaf of the join plan.
   *
   * @deprecated This is not used anymore. The physical query plan reports every join actor that ran,
   * and finds the entries of a join by the outputs they produced, so it no longer needs to be told
   * which joins have nothing below them.
   * TODO: remove in the next major version.
   */
  isLeaf?: boolean;
  /**
   * If this join operator must only be used for join entries with (at least partially) common variables.
   */
  requiresVariableOverlap?: boolean;
  /**
   * If this join operator can handle join entries with `operationModified` set to true.
   * This will typically only be true for bind-join-like operators.
   */
  canHandleOperationRequired?: boolean;
  /**
   * If this join operator can handle join actions with an expression.
   * Defaults to false.
   */
  canHandleExpression?: boolean;
  /**
   * If this actor pushes bindings of one entry into the source of another entry,
   * which it does in chunks, resulting in one source invocation per chunk.
   * Defaults to false.
   */
  pushesBindingsToSource?: boolean;
}

export interface IActionRdfJoin extends IAction {
  /**
   * The logical join type.
   */
  type: LogicalJoinType;
  /**
   * The array of streams to join.
   */
  entries: IJoinEntry[];
  /**
   * If this join operation is within the scope of a GRAPH ?g.
   */
  graphVariableFromParentScope?: RDF.Variable;
  /**
   * An optional expression that joined bindings must satisfy.
   * This is used for left joins with a filter expression that can not be pushed into the right entry,
   * in which case left bindings without a joined binding satisfying the expression are kept as-is.
   */
  expression?: Algebra.Expression;
}

export interface IActorRdfJoinOutputInner {
  /**
   * The join result.
   */
  result: IQueryOperationResultBindings;
  /**
   * Optional metadata that will be included as metadata within the physical query plan output.
   */
  physicalPlanMetadata?: any;
}

export interface IActorRdfJoinTestSideData {
  metadatas: MetadataBindings[];
}

export type MediatorRdfJoin = Mediate<IActionRdfJoin, IQueryOperationResultBindings, IMediatorTypeJoinCoefficients>;
