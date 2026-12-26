import type * as RDF from '@rdfjs/types';
import { termsToUniqueKey, termToString } from 'rdf-string';

/**
 * Convert a bindings object to a human-readable string.
 * @param bindings A bindings object.
 */
export function bindingsToString(bindings: RDF.Bindings): string {
  const raw: Record<string, string> = {};
  for (const key of bindings.keys()) {
    raw[key.value] = termToString(bindings.get(key))!;
  }
  return JSON.stringify(raw, null, '  ');
}

/**
 * Convert a sequence of terms to a compact string that is unique for each sequence of terms.
 * @param terms The terms, where undefined represents an unbound term.
 * @return The compact string of the terms.
 * @deprecated Use termsToUniqueKey from rdf-string instead.
 */
export function termsToCompactString(terms: (RDF.Term | undefined)[]): string {
  return termsToUniqueKey(terms);
}

/**
 * Convert a bindings object to a compact string that is unique for each combination of terms.
 * This is mainly useful for internal indexing, and expects the variables to be in the same order for every call.
 * @param bindings A bindings object.
 * @param variables The variables to consider when converting the bindings to a string.
 * @return The compact string of the bindings.
 */
export function bindingsToCompactString(bindings: RDF.Bindings, variables: RDF.Variable[]): string {
  return termsToUniqueKey(variables.map(variable => bindings.get(variable)));
}
