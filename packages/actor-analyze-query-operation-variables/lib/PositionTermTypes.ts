import { ANY_TERM_TYPES } from '@comunica/bus-analyze-query-operation';
import type { BoundTermType, RdfVariant } from '@comunica/types';
import type { QuadTermName } from 'rdf-terms';

/**
 * The term types a resource, such as a graph name, can be.
 */
export const RESOURCE_TERM_TYPES: readonly BoundTermType[] = [ 'NamedNode', 'BlankNode' ];

/**
 * The positions of a triple, in the order a triple term holds its components.
 */
export const TRIPLE_POSITIONS = <const> [ 'subject', 'predicate', 'object' ];

/**
 * The term types a position of a quad admits in the given RDF variant.
 * @param position The quad position.
 * @param rdfVariant The RDF variant, plain RDF if undefined.
 * @return The term types the position admits.
 */
export function termTypesOfPosition(
  position: QuadTermName,
  rdfVariant: RdfVariant | undefined,
): readonly BoundTermType[] {
  if (rdfVariant === 'generalizedRdf' || position === 'object') {
    return ANY_TERM_TYPES;
  }
  if (position === 'predicate') {
    return [ 'NamedNode' ];
  }
  return position === 'subject' && rdfVariant === 'symmetricRdf' ? ANY_TERM_TYPES : RESOURCE_TERM_TYPES;
}
