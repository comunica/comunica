import type { BoundTermType, MetadataVariable } from '@comunica/types';

/**
 * The term types any variable can be bound to: the top of the lattice, what nothing is known about.
 */
export const ANY_TERM_TYPES: readonly BoundTermType[] = [ 'NamedNode', 'BlankNode', 'Literal', 'Quad', 'DefaultGraph' ];

/**
 * The term types a variable can be bound to.
 * @param variable The variable, undefined if it is not in scope.
 * @return Its term types, none if it is not in scope, as it is then never bound.
 */
export function termTypesOfVariable(variable: MetadataVariable | undefined): readonly BoundTermType[] {
  return variable ? variable.termTypes ?? ANY_TERM_TYPES : [];
}

/**
 * Whether the given term types include every term type.
 * @param termTypes The term types.
 * @return Whether they leave the term type unrestricted.
 */
export function admitsAnyTermType(termTypes: readonly BoundTermType[]): boolean {
  return ANY_TERM_TYPES.every(termType => termTypes.includes(termType));
}

/**
 * The term types all of the given ranges admit.
 * @param ranges The term types of each range.
 * @return Their intersection.
 */
export function intersectTermTypes(ranges: (readonly BoundTermType[])[]): BoundTermType[] {
  return ANY_TERM_TYPES.filter(termType => ranges.every(range => range.includes(termType)));
}

/**
 * The term types any of the given ranges admits.
 * @param ranges The term types of each range.
 * @return Their union.
 */
export function uniteTermTypes(ranges: (readonly BoundTermType[])[]): BoundTermType[] {
  return ANY_TERM_TYPES.filter(termType => ranges.some(range => range.includes(termType)));
}
