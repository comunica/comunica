import type { MetadataVariable, TermTypeSet } from '@comunica/types';
import { TermTypeBit } from '@comunica/types';

/**
 * The term types any variable can be bound to: the top of the lattice, what nothing is known about.
 */
export const ANY_TERM_TYPES: TermTypeSet =
  TermTypeBit.NamedNode | TermTypeBit.BlankNode | TermTypeBit.Literal | TermTypeBit.Quad;

/**
 * The term types a variable can be bound to.
 * @param variable The variable, undefined if it is not in scope.
 * @return Its term types, none if it is not in scope, as it is then never bound.
 */
export function termTypesOfVariable(variable: MetadataVariable | undefined): TermTypeSet {
  return variable ? variable.termTypes ?? ANY_TERM_TYPES : 0;
}

/**
 * Whether some term types are a non-empty subset of the admitted ones.
 * @param termTypes The term types.
 * @param admitted The admitted term types.
 * @return Whether there is at least one term type, and every one is admitted.
 */
export function admitsOnly(termTypes: TermTypeSet, admitted: TermTypeSet): boolean {
  return termTypes !== 0 && (termTypes & ~admitted) === 0;
}
