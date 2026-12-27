import type { IIdOrder } from '@comunica/types';
import type * as RDF from '@rdfjs/types';

/**
 * The encoded terms of a source that blank nodes were skolemized from,
 * so that the id orders of the source can still compare them, and its streams can still seek to them.
 */
export class SkolemizedTerms {
  private readonly isEncodedTerm: (term: RDF.Term) => boolean;
  private readonly terms = new WeakMap<RDF.Term, RDF.Term>();
  private readonly scopes = new Map<unknown, object>();

  /**
   * @param isEncodedTerm If a term is an encoded term of the source.
   */
  public constructor(isEncodedTerm: (term: RDF.Term) => boolean) {
    this.isEncodedTerm = isEncodedTerm;
  }

  /**
   * Remember the term of the source that a blank node was skolemized from, if it is an encoded term.
   * @param skolemized The skolemized blank node.
   * @param term The term of the source.
   */
  public add(skolemized: RDF.Term, term: RDF.Term): void {
    if (this.isEncodedTerm(term)) {
      this.terms.set(skolemized, term);
    }
  }

  /**
   * The term of the source that a term was skolemized from, if any.
   * @param term A term.
   */
  public get(term: RDF.Term): RDF.Term | undefined {
    return this.terms.get(term);
  }

  /**
   * An id order of the source, in which skolemized blank nodes are compared as the terms they were skolemized from.
   * Its scope is only this source, as other sources skolemize the same blank nodes differently.
   * @param idOrder An id order of the source.
   */
  public wrapIdOrder<T>(idOrder: IIdOrder<T>): IIdOrder<T> {
    let scope = this.scopes.get(idOrder.scope);
    if (!scope) {
      scope = {};
      this.scopes.set(idOrder.scope, scope);
    }
    return {
      scope,
      order: idOrder.order,
      compare: (left, right) => idOrder.compare(this.get(left) ?? left, this.get(right) ?? right),
    };
  }
}
