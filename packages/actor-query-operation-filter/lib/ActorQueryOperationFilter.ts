import type { MediatorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperationTypedMediated } from '@comunica/bus-query-operation';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type {
  Bindings,
  BindingsStream,
  IActionContext,
  IQueryOperationResult,
  MetadataBindings,
} from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { bindingsToString } from '@comunica/utils-bindings-factory';
import { isExpressionError } from '@comunica/utils-expression-evaluator';
import { setCardinalityType } from '@comunica/utils-metadata';
import { getExpressionBoundVariables, getSafeBindings, validateQueryOutput } from '@comunica/utils-query-operation';
import { ExistenceIndex } from './ExistenceIndex';

/**
 * A comunica Filter Sparqlee Query Operation Actor.
 */
export class ActorQueryOperationFilter extends ActorQueryOperationTypedMediated<Algebra.Filter> {
  /**
   * The number of bindings for which EXISTS expressions are evaluated before considering to index their pattern.
   */
  public static readonly INDEX_EXISTENCE_AFTER = 100;

  private readonly mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;

  public constructor(args: IActorQueryOperationFilterSparqleeArgs) {
    super(args, Algebra.Types.FILTER);
    this.mediatorExpressionEvaluatorFactory = args.mediatorExpressionEvaluatorFactory;
  }

  public async testOperation(): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async runOperation(operation: Algebra.Filter, context: IActionContext):
  Promise<IQueryOperationResult> {
    const outputRaw = await this.mediatorQueryOperation.mediate({ operation: operation.input, context });
    const output = getSafeBindings(outputRaw);
    validateQueryOutput(output, 'bindings');

    const evaluator = await this.mediatorExpressionEvaluatorFactory
      .mediate({ algExpr: operation.expression, context });

    const handleError = (error: unknown, item: Bindings, stream: BindingsStream): void => {
      // We ignore all Expression errors.
      // Other errors (likely programming mistakes) are still propagated.
      //
      // > Specifically, FILTERs eliminate any solutions that,
      // > when substituted into the expression, either result in
      // > an effective boolean value of false or produce an error.
      // > ...
      // > These errors have no effect outside of FILTER evaluation.
      // https://www.w3.org/TR/sparql11-query/#expressions
      if (isExpressionError(<Error> error)) {
        // In many cases, this is a user error, where the user should manually cast the variable to a string.
        // In order to help users debug this, we should report these errors via the logger as warnings.
        this.logWarn(context, 'Error occurred while filtering.', () => ({ error, bindings: bindingsToString(item) }));
      } else {
        stream.emit('error', error);
      }
    };

    const boundVariables = getExpressionBoundVariables(operation.expression);
    const metadata = async(): Promise<MetadataBindings> => {
      const metadataInput = setCardinalityType(await output.metadata(), 'estimate');
      return {
        ...metadataInput,
        variables: metadataInput.variables.map(variable => ({
          ...variable,
          canBeUndef: variable.canBeUndef && !boundVariables.some(bound => bound.equals(variable.variable)),
        })),
      };
    };

    // Expressions of which all functions are synchronous are evaluated without promises per bindings
    const { evaluateAsEBVSynchronously } = evaluator;
    if (evaluateAsEBVSynchronously) {
      const bindingsStream: BindingsStream = output.bindingsStream.filter((item) => {
        try {
          return evaluateAsEBVSynchronously(item);
        } catch (error: unknown) {
          handleError(error, item, bindingsStream);
          return false;
        }
      });
      return { type: 'bindings', bindingsStream, metadata };
    }

    let evaluations = 0;
    let existenceIndex: ExistenceIndex | undefined;
    const transform = async(item: Bindings, next: any, push: (bindings: Bindings) => void): Promise<void> => {
      try {
        // Creating an index delays the next results, so it is only worth it if many bindings are consumed
        if (++evaluations === ActorQueryOperationFilter.INDEX_EXISTENCE_AFTER) {
          existenceIndex = await ExistenceIndex
            .create(operation.expression, output, this.mediatorQueryOperation, context);
        }
        const result = existenceIndex ? existenceIndex.evaluate(item) : await evaluator.evaluateAsEBV(item);
        if (result) {
          push(item);
        }
      } catch (error: unknown) {
        handleError(error, item, bindingsStream);
      }
      next();
    };

    // eslint-disable-next-line ts/no-misused-promises
    const bindingsStream = output.bindingsStream.transform<Bindings>({ transform, autoStart: false });
    return {
      type: 'bindings',
      bindingsStream,
      metadata,
    };
  }
}

export interface IActorQueryOperationFilterSparqleeArgs extends IActorQueryOperationTypedMediatedArgs {
  mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
}
