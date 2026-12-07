import type { IActorQueryOperationVariablesArgs } from '@comunica/bus-query-operation-variables';
import {
  ActorQueryOperationVariablesTyped,
  narrowVariable,
  termTypesOfPosition,
} from '@comunica/bus-query-operation-variables';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActionContext, MetadataVariable } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { forEachTermsNested } from 'rdf-terms';

/**
 * A comunica Pattern Query Operation Variables Actor.
 * Every variable of a pattern is certainly bound, to a term the positions it occurs in admit.
 */
// Components.js cannot relate the type of a pattern to that of an operation, so the pattern is cast below.
export class ActorQueryOperationVariablesPattern extends ActorQueryOperationVariablesTyped<Algebra.Operation> {
  public constructor(args: IActorQueryOperationVariablesArgs) {
    super(args, [ Algebra.Types.PATTERN ]);
  }

  protected async getVariables(operation: Algebra.Operation, context: IActionContext): Promise<MetadataVariable[]> {
    const rdfVariant = context.get(KeysInitQuery.rdfVariant);
    const variables = new Map<string, MetadataVariable>();
    // A term nested in a triple term is held to the position it has within that triple term.
    forEachTermsNested(<Algebra.Pattern> operation, (term, positions) => {
      if (term.termType === 'Variable') {
        const variable = variables.get(term.value) ?? { variable: term, canBeUndef: false };
        variables.set(term.value, narrowVariable(variable, termTypesOfPosition(positions.at(-1)!, rdfVariant)));
      }
    });
    return [ ...variables.values() ];
  }
}
