import { analyzeVariableNamesWithin } from '@comunica/bus-analyze-query-operation';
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
import { getExpressionVariables } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';

/**
 * A comunica LeftJoin Expression Pushdown Optimize Query Operation Actor.
 */
export class ActorOptimizeQueryOperationLeftjoinExpressionPushdown extends ActorOptimizeQueryOperation {
  public constructor(args: IActorOptimizeQueryOperationArgs) {
    super(args);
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
          // Try to push the expression to the right if it exclusively overlaps with that one.
          if (op.expression) {
            const variablesExpression = getExpressionVariables(op.expression);
            const variableNamesOf = await analyzeVariableNamesWithin(op, action.context);
            const namesLeft = variableNamesOf(op.input[0]).possible;
            const namesRight = variableNamesOf(op.input[1]).possible;
            const intersectLeft = variablesExpression.some(variable => namesLeft.has(variable.value));
            const intersectRight = variablesExpression.some(variable => namesRight.has(variable.value));
            if (!intersectLeft && intersectRight) {
              self.logDebug(action.context, `Pushed down optional expression to right-hand operator`);
              // Mark as left join filter, so that bind-joins remain possible.
              // This is safe, as the expression does not use any left-hand variables.
              const filter = algebraUtils.withMetadata(algebraFactory.createFilter(op.input[1], op.expression));
              filter.metadata.isHoistedLeftJoinFilter = true;
              return algebraFactory.createLeftJoin(op.input[0], filter);
            }
          }

          return op;
        },
      },
    });

    return { operation, context: action.context };
  }

  /**
   * Check if there is an overlap between the two given lists of variables.
   * @param varsA A list of variables.
   * @param varsB A list of variables.
   */
  public variablesIntersect(varsA: RDF.Variable[], varsB: RDF.Variable[]): boolean {
    return varsA.some(varA => varsB.some(varB => varA.equals(varB)));
  }
}
