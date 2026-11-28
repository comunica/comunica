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
 * Convert a sequence of terms to a compact string that is unique for each sequence of terms with valid IRIs.
 * Each term becomes its type initial, length, `:` and string (nesting quoted triples), and a missing term becomes `-`.
 * @param terms The terms, where undefined represents an unbound term.
 * @return The compact string of the terms.
 */
export function termsToCompactString(terms: (RDF.Term | undefined)[]): string {
  // Joining creates a flat string, whereas concatenating would retain references to every term string.
  return terms.map((term) => {
    if (!term) {
      return '-';
    }
    const termString = term.termType === 'Quad' ?
      termsToCompactString([ term.subject, term.predicate, term.object, term.graph ]) :
      termToString(term);
    return `${term.termType[0]}${termString.length}:${termString}`;
  }).join('');
}

/**
 * Convert a bindings object to a compact string that is unique for each combination of terms with valid IRIs.
 * This is mainly useful for internal indexing, and expects the variables to be in the same order for every call.
 * @param bindings A bindings object.
 * @param variables The variables to consider when converting the bindings to a string.
 * @return The compact string of the bindings.
 */
export function bindingsToCompactString(bindings: RDF.Bindings, variables: RDF.Variable[]): string {
  return termsToCompactString(variables.map(variable => bindings.get(variable)));
}
