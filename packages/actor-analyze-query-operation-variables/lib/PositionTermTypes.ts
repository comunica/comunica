import { KeysInitQuery } from '@comunica/context-entries';
import type { IActionContext, RdfVariant, TermTypeSet } from '@comunica/types';
import { TermTypeBit } from '@comunica/types';
import type { QuadTermName } from 'rdf-terms';
import { ANY_TERM_TYPES } from './TermTypes';

/**
 * The term types a resource, such as a graph name, can be.
 */
const RESOURCE_TERM_TYPES: TermTypeSet = TermTypeBit.NamedNode | TermTypeBit.BlankNode;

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
): TermTypeSet {
  if (rdfVariant === 'generalizedRdf' || position === 'object') {
    return ANY_TERM_TYPES;
  }
  if (position === 'predicate') {
    return TermTypeBit.NamedNode;
  }
  return position === 'subject' && rdfVariant === 'symmetricRdf' ? ANY_TERM_TYPES : RESOURCE_TERM_TYPES;
}

/**
 * The term types a variable at a position of a pattern or path can be bound to in the given context.
 * A graph variable is bound to graph names only, as SPARQL defines.
 * @param position The quad position.
 * @param context The action context, of which the RDF variant is used.
 * @return The term types the position admits.
 */
export function termTypesOfPatternPosition(
  position: QuadTermName,
  context: IActionContext,
): TermTypeSet {
  return termTypesOfPosition(position, context.get(KeysInitQuery.rdfVariant));
}
