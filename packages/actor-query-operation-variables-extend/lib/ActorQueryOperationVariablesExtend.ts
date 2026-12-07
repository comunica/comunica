import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  ExpressionAnalysis,
  withTermTypes,
} from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Extend Query Operation Variables Actor.
 * The target is certainly bound where its expression certainly evaluates, to the term types the expression yields.
 */
export class ActorQueryOperationVariablesExtend extends ActorQueryOperationVariablesTypedMediated<Algebra.Extend> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.EXTEND ]);
  }

  protected async getVariables(operation: Algebra.Extend, context: IActionContext): Promise<MetadataVariable[]> {
    const inputVariables = await this.getInputVariables(operation.input, context);
    const expressionAnalysis = new ExpressionAnalysis(inputVariables, context);
    // Binding a variable the input binds already is an error, so the target is never one of the input.
    return [
      ...inputVariables.filter(variable => !variable.variable.equals(operation.variable)),
      withTermTypes(
        { variable: operation.variable, canBeUndef: !expressionAnalysis.certainlyEvaluates(operation.expression) },
        expressionAnalysis.termTypesOf(operation.expression),
      ),
    ];
  }
}
