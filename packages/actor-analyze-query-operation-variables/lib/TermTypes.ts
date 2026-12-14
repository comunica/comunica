import type { MetadataVariable, TermTypeSet } from '@comunica/types';
import { ANY_TERM_TYPES, TermTypeBit } from '@comunica/types';
import type * as RDF from '@rdfjs/types';

/**
 * The term types a variable can be bound to.
 * @param variable The variable, undefined if it is not in scope.
 * @return Its term types, none if it is not in scope, as it is then never bound.
 */
export function termTypesOfVariable(variable: MetadataVariable | undefined): TermTypeSet {
  return variable ? variable.termTypes ?? ANY_TERM_TYPES : 0;
}

/**
 * The term type of a term, as a set.
 * @param term The term.
 * @return Its term type, none for a variable or the default graph, as no variable is bound to those.
 */
export function termTypeOfTerm(term: RDF.Term): TermTypeSet {
  return term.termType === 'Variable' || term.termType === 'DefaultGraph' ? 0 : TermTypeBit[term.termType];
}

/**
 * The term types any of the given items has.
 * @param items The items.
 * @param termTypesOf The term types of an item.
 * @return The union of their term types.
 */
export function uniteTermTypes<T>(items: readonly T[], termTypesOf: (item: T) => TermTypeSet): TermTypeSet {
  let termTypes = 0;
  for (const item of items) {
    termTypes |= termTypesOf(item);
  }
  return termTypes;
}

/**
 * The term types all of the given items have.
 * @param items The items.
 * @param termTypesOf The term types of an item.
 * @return The intersection of their term types.
 */
export function intersectTermTypes<T>(items: readonly T[], termTypesOf: (item: T) => TermTypeSet): TermTypeSet {
  let termTypes = ANY_TERM_TYPES;
  for (const item of items) {
    termTypes &= termTypesOf(item);
  }
  return termTypes;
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
