import type { Bindings, BindingsStream, ComunicaDataFactory } from '@comunica/types';
import { BlankNodeLocalizer } from '@comunica/utils-data-factory';
import type * as RDF from '@rdfjs/types';
import { AsyncIterator } from 'asynciterator';
import { mapTermsNested } from 'rdf-terms';

/**
 * Synchronously transforms a bindings stream into a quad stream given a quad template,
 * by instantiating the template for each bindings when its quads are read.
 *
 * This conforms to the SPARQL 1.1 spec on constructing triples:
 * https://www.w3.org/TR/sparql11-query/#rConstructTriples
 */
export class BindingsToQuadsIterator extends AsyncIterator<RDF.Quad> {
  protected readonly dataFactory: ComunicaDataFactory;
  protected readonly template: RDF.BaseQuad[];
  protected readonly bindingsStream: BindingsStream;
  private instantiatedQuads: RDF.Quad[] = [];
  private instantiatedQuadsIndex = 0;
  /**
   * @deprecated Blank nodes are localized with fresh blank nodes of the data factory instead of a counter.
   * TODO(next major): remove.
   */
  protected blankNodeCounter: number;

  public constructor(dataFactory: ComunicaDataFactory, template: RDF.BaseQuad[], bindingsStream: BindingsStream) {
    super();
    this.dataFactory = dataFactory;
    this.template = template;
    this.bindingsStream = bindingsStream;
    this.blankNodeCounter = 0;
    bindingsStream.on('error', error => this.destroy(error));
    bindingsStream.on('readable', () => {
      this.readable = true;
    });
    bindingsStream.on('end', () => {
      this.readable = true;
    });
    this.readable = true;
  }

  public override read(): RDF.Quad | null {
    while (!this.done) {
      if (this.instantiatedQuadsIndex < this.instantiatedQuads.length) {
        return this.instantiatedQuads[this.instantiatedQuadsIndex++];
      }
      const bindings = this.bindingsStream.read();
      if (bindings === null) {
        if (this.bindingsStream.done) {
          this.close();
        } else {
          this.readable = false;
        }
        return null;
      }
      // TODO(next major): stop passing the counter, which is only kept for subclasses overriding bindTemplate.
      this.instantiatedQuads = this.bindTemplate(bindings, this.template, this.blankNodeCounter++);
      this.instantiatedQuadsIndex = 0;
    }
    return null;
  }

  /**
   * Bind the given term.
   * If the term is a variable and the variable is bound in the bindings object,
   * return the bindings value.
   * If the term is a variable and the variable is not bound in the bindings object,
   * a falsy value is returned..
   * Otherwise, the term itself is returned.
   * @param {Bindings}  bindings A bindings object.
   * @param {RDF.Term}  term     An RDF term.
   * @return {RDF.Term}          If the given term is not a variable, the term itself is returned.
   *                             If the given term is a variable, then the bound term is returned,
   *                             or a falsy value if it did not exist in the bindings.
   */
  public static bindTerm(bindings: Bindings, term: RDF.Term): RDF.Term | undefined {
    if (term.termType === 'Variable') {
      return bindings.get(term);
    }
    return term;
  }

  /**
   * Bind the given quad pattern, including the variables in its quoted triples.
   * @param {Bindings}     bindings A bindings object.
   * @param {RDF.BaseQuad} pattern  An RDF quad pattern.
   * @return {RDF.Quad}             The bound quad, or undefined if the pattern contains an unbound variable.
   * @deprecated This is not used anymore, as bindTemplate binds and localizes each pattern in one pass.
   */
  // TODO: remove in next major
  public static bindQuad(bindings: Bindings, pattern: RDF.BaseQuad): RDF.Quad | undefined {
    let hasUnboundVariable = false;
    const boundQuad = mapTermsNested(<RDF.Quad> pattern, (term) => {
      const boundTerm = BindingsToQuadsIterator.bindTerm(bindings, term);
      hasUnboundVariable ||= !boundTerm;
      return boundTerm ?? term;
    });
    return hasUnboundVariable ? undefined : boundQuad;
  }

  /**
   * Convert a blank node to a unique blank node in the given context.
   * If the given term is not a blank node, the term itself will be returned.
   * @deprecated Labels with a counter can clash with other labels, use {@link BlankNodeLocalizer} instead.
   * TODO(next major): remove.
   * @param dataFactory The data factory.
   * @param             blankNodeCounter A counter value for the blank node.
   * @param {RDF.Term}  term             The term that should be localized.
   * @return {RDF.Term}                  A term.
   */
  public static localizeBlankNode(
    dataFactory: ComunicaDataFactory,
    blankNodeCounter: number,
    term: RDF.Term,
  ): RDF.Term {
    if (term.termType === 'BlankNode') {
      return dataFactory.blankNode(`${term.value}${blankNodeCounter}`);
    }
    return term;
  }

  /**
   * Convert the given quad to a quad that only contains unique blank nodes.
   * @deprecated Labels with a counter can clash with other labels, use {@link BlankNodeLocalizer} instead.
   * TODO(next major): remove.
   * @param dataFactory The data factory.
   * @param            blankNodeCounter A counter value for the blank node.
   * @param {RDF.BaseQuad} pattern          The pattern that should be localized.
   * @return {RDF.BaseQuad}                 A quad.
   */
  public static localizeQuad(
    dataFactory: ComunicaDataFactory,
    blankNodeCounter: number,
    pattern: RDF.BaseQuad,
  ): RDF.BaseQuad {
    return mapTermsNested(
      pattern,
      term => BindingsToQuadsIterator.localizeBlankNode(dataFactory, blankNodeCounter, term),
    );
  }

  /**
   * Convert the given template to a list of quads based on the given bindings.
   * Patterns with an unbound variable are skipped.
   * @param {Bindings}    bindings           A bindings object.
   * @param {RDF.Quad[]}  template           A list of quad patterns.
   * @param               _blankNodeCounter  Ignored, as blank nodes are localized with fresh blank nodes.
   *                                         TODO(next major): remove.
   * @return {RDF.Quad[]}                    A list of quads.
   */
  public bindTemplate(bindings: Bindings, template: RDF.BaseQuad[], _blankNodeCounter?: number): RDF.Quad[] {
    // Make sure the multiple instantiations of the template contain different blank nodes, as required by SPARQL 1.1.
    const blankNodeLocalizer = new BlankNodeLocalizer(this.dataFactory);
    const quads: RDF.Quad[] = [];
    for (const pattern of template) {
      const quad = this.instantiatePattern(bindings, pattern, blankNodeLocalizer);
      if (quad) {
        quads.push(quad);
      }
    }
    return quads;
  }

  /**
   * Localize the blank nodes and bind the variables of a template pattern in one pass, including in quoted triples.
   * @param {Bindings}           bindings           A bindings object.
   * @param {RDF.BaseQuad}       pattern            A template quad pattern.
   * @param {BlankNodeLocalizer} blankNodeLocalizer The localizer of the blank nodes of the current solution.
   * @return {RDF.Quad}                             The instantiated quad, or undefined at the first unbound variable.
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
   * Localize a template blank node, bind a variable, or instantiate a quoted triple.
   * Bound values are not localized, so blank nodes from the bindings keep their label.
   * @param {Bindings}           bindings           A bindings object.
   * @param {RDF.Term}           term               A term of a template pattern.
   * @param {BlankNodeLocalizer} blankNodeLocalizer The localizer of the blank nodes of the current solution.
   * @return {RDF.Term}                             The instantiated term, or undefined if it is an unbound variable.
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
    return BindingsToQuadsIterator.bindTerm(bindings, term);
  }

  protected override _end(destroy?: boolean): void {
    super._end(destroy);
    this.bindingsStream.destroy();
  }
}
