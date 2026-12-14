import type {
  MediatorAnalyzeQueryOperation,
  OperationVariableNamesLookup,
} from '@comunica/bus-analyze-query-operation';
import {
  analyzeVariableNamesWithin,
  countEntriesPerVariableName,
  createSyntacticVariableNamesLookup,
} from '@comunica/bus-analyze-query-operation';
import type {
  IActionOptimizeQueryOperation,
  IActorOptimizeQueryOperationOutput,
  IActorOptimizeQueryOperationArgs,
} from '@comunica/bus-optimize-query-operation';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import { Algebra, algebraTransformer, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';

/**
 * An optimize actor that annotates unions with `orderUseful`.
 * This is a metadata entry that contains variable names that are common
 * among unions and their siblings within a join.
 */
export class ActorOptimizeQueryOperationAnnotateUnionOrder extends ActorOptimizeQueryOperation {
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorOptimizeQueryOperationAnnotateUnionOrderArgs) {
    super(args);
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    if (!algebraUtils.hasOperationType(action.operation, [ Algebra.Types.UNION ])) {
      return { operation: action.operation, context: action.context };
    }
    const operation = await algebraTransformer().transformNodeAsync(action.operation, {
      [Algebra.Types.JOIN]: {
        transform: async(join: Algebra.Join) => ActorOptimizeQueryOperationAnnotateUnionOrder
          .annotate(join, await analyzeVariableNamesWithin(this.mediatorAnalyzeQueryOperation, join, action.context)),
      },
    });
    return { operation, context: action.context };
  }

  /**
   * Annotate unions in joins.
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param join A join.
   * @param variableNamesOf Gives the variable names of each operation within the join.
   * @return The join with annotated inputs.
   */
  public static annotate(
    join: Algebra.Join,
    variableNamesOf: OperationVariableNamesLookup = createSyntacticVariableNamesLookup(),
  ): Algebra.Join {
    const entryCountPerVariableName = countEntriesPerVariableName(join.input.map(variableNamesOf));
    const input = join.input.map((operation) => {
      const shared = [ ...variableNamesOf(operation).possible ]
        .filter(name => entryCountPerVariableName.get(name)! > 1);
      return ActorOptimizeQueryOperationAnnotateUnionOrder.annotateOrderPreserving(operation, shared, variableNamesOf);
    });
    return { ...join, input };
  }

  /**
   * Annotate unions with variables that are useful for order-based joins.
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param operation An operation.
   * @param shared The names of the variables that the order of the output can be useful for.
   * @param variableNamesOf Gives the variable names of each operation within the given one.
   * @return The operation with annotated unions.
   */
  public static annotateOrderPreserving(
    operation: Algebra.Operation,
    shared: string[],
    variableNamesOf: OperationVariableNamesLookup = createSyntacticVariableNamesLookup(),
  ): Algebra.Operation {
    if (shared.length === 0) {
      return operation;
    }
    if (isKnownOperation(operation, Algebra.Types.UNION)) {
      const possibleNames = variableNamesOf(operation).possible;
      const orderUseful = shared.filter(variable => possibleNames.has(variable));
      if (orderUseful.length === 0) {
        return operation;
      }
      const annotated: Algebra.Union = {
        ...operation,
        input: operation.input
          .map(input => ActorOptimizeQueryOperationAnnotateUnionOrder
            .annotateOrderPreserving(input, orderUseful, variableNamesOf)),
        metadata: { ...operation.metadata, orderUseful },
      };
      return annotated;
    }
    if (isKnownOperation(operation, Algebra.Types.PROJECT)) {
      const projected = new Set(operation.variables.map(variable => variable.value));
      const project: Algebra.Project = {
        ...operation,
        input: ActorOptimizeQueryOperationAnnotateUnionOrder
          .annotateOrderPreserving(
            operation.input,
            shared.filter(variable => projected.has(variable)),
            variableNamesOf,
          ),
      };
      return project;
    }
    if (isKnownOperation(operation, Algebra.Types.FILTER) ||
      isKnownOperation(operation, Algebra.Types.EXTEND) ||
      isKnownOperation(operation, Algebra.Types.DISTINCT) ||
      isKnownOperation(operation, Algebra.Types.REDUCED) ||
      isKnownOperation(operation, Algebra.Types.SLICE)) {
      const wrapper: typeof operation = {
        ...operation,
        input: ActorOptimizeQueryOperationAnnotateUnionOrder
          .annotateOrderPreserving(operation.input, shared, variableNamesOf),
      };
      return wrapper;
    }
    return operation;
  }
}

export interface IActorOptimizeQueryOperationAnnotateUnionOrderArgs extends IActorOptimizeQueryOperationArgs {
  /**
   * The mediator over the analyze query operation bus, to analyze the variables of operations with.
   * Without it, the variables are taken from the syntax of operations.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
