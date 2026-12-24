import type { MediatorBindingsAggregatorFactory } from '@comunica/bus-bindings-aggregator-factory';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperationTypedMediated } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type {
  BindingsStream,
  ComunicaDataFactory,
  IActionContext,
  IQueryOperationResult,
  MetadataVariable,
} from '@comunica/types';
import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { ClosableTransformIterator } from '@comunica/utils-iterator';
import { dropOrder } from '@comunica/utils-metadata';
import { getGroupOutputCardinality, getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { GroupsState } from './GroupsState';

/**
 * A comunica Group Query Operation Actor.
 */
export class ActorQueryOperationGroup extends ActorQueryOperationTypedMediated<Algebra.Group> {
  public readonly mediatorMergeBindingsContext: MediatorMergeBindingsContext;
  private readonly mediatorBindingsAggregatorFactory: MediatorBindingsAggregatorFactory;

  public constructor(args: IActorQueryOperationGroupArgs) {
    super(args, Algebra.Types.GROUP);
    this.mediatorMergeBindingsContext = args.mediatorMergeBindingsContext;
    this.mediatorBindingsAggregatorFactory = args.mediatorBindingsAggregatorFactory;
  }

  public async testOperation(): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  /**
   * Check if the given group operation only counts all bindings of its input, without grouping.
   * @param operation A group operation.
   * @param inputVariables The variables of the input. If given, counting the bindings of a variable is considered
   * to count all bindings if this variable is always bound.
   */
  public static isCountAll(operation: Algebra.Group, inputVariables?: MetadataVariable[]): boolean {
    if (operation.variables.length > 0 || operation.aggregates.length !== 1) {
      return false;
    }
    const { aggregator, distinct, expression } = operation.aggregates[0];
    return aggregator === 'count' && !distinct &&
      (isKnownSubType(expression, Algebra.ExpressionTypes.WILDCARD) ||
        (isKnownSubType(expression, Algebra.ExpressionTypes.TERM) && Boolean(inputVariables
          ?.some(({ variable, canBeUndef }) => !canBeUndef && variable.equals(expression.term)))));
  }

  public async runOperation(operation: Algebra.Group, context: IActionContext):
  Promise<IQueryOperationResult> {
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const bindingsFactory = await BindingsFactory.create(this.mediatorMergeBindingsContext, context, dataFactory);

    // Get result stream for the input query
    const { input, aggregates } = operation;
    const outputRaw = await this.mediatorQueryOperation.mediate({
      operation: input,
      context: context.delete(KeysQueryOperation.limitIndicator)
        .set(KeysQueryOperation.exactCardinalityIndicator, ActorQueryOperationGroup.isCountAll(operation)),
    });
    const output = getSafeBindings(outputRaw);

    // The variables in scope are the variables on which we group, i.e. pattern.variables.
    // For 'GROUP BY ?x, ?z', this is [?x, ?z], for 'GROUP by expr(?x) as ?e' this is [?e].
    // But also in scope are the variables defined by the aggregations, since GROUP has to handle this.
    const aggregateVariables: MetadataVariable[] = aggregates.map(aggregate => ({
      variable: aggregate.variable,
      canBeUndef: ActorQueryOperationGroup.canAggregateBeUndef(aggregate),
    }));

    const metadataInner = await output.metadata();

    // If a count of all bindings without grouping was requested,
    // we use the metadata's cardinality if it is exact, which is much cheaper.
    if (metadataInner.cardinality.type === 'exact' &&
      ActorQueryOperationGroup.isCountAll(operation, metadataInner.variables)) {
      output.bindingsStream.destroy();
      const count = dataFactory.literal(
        String(metadataInner.cardinality.value),
        dataFactory.namedNode('http://www.w3.org/2001/XMLSchema#integer'),
      );
      return {
        type: 'bindings',
        bindingsStream: new ArrayIterator<RDF.Bindings>(
          [ bindingsFactory.bindings([[ aggregates[0].variable, count ]]) ],
          { autoStart: false },
        ),
        metadata: async() => ({
          ...dropOrder(metadataInner),
          cardinality: { type: 'exact', value: 1 },
          variables: aggregateVariables,
        }),
      };
    }

    const bindingsStream = new ClosableTransformIterator(async() => {
      const groups = new GroupsState(
        operation,
        this.mediatorBindingsAggregatorFactory,
        context,
        bindingsFactory,
      );
      await ActorQueryOperationGroup.consumeStream(output.bindingsStream, groups);
      return new ArrayIterator(await groups.collectResults(), { autoStart: false });
    }, {
      autoStart: false,
      onClose: () => output.bindingsStream.destroy(),
    });

    return {
      type: 'bindings',
      bindingsStream,
      // Groups are not emitted in the order of the input, and aggregates may reuse its variable names
      metadata: async() => {
        const inputMetadata = await output.metadata();
        // Grouping variables keep the undef-ness of the input.
        const variables: MetadataVariable[] = [
          ...operation.variables.map(variable => ({
            variable,
            canBeUndef: inputMetadata.variables
              .find(inputVariable => inputVariable.variable.equals(variable))?.canBeUndef ?? true,
          })),
          ...aggregateVariables,
        ];
        return {
          ...dropOrder(inputMetadata),
          cardinality: getGroupOutputCardinality(operation, inputMetadata.cardinality),
          variables,
        };
      },
    };
  }

  /**
   * Consume all bindings of a stream, without reading more bindings while the groups can not accept them.
   * @param bindingsStream The stream to consume.
   * @param groups The groups that consume the bindings.
   * @return A promise that resolves when the stream has ended, and rejects if the stream or a group errors.
   */
  protected static consumeStream(bindingsStream: BindingsStream, groups: GroupsState): Promise<void> {
    return new Promise((resolve, reject) => {
      let readable = false;
      let consuming = false;
      const consume = async(): Promise<void> => {
        consuming = true;
        while (readable) {
          readable = false;
          let bindings = bindingsStream.read();
          while (bindings !== null) {
            const waiting = groups.consumeBindings(bindings);
            // Awaiting only when needed avoids a promise for every bindings object
            if (waiting) {
              await waiting;
            }
            bindings = bindingsStream.read();
          }
        }
        consuming = false;
        if (bindingsStream.done) {
          resolve();
        }
      };
      const onReadable = (): void => {
        readable = true;
        if (!consuming) {
          consume().catch(reject);
        }
      };
      bindingsStream.on('error', reject);
      bindingsStream.on('end', onReadable);
      bindingsStream.on('readable', onReadable);
      onReadable();
    });
  }

  /**
   * Determine if an aggregate may leave its variable unbound, which happens when it errors or has no value for an
   * empty group.
   * @param aggregate An aggregate of the group operation.
   * @return False for COUNT over a wildcard or a term, which can not error and count to 0 on empty groups,
   * true otherwise.
   */
  public static canAggregateBeUndef(aggregate: Algebra.BoundAggregate): boolean {
    if (aggregate.aggregator !== 'count') {
      return true;
    }
    const { subType } = aggregate.expression;
    return subType !== Algebra.ExpressionTypes.WILDCARD && subType !== Algebra.ExpressionTypes.TERM;
  }
}

export interface IActorQueryOperationGroupArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * A mediator for creating binding context merge handlers
   */
  mediatorMergeBindingsContext: MediatorMergeBindingsContext;
  mediatorBindingsAggregatorFactory: MediatorBindingsAggregatorFactory;
}
