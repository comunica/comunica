import type { IIdOrder } from '@comunica/types';
import { BlankNodeScoped } from '@comunica/utils-data-factory';
import type * as RDF from '@rdfjs/types';

/**
 * A skolemized blank node that keeps the encoded term of the source that it was skolemized from.
 */
class BlankNodeSkolemizedEncoded extends BlankNodeScoped {
  public readonly source: RDF.Term;
  public readonly mapping: EncodedBlankNodeMapping;

  public constructor(value: string, skolemized: RDF.NamedNode, source: RDF.Term, mapping: EncodedBlankNodeMapping) {
    super(value, skolemized);
    this.source = source;
    this.mapping = mapping;
  }
}

/**
 * Maps skolemized blank nodes to the encoded terms of a source, so that its id orders and seeks apply to them.
 */
export class EncodedBlankNodeMapping {
  private readonly isEncodedTerm: (term: RDF.Term) => boolean;
  private readonly scopes = new Map<unknown, object>();

  /**
   * @param isEncodedTerm If a term is an encoded term of the source.
   */
  public constructor(isEncodedTerm: (term: RDF.Term) => boolean) {
    this.isEncodedTerm = isEncodedTerm;
  }

  /**
   * Create a skolemized blank node, which keeps the term of the source that it was skolemized from,
   * if it is an encoded term.
   * @param value The value of the skolemized blank node.
   * @param skolemized The skolemized named node.
   * @param term The term of the source.
   */
  public create(value: string, skolemized: RDF.NamedNode, term: RDF.Term): BlankNodeScoped {
    return this.isEncodedTerm(term) ?
      new BlankNodeSkolemizedEncoded(value, skolemized, term, this) :
      new BlankNodeScoped(value, skolemized);
  }

  /**
   * The term of the source that a term was skolemized from, if any.
   * @param term A term.
   */
  public get(term: RDF.Term): RDF.Term | undefined {
    return term instanceof BlankNodeSkolemizedEncoded && term.mapping === this ? term.source : undefined;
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
