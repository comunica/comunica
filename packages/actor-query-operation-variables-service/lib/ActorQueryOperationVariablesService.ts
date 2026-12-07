import type { IActorQueryOperationVariablesTypedMediatedArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTypedMediated,
  indexVariables,
  narrowVariable,
} from '@comunica/bus-query-operation-variables';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';

/**
 * A comunica Service Query Operation Variables Actor.
 * A service binds what its input binds, and a variable service name to an IRI.
 */
export class ActorQueryOperationVariablesService extends ActorQueryOperationVariablesTypedMediated<Algebra.Service> {
  public constructor(args: IActorQueryOperationVariablesTypedMediatedArgs) {
    super(args, [ Algebra.Types.SERVICE ]);
  }

  protected async getVariables(operation: Algebra.Service, context: IActionContext): Promise<MetadataVariable[]> {
    const variables = indexVariables(await this.getInputVariables(operation.input, context));
    if (operation.name.termType === 'Variable') {
      const serviceNameVariable = variables.get(operation.name.value) ?? { variable: operation.name, canBeUndef: true };
      variables.set(operation.name.value, narrowVariable(serviceNameVariable, [ 'NamedNode' ]));
    }
    // A SILENT service that fails yields a single empty solution, so then no variable is certainly bound.
    return [ ...variables.values() ].map(variable => operation.silent ? { ...variable, canBeUndef: true } : variable);
  }
}
