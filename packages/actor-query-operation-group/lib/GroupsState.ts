import type {
  IActorBindingsAggregatorFactoryOutput,
  IBindingsAggregator,
  MediatorBindingsAggregatorFactory,
} from '@comunica/bus-bindings-aggregator-factory';
import { KeysInitQuery } from '@comunica/context-entries';
import type { Bindings, ComunicaDataFactory, IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import type { BindingsFactory } from '@comunica/utils-bindings-factory';
import { bindingsToCompactString } from '@comunica/utils-bindings-factory';

/**
 * A simple type alias for strings that should be hashes of Bindings
 */
export type BindingsHash = string;

/**
 * A state container for a single group
 *
 * @property {Bindings} bindings - The binding entries on which we group
 */
export interface IGroup {
  bindings: Bindings;
  aggregators: Record<string, IBindingsAggregator>;
}

/**
 * A state manager for the groups constructed by consuming the bindings-stream.
 */
export class GroupsState {
  /**
   * The number of bindings that can be aggregated concurrently by aggregators that are not synchronous.
   */
  public static readonly MAX_PENDING_PUTS = 256;

  private readonly groups: Map<BindingsHash, IGroup> = new Map();
  private aggregatorCreators: Record<string, () => IBindingsAggregator> | undefined;
  private pendingPuts: Promise<void>[] = [];
  private resultHasBeenCalled = false;

  public constructor(
    private readonly pattern: Algebra.Group,
    private readonly mediatorBindingsAggregatorFactory: MediatorBindingsAggregatorFactory,
    private readonly context: IActionContext,
    private readonly bindingsFactory: BindingsFactory,
  ) {}

  /**
   * - Consumes a stream binding
   * - Find the corresponding group and create one if need be
   * - Feeds the binding to the group's aggregators
   *
   * @param {Bindings} bindings - The Bindings to consume
   * @return A promise that must be awaited before consuming other bindings, or undefined if there is no need to wait.
   */
  public consumeBindings(bindings: Bindings): Promise<void> | undefined {
    if (this.resultHasBeenCalled) {
      return this.rejectAfterResult();
    }

    const groupHash = bindingsToCompactString(bindings, this.pattern.variables);
    const group = this.groups.get(groupHash);
    if (group) {
      return this.putBindings(group, bindings);
    }
    const aggregators = this.createAggregators();
    return aggregators ?
      this.createGroup(groupHash, bindings, aggregators) :
      this.mediateAggregators().then(newAggregators => this.createGroup(groupHash, bindings, newAggregators));
  }

  /**
   * Create a group with a first member.
   */
  private createGroup(
    groupHash: BindingsHash,
    bindings: Bindings,
    aggregators: Record<string, IBindingsAggregator>,
  ): Promise<void> | undefined {
    const group: IGroup = {
      aggregators,
      bindings: bindings.filter((_, variable) => this.pattern.variables.some(other => other.equals(variable))),
    };
    this.groups.set(groupHash, group);
    return this.putBindings(group, bindings);
  }

  /**
   * Create aggregators for a new group with the functions that were obtained for an earlier group.
   */
  private createAggregators(): Record<string, IBindingsAggregator> | undefined {
    if (!this.aggregatorCreators) {
      return;
    }
    const aggregators: Record<string, IBindingsAggregator> = {};
    for (const variable in this.aggregatorCreators) {
      aggregators[variable] = this.aggregatorCreators[variable]();
    }
    return aggregators;
  }

  private async mediateAggregators(): Promise<Record<string, IBindingsAggregator>> {
    const outputs = Object.fromEntries(await Promise.all(this.pattern.aggregates.map(
      async(aggregate): Promise<[string, IActorBindingsAggregatorFactoryOutput]> => [
        aggregate.variable.value,
        await this.mediatorBindingsAggregatorFactory.mediate({ expr: aggregate, context: this.context }),
      ],
    )));
    // TODO: in next major, remove this check, as aggregators can then always be created
    if (Object.values(outputs).every(output => output.createAggregator)) {
      this.aggregatorCreators = Object.fromEntries(Object.entries(outputs)
        .map(([ variable, output ]) => [ variable, output.createAggregator! ]));
    }
    return outputs;
  }

  private putBindings(group: IGroup, bindings: Bindings): Promise<void> | undefined {
    // Distinct handling is done in the aggregator.
    for (const variable in group.aggregators) {
      const aggregator = group.aggregators[variable];
      if (!aggregator.putBindingsSynchronously?.(bindings)) {
        const put = aggregator.putBindings(bindings);
        // Rejections are handled once all pending puts are awaited
        put.catch(() => {});
        this.pendingPuts.push(put);
      }
    }
    if (this.pendingPuts.length >= GroupsState.MAX_PENDING_PUTS) {
      return this.awaitPendingPuts();
    }
  }

  private async awaitPendingPuts(): Promise<void> {
    const pendingPuts = this.pendingPuts;
    this.pendingPuts = [];
    await Promise.all(pendingPuts);
  }

  private async rejectAfterResult(): Promise<never> {
    throw new Error('Calling any function after calling collectResult is invalid.');
  }

  /**
   * Collect the result of the final state. This returns a Bindings per group,
   * and a (possibly empty) Bindings in case no Bindings have been consumed yet.
   * You can only call this method once, after calling this method,
   * calling any function on this will result in an error being thrown.
   */
  public async collectResults(): Promise<Bindings[]> {
    if (this.resultHasBeenCalled) {
      return this.rejectAfterResult();
    }
    this.resultHasBeenCalled = true;
    await this.awaitPendingPuts();

    // Case: No Input
    // Some aggregators still define an output on the empty input
    // Result is a single Bindings
    if (this.groups.size === 0 && this.pattern.variables.length === 0) {
      this.groups.set('', { aggregators: await this.mediateAggregators(), bindings: this.bindingsFactory.bindings() });
    }

    const dataFactory: ComunicaDataFactory = this.context.getSafe(KeysInitQuery.dataFactory);
    return Promise.all([ ...this.groups.values() ].map(async({ bindings, aggregators }) => {
      // Merge grouping bindings and aggregator bindings
      for (const variable in aggregators) {
        // If the aggregate errored, the result will be undefined
        const value = await aggregators[variable].result();
        if (value) {
          bindings = bindings.set(dataFactory.variable(variable), value);
        }
      }
      return bindings;
    }));
  }
}
