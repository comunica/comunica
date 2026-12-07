import type { IActorQueryOperationVariablesArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTyped,
  uniteTermTypes,
  withTermTypes,
} from '@comunica/bus-query-operation-variables';
import type { MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Values Query Operation Variables Actor.
 * A column is certainly bound where every row has a value for it, and to the term types of those values.
 */
export class ActorQueryOperationVariablesValues extends ActorQueryOperationVariablesTyped<Algebra.Values> {
  public constructor(args: IActorQueryOperationVariablesArgs) {
    super(args, [ Algebra.Types.VALUES ]);
  }

  protected async getVariables(operation: Algebra.Values): Promise<MetadataVariable[]> {
    return operation.variables.map((variable) => {
      const values = operation.bindings
        .flatMap(binding => variable.value in binding ? [ binding[variable.value] ] : []);
      return withTermTypes(
        { variable, canBeUndef: values.length < operation.bindings.length },
        uniteTermTypes(values.map(value => [ value.termType ])),
      );
    });
  }
}
