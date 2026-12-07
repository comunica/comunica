import type { MetadataVariable, RdfVariant } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import type { QuadTermName } from 'rdf-terms';

/**
 * A type of RDF term, as a variable can be bound to.
 */
export type TermType = RDF.Term['termType'];

/**
 * The term types any variable can be bound to: the top of the lattice, what nothing is known about.
 */
export const ANY_TERM_TYPES: readonly TermType[] = [ 'NamedNode', 'BlankNode', 'Literal', 'Quad' ];

/**
 * The term types a resource, such as a graph name, can be.
 */
export const RESOURCE_TERM_TYPES: readonly TermType[] = [ 'NamedNode', 'BlankNode' ];

/**
 * The positions of a triple, in the order a triple term holds its components.
 */
export const TRIPLE_POSITIONS = <const> [ 'subject', 'predicate', 'object' ];

/**
 * The term types a variable can be bound to.
 * @param variable The variable, undefined if it is not in scope.
 * @return Its term types, none if it is not in scope, as it is then never bound.
 */
export function termTypesOf(variable: MetadataVariable | undefined): readonly TermType[] {
  return variable ? variable.termTypes ?? ANY_TERM_TYPES : [];
}

/**
 * The term types all of the given ranges admit.
 * @param ranges The term types of each range.
 * @return Their intersection.
 */
export function intersectTermTypes(ranges: (readonly TermType[])[]): TermType[] {
  return ANY_TERM_TYPES.filter(termType => ranges.every(range => range.includes(termType)));
}

/**
 * The term types any of the given ranges admits.
 * @param ranges The term types of each range.
 * @return Their union.
 */
export function uniteTermTypes(ranges: (readonly TermType[])[]): TermType[] {
  return ANY_TERM_TYPES.filter(termType => ranges.some(range => range.includes(termType)));
}

/**
 * The term types a position of a quad admits in the given RDF variant.
 * @param position The quad position.
 * @param rdfVariant The RDF variant, plain RDF if undefined.
 * @return The term types the position admits.
 */
export function termTypesOfPosition(position: QuadTermName, rdfVariant: RdfVariant | undefined): readonly TermType[] {
  if (rdfVariant === 'generalizedRdf' || position === 'object') {
    return ANY_TERM_TYPES;
  }
  if (position === 'predicate') {
    return [ 'NamedNode' ];
  }
  return position === 'subject' && rdfVariant === 'symmetricRdf' ? ANY_TERM_TYPES : RESOURCE_TERM_TYPES;
}
