import type * as RDF from '@rdfjs/types';
import { termToString } from 'rdf-string';

/**
 * A set of quads that can be matched by pattern, indexed by each of their terms.
 * This is enough for changes that are not applied to a store yet, without the size of a full store.
 */
export class QuadIndex {
  private readonly quads = new Map<string, IQuadEntry>();
  // The quads per term, for subjects, predicates, objects and graphs
  private readonly indexes: Map<string, Set<IQuadEntry>>[] = [ new Map(), new Map(), new Map(), new Map() ];

  public get size(): number {
    return this.quads.size;
  }

  /**
   * Add a quad.
   * @param quad A quad.
   * @return If the quad was not in this index yet.
   */
  public addQuad(quad: RDF.Quad): boolean {
    const terms = QuadIndex.getTerms(quad);
    const key = JSON.stringify(terms);
    if (this.quads.has(key)) {
      return false;
    }
    const entry = { quad, terms };
    this.quads.set(key, entry);
    for (const [ i, term ] of terms.entries()) {
      let entries = this.indexes[i].get(term);
      if (!entries) {
        entries = new Set();
        this.indexes[i].set(term, entries);
      }
      entries.add(entry);
    }
    return true;
  }

  /**
   * Remove a quad.
   * @param quad A quad.
   * @return If the quad was in this index.
   */
  public removeQuad(quad: RDF.Quad): boolean {
    const terms = QuadIndex.getTerms(quad);
    const key = JSON.stringify(terms);
    const entry = this.quads.get(key);
    if (!entry) {
      return false;
    }
    this.quads.delete(key);
    for (const [ i, term ] of terms.entries()) {
      const entries = this.indexes[i].get(term)!;
      entries.delete(entry);
      if (entries.size === 0) {
        this.indexes[i].delete(term);
      }
    }
    return true;
  }

  /**
   * Count the quads that match a pattern, of which missing terms match any term.
   */
  public countQuads(subject?: RDF.Term, predicate?: RDF.Term, object?: RDF.Term, graph?: RDF.Term): number {
    let count = 0;
    for (const _ of this.readQuads(subject, predicate, object, graph)) {
      count++;
    }
    return count;
  }

  /**
   * Collect the quads that match a pattern, of which missing terms match any term.
   */
  public getQuads(subject?: RDF.Term, predicate?: RDF.Term, object?: RDF.Term, graph?: RDF.Term): RDF.Quad[] {
    return [ ...this.readQuads(subject, predicate, object, graph) ];
  }

  /**
   * Produce the quads that match a pattern, of which missing terms match any term.
   */
  public* readQuads(subject?: RDF.Term, predicate?: RDF.Term, object?: RDF.Term, graph?: RDF.Term):
  Generator<RDF.Quad> {
    const pattern = [ subject, predicate, object, graph ].map(term => term ? termToString(term) : undefined);
    if (subject && predicate && object && graph) {
      const entry = this.quads.get(JSON.stringify(pattern));
      if (entry) {
        yield entry.quad;
      }
      return;
    }
    // Only the quads with the bound term that occurs least often are checked
    let entries: Iterable<IQuadEntry> = this.quads.values();
    let smallest = Number.POSITIVE_INFINITY;
    for (const [ i, term ] of pattern.entries()) {
      if (term !== undefined) {
        const termEntries = this.indexes[i].get(term);
        if (!termEntries) {
          return;
        }
        if (termEntries.size < smallest) {
          entries = termEntries;
          smallest = termEntries.size;
        }
      }
    }
    for (const { quad, terms } of entries) {
      if (pattern.every((term, i) => term === undefined || term === terms[i])) {
        yield quad;
      }
    }
  }

  protected static getTerms(quad: RDF.Quad): string[] {
    return [ quad.subject, quad.predicate, quad.object, quad.graph ].map(term => termToString(term));
  }
}

interface IQuadEntry {
  quad: RDF.Quad;
  terms: string[];
}
