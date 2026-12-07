import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  ExpressionAnalysis,
  narrowVariable,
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
    const expressions = new ExpressionAnalysis(inputVariables, context);
    // Binding a variable the input binds already is an error, so the target is never one of the input.
    return [
      ...inputVariables.filter(variable => !variable.variable.equals(operation.variable)),
      narrowVariable(
        { variable: operation.variable, canBeUndef: !expressions.certainlyEvaluates(operation.expression) },
        expressions.termTypesOf(operation.expression),
      ),
    ];
  }
}
