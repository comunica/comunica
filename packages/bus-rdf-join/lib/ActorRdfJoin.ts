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
import { cachifyMetadata, MetadataValidationState, setCardinalityType } from '@comunica/utils-metadata';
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
   * Check if a variable occurs in more than one of the given metadata objects.
   * @param metadatas An array of optional metadata objects for the entries.
   */
  public static hasSharedVariable(metadatas: MetadataBindings[]): boolean {
    const variables = new Set<string>();
    for (const metadata of metadatas) {
      const entryVariables = new Set(metadata.variables.map(({ variable }) => variable.value));
      for (const variable of entryVariables) {
        if (variables.has(variable)) {
          return true;
        }
        variables.add(variable);
      }
    }
    return false;
  }

  /**
   * Returns the variables that will occur in the joined bindings.
   * If an entry reports the number of distinct values of a variable, the smallest of these numbers is kept,
   * where the cardinality is used for entries that don't report it.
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
    const variablesIndexed: Record<string, { canBeUndef: boolean; distinctValues: number[]; known: boolean }> = {};
    for (const [ index, metadata ] of metadatas.entries()) {
      for (const variable of metadata.variables) {
        const distinctValues = variable.distinctValues ?? metadata.cardinality.value;
        const entry = variablesIndexed[variable.variable.value];
        if (entry) {
          entry.canBeUndef ||= variable.canBeUndef;
          // Optional joins keep all bindings of their first entry, so only that one bounds its distinct values
          if (!optional) {
            entry.distinctValues.push(distinctValues);
            entry.known ||= variable.distinctValues !== undefined;
          }
        } else {
          variablesIndexed[variable.variable.value] = {
            canBeUndef: variable.canBeUndef || (optional && index > 0),
            distinctValues: [ distinctValues ],
            known: variable.distinctValues !== undefined,
          };
        }
      }
    }
    return Object.entries(variablesIndexed)
      .map(([ variableLabel, { canBeUndef, distinctValues, known }]) => ({
        variable: dataFactory.variable(variableLabel),
        canBeUndef,
        ...known ? { distinctValues: Math.min(...distinctValues) } : {},
      }));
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
   * Estimate the cardinality of an equi-join from the cardinalities of its entries,
   * and the number of distinct values of their variables.
   *
   * Under the usual uniformity assumption, joining two entries on a shared variable divides their cross product by
   * the largest number of distinct values that variable takes in either entry.
   * If an entry does not report this number, its cardinality is used, which is an upper bound.
   * Only the most selective shared variable is taken into account, as variables of the same entry are often
   * correlated, so dividing by each of them would collapse the estimate.
   *
   * More than two entries are estimated as a sequence of such joins, starting from the smallest entry,
   * and each time adding the entry that yields the smallest result.
   *
   * @param metadatas Metadata of the join entries.
   * @return The estimated cardinality, or undefined if the entries share no variables.
   */
  public static getSharedVariableJoinCardinality(metadatas: MetadataBindings[]): number | undefined {
    const estimates = metadatas
      .map(metadata => ActorRdfJoin.toJoinEstimate(metadata))
      .sort((left, right) => left.cardinality - right.cardinality);
    let joined = estimates.shift()!;
    let shared = false;
    while (estimates.length > 0) {
      let bestIndex = 0;
      let best: IJoinEstimate | undefined;
      for (const [ index, estimate ] of estimates.entries()) {
        const candidate = ActorRdfJoin.joinEstimates(joined, estimate);
        if (candidate && (!best || candidate.cardinality < best.cardinality)) {
          best = candidate;
          bestIndex = index;
        }
      }
      if (best) {
        shared = true;
      } else {
        // No remaining entry shares a variable, so take the cross product with the smallest one
        best = {
          cardinality: joined.cardinality * estimates[0].cardinality,
          distinctValues: { ...joined.distinctValues, ...estimates[0].distinctValues },
        };
      }
      joined = best;
      estimates.splice(bestIndex, 1);
    }
    return shared ? joined.cardinality : undefined;
  }

  /**
   * Get the cardinality of the given metadata, and the number of distinct values of its variables.
   * If a variable does not report this number, the cardinality is used.
   * @param metadata Metadata of a join entry.
   */
  public static toJoinEstimate(metadata: MetadataBindings): IJoinEstimate {
    const cardinality = metadata.cardinality.value;
    return {
      cardinality,
      distinctValues: Object.fromEntries(metadata.variables
        .map(({ variable, distinctValues }) => [
          variable.value,
          Math.min(distinctValues ?? cardinality, cardinality),
        ])),
    };
  }

  /**
   * Estimate the join of two estimates on their most selective shared variable.
   * @param left An estimate.
   * @param right An estimate.
   * @return The joined estimate, or undefined if they share no variables.
   */
  public static joinEstimates(left: IJoinEstimate, right: IJoinEstimate): IJoinEstimate | undefined {
    let shared = false;
    let divisor = 0;
    const distinctValues = { ...left.distinctValues };
    for (const [ variable, valuesRight ] of Object.entries(right.distinctValues)) {
      const valuesLeft = left.distinctValues[variable];
      if (valuesLeft === undefined) {
        distinctValues[variable] = valuesRight;
      } else {
        shared = true;
        divisor = Math.max(divisor, valuesLeft, valuesRight);
        distinctValues[variable] = Math.min(valuesLeft, valuesRight);
      }
    }
    if (!shared) {
      return undefined;
    }
    const cardinality = divisor === 0 ? 0 : left.cardinality * right.cardinality / divisor;
    for (const variable of Object.keys(distinctValues)) {
      distinctValues[variable] = Math.min(distinctValues[variable], cardinality);
    }
    return { cardinality, distinctValues };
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
        const { selectivity } = await this.mediatorJoinSelectivity.mediate({ entries, context });
        cardinalityJoined.value *= selectivity;
        if (selectivity !== 1 || ActorRdfJoin.hasSharedVariable(metadatas)) {
          cardinalityJoined.type = 'estimate';
        }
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
      variables: ActorRdfJoin.joinVariables(context.getSafe(KeysInitQuery.dataFactory), metadatas, optional),
    };
  }

  /**
   * Order the given join entries using the join-entries-sort bus.
   * @param {MediatorRdfJoinEntriesSort} mediatorJoinEntriesSort A mediator for sorting join entries.
   * @param {IJoinEntryWithMetadata[]} entries An array of join entries.
   * @param context The action context.
   * @return {IJoinEntryWithMetadata[]} The sorted join entries.
   */
  public static async sortJoinEntries(
    mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort,
    entries: IJoinEntryWithMetadata[],
    context: IActionContext,
  ): Promise<TestResult<IJoinEntryWithMetadata[]>> {
    // If there is a stream that can contain undefs, we don't modify the join order.
    const hasUndefVars = entries.some(entry => entry.metadata.variables.some(variable => variable.canBeUndef));
    if (hasUndefVars) {
      return passTest(entries);
    }

    // Calculate number of occurrences of each variable
    const variableOccurrences: Record<string, number> = {};
    for (const entry of entries) {
      for (const variable of entry.metadata.variables) {
        let counter = variableOccurrences[variable.variable.value];
        if (!counter) {
          counter = 0;
        }
        variableOccurrences[variable.variable.value] = ++counter;
      }
    }

    // Determine variables that occur in at least two join entries
    const multiOccurrenceVariables: string[] = [];
    for (const [ variable, count ] of Object.entries(variableOccurrences)) {
      if (count >= 2) {
        multiOccurrenceVariables.push(variable);
      }
    }

    // Reject if no entries have common variables
    if (multiOccurrenceVariables.length === 0) {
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

    // The expression of a left join can drop joined bindings, so the cardinality of its result is not exact
    if (action.expression) {
      const metadata = result.metadata;
      result.metadata = async() => setCardinalityType(await metadata(), 'estimate');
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

/**
 * An estimated cardinality, with the estimated number of distinct values per variable.
 */
export interface IJoinEstimate {
  cardinality: number;
  distinctValues: Record<string, number>;
}
