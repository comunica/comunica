import type {
  MediatorExpressionEvaluatorFactory,
} from '@comunica/bus-expression-evaluator-factory';
import type { IAction, IActorArgs, IActorOutput, IActorTest, Mediate } from '@comunica/core';
import { Actor } from '@comunica/core';
import type { IBindingsAggregator as IBindingsAggregatorType } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica actor for creating Binding-Aggregator-factories.
 *
 * Actor types:
 * * Input:  IActionBindingsAggregatorFactory:      A SPARQL expression and a factory for an expression evaluator.
 * * Test:   <none>
 * * Output: IActorBindingsAggregatorFactoryOutput: An aggregator of RDF bindings.
 *
 * @see IActionBindingsAggregatorFactory
 * @see IActorBindingsAggregatorFactoryOutput
 */
export abstract class ActorBindingsAggregatorFactory<TS = undefined> extends Actor<
IActionBindingsAggregatorFactory,
IActorTest,
IActorBindingsAggregatorFactoryOutput,
TS
> {
  protected readonly mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  /* eslint-disable max-len */
  /**
   * @param args -
   *  \ @defaultNested {<default_bus> a <cc:components/Bus.jsonld#Bus>} bus
   *  \ @defaultNested {Creation of Aggregator failed: none of the configured actors were able to handle ${action.expr.aggregator}} busFailMessage
   */
  /* eslint-enable max-len */
  protected constructor(args: IActorBindingsAggregatorFactoryArgs<TS>) {
    super(args);
    this.mediatorExpressionEvaluatorFactory = args.mediatorExpressionEvaluatorFactory;
  }

  /**
   * Create an output for an aggregate.
   * @param createAggregator A function that creates a new aggregator for this aggregate.
   */
  protected createOutput(createAggregator: () => IBindingsAggregatorType): IActorBindingsAggregatorFactoryOutput {
    return Object.assign(createAggregator(), { createAggregator });
  }
}

export interface IActionBindingsAggregatorFactory extends IAction {
  /**
   * The aggregate to create an aggregator for.
   * Can also be an extension aggregate ({@link Algebra.BoundNamedAggregate}).
   * TODO(next major): include Algebra.BoundNamedAggregate in the type.
   */
  expr: Algebra.AggregateExpression;
}

/**
 * An aggregator of RDF bindings.
 * Defined in `@comunica/types`, and exposed here for backwards compatibility.
 * @deprecated use export from `@comunica/types` instead.
 */
// TODO (next major): remove
export type IBindingsAggregator = IBindingsAggregatorType;

export interface IActorBindingsAggregatorFactoryOutput extends IActorOutput, IBindingsAggregator {
  // TODO: in next major, make mandatory, and no longer extend from IBindingsAggregator.
  /**
   * Create a new aggregator for the same aggregate.
   * If this is not present, the bus must be called for each aggregator.
   */
  createAggregator?: () => IBindingsAggregator;
}

export interface IActorBindingsAggregatorFactoryArgs<TS = undefined> extends IActorArgs<
IActionBindingsAggregatorFactory,
IActorTest,
IActorBindingsAggregatorFactoryOutput,
TS
> {
  mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
}

export type MediatorBindingsAggregatorFactory = Mediate<
IActionBindingsAggregatorFactory,
IActorBindingsAggregatorFactoryOutput
>;
