import type {
  MediatorAnalyzeQueryOperation,
  OperationVariableNamesLookup,
} from '@comunica/bus-analyze-query-operation';
import { analyzeVariableNamesOf, seeJoinValues } from '@comunica/bus-analyze-query-operation';
import type {
  IActionOptimizeQueryOperation,
  IActorOptimizeQueryOperationOutput,
  IActorOptimizeQueryOperationArgs,
} from '@comunica/bus-optimize-query-operation';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { TestResult, IActorTest } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type { ComunicaDataFactory } from '@comunica/types';
import { Algebra, AlgebraFactory, algebraTransformer, algebraUtils } from '@comunica/utils-algebra';
import { getExpressionVariables, getOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';

/**
 * A comunica LeftJoin Expression Pushdown Optimize Query Operation Actor.
 */
export class ActorOptimizeQueryOperationLeftjoinExpressionPushdown extends ActorOptimizeQueryOperation {
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorOptimizeQueryOperationLeftjoinExpressionPushdownArgs) {
    super(args);
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    if (!algebraUtils.hasOperationType(action.operation, [ Algebra.Types.LEFT_JOIN ])) {
      return { operation: action.operation, context: action.context };
    }
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    let operation: Algebra.Operation = action.operation;

    // eslint-disable-next-line ts/no-this-alias
    const self = this;
    // TODO: pass algebraFactory when traqula supports this.
    operation = await algebraTransformer().transformNodeAsync(operation, {
      [Algebra.Types.LEFT_JOIN]: {
        transform: async(op: Algebra.LeftJoin) => {
          // Try to push the expression to the right if the right-hand values of its variables are those it sees:
          // each variable the left-hand side may bind is bound by the right-hand side in every solution.
          if (op.expression) {
            const expressionVariableNames = getExpressionVariables(op.expression).map(({ value }) => value);
            const variableNamesOf = await analyzeVariableNamesOf(
              this.mediatorAnalyzeQueryOperation,
              op.input,
              action.context,
            );
            const namesRight = variableNamesOf(op.input[1]).possible;
            if (seeJoinValues(op.input.map(variableNamesOf), expressionVariableNames)[1] &&
              expressionVariableNames.some(name => namesRight.has(name))) {
              self.logDebug(action.context, `Pushed down optional expression to right-hand operator`);
              // Mark as left join filter, so that bind-joins remain possible.
              // This is safe, as the expression sees the same values on the right-hand side alone.
              const filter = algebraUtils.withMetadata(algebraFactory.createFilter(op.input[1], op.expression));
              filter.metadata.isHoistedLeftJoinFilter = true;
              return algebraFactory.createLeftJoin(op.input[0], filter);
            }
          }

          return op;
        },
      },
      [Algebra.Types.FILTER]: {
        transform: async(filter: Algebra.Filter) => {
          // A filter that needs a variable only the right-hand side binds drops the solutions without a match,
          // so the left join is an inner join, which can be reordered and bound into
          if (!algebraUtils.isKnownOperation(filter.input, Algebra.Types.LEFT_JOIN) ||
            getOperationSource(filter.input)) {
            return filter;
          }
          const leftJoin = filter.input;
          const variableNamesOf = await analyzeVariableNamesOf(
            this.mediatorAnalyzeQueryOperation,
            [ filter, leftJoin, leftJoin.input[0] ],
            action.context,
          );
          if (!ActorOptimizeQueryOperationLeftjoinExpressionPushdown
            .requiresRightVariable(filter, leftJoin, variableNamesOf)) {
            return filter;
          }
          self.logDebug(action.context, `Rewrote optional to inner join, as a filter needs a right-hand variable`);
          // A filter hoisted out of the left join expression is no longer one, as the right-hand side is now joined
          const [ left, right ] = leftJoin.input;
          const join = algebraFactory.createJoin([
            left,
            algebraUtils.isKnownOperation(right, Algebra.Types.FILTER) && right.metadata?.isHoistedLeftJoinFilter ?
              algebraFactory.createFilter(right.input, right.expression) :
              right,
          ], false);
          return algebraUtils.copyMetadata(algebraFactory.createFilter(
            leftJoin.expression ? algebraFactory.createFilter(join, leftJoin.expression) : join,
            filter.expression,
          ), filter);
        },
      },
    });

    return { operation, context: action.context };
  }

  /**
   * Check if a filter over a left join needs a variable bound that only the right-hand side of the left join binds.
   * @param filter A filter over the left join.
   * @param leftJoin The left join.
   * @param variableNamesOf Gives the variable names of the filter, the left join, and its left-hand side.
   * @return If the filter drops each solution without a match on the right-hand side.
   */
  public static requiresRightVariable(
    filter: Algebra.Filter,
    leftJoin: Algebra.LeftJoin,
    variableNamesOf: OperationVariableNamesLookup,
  ): boolean {
    const leftJoinCertain = variableNamesOf(leftJoin).certain;
    const leftPossible = variableNamesOf(leftJoin.input[0]).possible;
    return [ ...variableNamesOf(filter).certain ].some(name => !leftJoinCertain.has(name) && !leftPossible.has(name));
  }

  /**
   * Check if there is an overlap between the two given lists of variables.
   * @deprecated Variables are now compared by name, through the variables analysis.
   * TODO(next major): remove.
   * @param varsA A list of variables.
   * @param varsB A list of variables.
   */
  public variablesIntersect(varsA: RDF.Variable[], varsB: RDF.Variable[]): boolean {
    return varsA.some(varA => varsB.some(varB => varA.equals(varB)));
  }
}

export interface IActorOptimizeQueryOperationLeftjoinExpressionPushdownArgs extends IActorOptimizeQueryOperationArgs {
  /**
   * The mediator over the analyze query operation bus, to analyze the variables of operations with.
   * Without it, the variables are taken from the syntax of operations.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
