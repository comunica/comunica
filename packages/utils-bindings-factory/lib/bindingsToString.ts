import type * as RDF from '@rdfjs/types';
import { termToString } from 'rdf-string';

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
 * Convert a term to a compact string that stays unambiguous when concatenated with other such strings.
 * A term becomes its length followed by `:` and its string, and a missing term becomes `-`.
 * @param term A term, or undefined if unbound.
 * @return The compact string of the term.
 */
export function termToCompactString(term: RDF.Term | undefined): string {
  if (!term) {
    return '-';
  }
  const termString = termToString(term);
  return `${termString.length}:${termString}`;
}

/**
 * Convert a bindings object to a compact string that is unique for each combination of terms with valid IRIs.
 * This is mainly useful for internal indexing, and expects the variables to be in the same order for every call.
 * @param bindings A bindings object.
 * @param variables The variables to consider when converting the bindings to a string.
 * @return The compact string of the bindings.
 */
export function bindingsToCompactString(bindings: RDF.Bindings, variables: RDF.Variable[]): string {
  let compactString = '';
  for (const variable of variables) {
    compactString += termToCompactString(bindings.get(variable));
  }
  return compactString;
}
