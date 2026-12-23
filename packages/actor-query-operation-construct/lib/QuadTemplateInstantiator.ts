import type { Bindings, BindingsStream, ComunicaDataFactory } from '@comunica/types';
import { BlankNodeLocalizer } from '@comunica/utils-data-factory';
import { FlatMappingIterator } from '@comunica/utils-iterator';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';

/**
 * Instantiates a quad template for bindings, as defined for SPARQL 1.1 CONSTRUCT templates:
 * https://www.w3.org/TR/sparql11-query/#rConstructTriples
 */
export class QuadTemplateInstantiator {
  /**
   * @param dataFactory The data factory to create quads and fresh blank nodes with.
   * @param template The quad patterns to instantiate.
   */
  public constructor(
    protected readonly dataFactory: ComunicaDataFactory,
    protected readonly template: RDF.BaseQuad[],
  ) {}

  /**
   * Synchronously instantiate the template for each bindings of the given stream, without an iterator per bindings.
   * @param bindingsStream The bindings to instantiate the template for, which is destroyed when the quads end.
   * @return The instantiated quads.
   */
  public instantiateStream(bindingsStream: BindingsStream): AsyncIterator<RDF.Quad> {
    return new FlatMappingIterator(bindingsStream, bindings => this.instantiate(bindings));
  }

  /**
   * Instantiate the template for the given bindings, skipping patterns with an unbound variable.
   * @param bindings The bindings to bind the variables of the template with.
   * @return The instantiated quads, with blank nodes that are fresh for these bindings.
   */
  public instantiate(bindings: Bindings): RDF.Quad[] {
    const blankNodeLocalizer = new BlankNodeLocalizer(this.dataFactory);
    const quads: RDF.Quad[] = [];
    for (const pattern of this.template) {
      const quad = this.instantiatePattern(bindings, pattern, blankNodeLocalizer);
      if (quad) {
        quads.push(quad);
      }
    }
    return quads;
  }

  /**
   * Localize the blank nodes and bind the variables of a pattern in one pass, including in quoted triples.
   * @param bindings The bindings to bind the variables with.
   * @param pattern A pattern of the template.
   * @param blankNodeLocalizer The localizer of the blank nodes of the current bindings.
   * @return The instantiated quad, or undefined at the first unbound variable.
   */
  protected instantiatePattern(
    bindings: Bindings,
    pattern: RDF.BaseQuad,
    blankNodeLocalizer: BlankNodeLocalizer,
  ): RDF.Quad | undefined {
    const subject = this.instantiateTerm(bindings, pattern.subject, blankNodeLocalizer);
    if (!subject) {
      return;
    }
    const predicate = this.instantiateTerm(bindings, pattern.predicate, blankNodeLocalizer);
    if (!predicate) {
      return;
    }
    const object = this.instantiateTerm(bindings, pattern.object, blankNodeLocalizer);
    if (!object) {
      return;
    }
    const graph = this.instantiateTerm(bindings, pattern.graph, blankNodeLocalizer);
    if (!graph) {
      return;
    }
    return this.dataFactory.quad(
      <RDF.Quad_Subject> subject,
      <RDF.Quad_Predicate> predicate,
      <RDF.Quad_Object> object,
      <RDF.Quad_Graph> graph,
    );
  }

  /**
   * Localize a blank node, bind a variable, or instantiate a quoted triple of the template.
   * Bound values are not localized, so blank nodes from the bindings keep their label.
   * @param bindings The bindings to bind the variables with.
   * @param term A term of a pattern of the template.
   * @param blankNodeLocalizer The localizer of the blank nodes of the current bindings.
   * @return The instantiated term, or undefined if it is an unbound variable.
   */
  protected instantiateTerm(
    bindings: Bindings,
    term: RDF.Term,
    blankNodeLocalizer: BlankNodeLocalizer,
  ): RDF.Term | undefined {
    if (term.termType === 'Quad') {
      return this.instantiatePattern(bindings, term, blankNodeLocalizer);
    }
    if (term.termType === 'BlankNode') {
      return blankNodeLocalizer.localize(term);
    }
    if (term.termType === 'Variable') {
      return bindings.get(term);
    }
    return term;
  }
}
