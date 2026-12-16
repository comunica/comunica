import type { MediatorAnalyzeQueryOperation } from '@comunica/bus-analyze-query-operation';
import { tightenOutputVariables } from '@comunica/bus-analyze-query-operation';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import {
  ActorQueryOperationTypedMediated,
} from '@comunica/bus-query-operation';
import type { MediatorRdfJoin } from '@comunica/bus-rdf-join';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type { IActionContext, IQueryOperationResult, IJoinEntry } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { getSafeBindings } from '@comunica/utils-query-operation';

/**
 * A comunica Minus Query Operation Actor.
 */
export class ActorQueryOperationMinus extends ActorQueryOperationTypedMediated<Algebra.Minus> {
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
  public readonly mediatorJoin: MediatorRdfJoin;

  public constructor(args: IActorQueryOperationMinusArgs) {
    super(args, Algebra.Types.MINUS);
    this.mediatorJoin = args.mediatorJoin;
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async testOperation(_operation: Algebra.Minus, _context: IActionContext): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async runOperation(
    operationOriginal: Algebra.Minus,
    context: IActionContext,
  ): Promise<IQueryOperationResult> {
    // Propagate information about GRAPH ?g existing outside the MINUS scope to the join actor.
    const graphVariableFromParentScope = operationOriginal.graphScopeVar;

    const entries: IJoinEntry[] = (await Promise.all(operationOriginal.input
      .map(async subOperation => ({
        output: await this.mediatorQueryOperation.mediate({ operation: subOperation, context }),
        operation: subOperation,
      }))))
      .map(({ output, operation }) => ({
        output: getSafeBindings(output),
        operation,
      }));

    const output = await this.mediatorJoin.mediate({ type: 'minus', entries, context, graphVariableFromParentScope });
    tightenOutputVariables(this.mediatorAnalyzeQueryOperation, output, operationOriginal, context, entries);
    return output;
  }
}

export interface IActorQueryOperationMinusArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * A mediator for joining Bindings streams
   */
  mediatorJoin: MediatorRdfJoin;
  /**
   * The mediator over the analyze query operation bus, to tighten the variables of the output with,
   * analyzing the operation from the variables of its inputs. Without it, the output keeps its runtime variables.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
