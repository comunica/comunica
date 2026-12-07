import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { BoundTermType, IActionContext, MetadataVariable, RdfVariant } from '@comunica/types';
import type { QuadTermName } from 'rdf-terms';

/**
 * The term types any variable can be bound to: the top of the lattice, what nothing is known about.
 */
export const ANY_TERM_TYPES: readonly BoundTermType[] = [ 'NamedNode', 'BlankNode', 'Literal', 'Quad' ];

/**
 * The term types a resource, such as a graph name, can be.
 */
export const RESOURCE_TERM_TYPES: readonly BoundTermType[] = [ 'NamedNode', 'BlankNode' ];

/**
 * The positions of a triple, in the order a triple term holds its components.
 */
export const TRIPLE_POSITIONS = <const> [ 'subject', 'predicate', 'object' ];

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

/**
 * The term types a variable at a position of a pattern or path can be bound to in the given context.
 * In union default graph mode, a graph variable is also bound to the default graph, which is no bound term type.
 * @param position The quad position.
 * @param context The action context, of which the RDF variant and union default graph mode are used.
 * @return The term types the position admits.
 */
export function termTypesOfPatternPosition(
  position: QuadTermName,
  context: IActionContext,
): readonly BoundTermType[] {
  if (position === 'graph' && context.get(KeysQueryOperation.unionDefaultGraph)) {
    return ANY_TERM_TYPES;
  }
  return termTypesOfPosition(position, context.get(KeysInitQuery.rdfVariant));
}
