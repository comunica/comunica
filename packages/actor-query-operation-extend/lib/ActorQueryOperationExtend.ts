import type { MediatorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperationTypedMediated } from '@comunica/bus-query-operation';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type {
  Bindings,
  IActionContext,
  IQueryOperationResult,
  IQueryOperationResultBindings,
  MetadataVariable,
} from '@comunica/types';
import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import { bindingsToString } from '@comunica/utils-bindings-factory';
import type { ExpressionError } from '@comunica/utils-expression-evaluator';
import { isExpressionError } from '@comunica/utils-expression-evaluator';
import { getSafeBindings } from '@comunica/utils-query-operation';

/**
 * A comunica Extend Query Operation Actor.
 *
 * See https://www.w3.org/TR/sparql11-query/#sparqlAlgebra;
 */
export class ActorQueryOperationExtend extends ActorQueryOperationTypedMediated<Algebra.Extend> {
  private readonly mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;

  public constructor(args: IActorQueryOperationExtendArgs) {
    super(args, Algebra.Types.EXTEND);
    this.mediatorExpressionEvaluatorFactory = args.mediatorExpressionEvaluatorFactory;
  }

  public async testOperation(): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async runOperation(operation: Algebra.Extend, context: IActionContext):
  Promise<IQueryOperationResult> {
    const { expression, input, variable } = operation;

    const output: IQueryOperationResultBindings = getSafeBindings(
      await this.mediatorQueryOperation.mediate({ operation: input, context }),
    );

    // Throw if the variable has already been bound
    if ((await output.metadata()).variables.some(innerVariable => innerVariable.variable.equals(variable))) {
      throw new Error(`Illegal binding to variable '${variable.value}' that has already been bound`);
    }

    const evaluator = await this.mediatorExpressionEvaluatorFactory
      .mediate({ algExpr: expression, context });

    // Transform the stream by extending each Bindings with the expression result
    const transform = async(bindings: Bindings, next: any, push: (pusbBindings: Bindings) => void): Promise<void> => {
      try {
        const result = await evaluator.evaluate(bindings);
        // Extend operation is undefined when the key already exists
        // We just override it here.
        const extended = bindings.set(variable, result);
        push(extended);
      } catch (error: unknown) {
        if (isExpressionError(<Error> error)) {
          // Errors silently don't actually extend according to the spec
          push(bindings);
          // But let's warn anyway
          this.logWarn(
            context,
            `Expression error for extend operation (${(<ExpressionError> error).message})`,
            () => ({ bindings: bindingsToString(bindings) }),
          );
        } else {
          bindingsStream.emit('error', error);
        }
      }
      next();
    };

    // eslint-disable-next-line ts/no-misused-promises
    const bindingsStream = output.bindingsStream.transform<Bindings>({ autoStart: false, transform });
    return {
      type: 'bindings',
      bindingsStream,
      async metadata() {
        const outputMetadata = await output.metadata();
        const canBeUndef = ActorQueryOperationExtend.canExpressionBeUndef(expression, outputMetadata.variables);
        return { ...outputMetadata, variables: [ ...outputMetadata.variables, { variable, canBeUndef }]};
      },
    };
  }

  /**
   * Determine if evaluating the given expression may error, which leaves the extended variable unbound.
   * @param expression The expression whose result is bound by the extend operation.
   * @param inputVariables The variables of the extend operation's input.
   * @return False for constant non-quoted terms and for input variables that are always bound, true otherwise.
   */
  public static canExpressionBeUndef(expression: Algebra.Expression, inputVariables: MetadataVariable[]): boolean {
    if (!isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
      return true;
    }
    const { term } = expression;
    if (term.termType === 'Variable') {
      return inputVariables.find(inputVariable => inputVariable.variable.equals(term))?.canBeUndef ?? true;
    }
    // Quoted triples may contain variables, whose evaluation can fail.
    return term.termType === 'Quad';
  }
}

export interface IActorQueryOperationExtendArgs extends IActorQueryOperationTypedMediatedArgs {
  mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
}
