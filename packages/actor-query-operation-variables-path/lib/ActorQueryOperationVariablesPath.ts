import type { IActorQueryOperationVariablesArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTyped,
  narrowVariable,
  termTypesOfPosition,
} from '@comunica/bus-query-operation-variables';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra, algebraUtils } from '@comunica/utils-algebra';

/**
 * A comunica Path Query Operation Variables Actor.
 * A path certainly binds its variables, but only says which term types its graph holds:
 * `?literal ^ex:p ?s` starts at a literal, and a zero-length path returns whatever the other side holds.
 */
export class ActorQueryOperationVariablesPath extends ActorQueryOperationVariablesTyped<Algebra.Path> {
  public constructor(args: IActorQueryOperationVariablesArgs) {
    super(args, [ Algebra.Types.PATH ]);
  }

  protected async getVariables(operation: Algebra.Path, context: IActionContext): Promise<MetadataVariable[]> {
    const graphTermTypes = termTypesOfPosition('graph', context.get(KeysInitQuery.rdfVariant));
    return algebraUtils.inScopeVariables(operation).map((variable) => {
      const certainlyBound = { variable, canBeUndef: false };
      return variable.equals(operation.graph) ? narrowVariable(certainlyBound, graphTermTypes) : certainlyBound;
    });
  }
}
