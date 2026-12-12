import { ANY_TERM_TYPES } from '@comunica/bus-analyze-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { MetadataVariable } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { expressionCertainlyEvaluates, expressionScope, termTypesOfExpression } from '../lib/ExpressionAnalysis';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ExpressionAnalysis', () => {
  const inputVariables: MetadataVariable[] = [
    { variable: DF.variable('iri'), canBeUndef: false, termTypes: [ 'NamedNode' ]},
    { variable: DF.variable('literal'), canBeUndef: false, termTypes: [ 'Literal' ]},
    { variable: DF.variable('triple'), canBeUndef: false, termTypes: [ 'Quad' ]},
    { variable: DF.variable('optionalTriple'), canBeUndef: true, termTypes: [ 'Quad' ]},
    { variable: DF.variable('any'), canBeUndef: false },
  ];
  const scope = expressionScope(inputVariables, new ActionContext());
  const term = (value: RDF.Term) => AF.createTermExpression(value);
  const variable = (name: string) => term(DF.variable(name));
  const operator = (name: string, ...args: ReturnType<typeof term>[]) => AF.createOperatorExpression(name, args);

  describe('termTypesOfExpression', () => {
    it.each([
      [ 'a variable', variable('iri'), [ 'NamedNode' ]],
      [ 'a variable out of scope', variable('unknown'), []],
      [ 'a constant', term(DF.literal('a')), [ 'Literal' ]],
      [ 'a string function', operator('str', variable('iri')), [ 'Literal' ]],
      [ 'an IRI constructor', operator('iri', variable('literal')), [ 'NamedNode' ]],
      [ 'a blank node constructor', operator('bnode'), [ 'BlankNode' ]],
      [ 'a triple constructor', operator('triple', variable('iri'), variable('iri'), variable('iri')), [ 'Quad' ]],
      [ 'an unknown operator', operator('unknown'), ANY_TERM_TYPES ],
      [ 'a coalesce', operator('coalesce', variable('iri'), variable('literal')), [ 'NamedNode', 'Literal' ]],
      [ 'an if', operator('if', variable('triple'), variable('iri'), variable('literal')), [ 'NamedNode', 'Literal' ]],
      [ 'a subject accessor', operator('subject', variable('triple')), [ 'NamedNode', 'BlankNode' ]],
      [ 'a predicate accessor', operator('predicate', variable('triple')), [ 'NamedNode' ]],
      [ 'an object accessor', operator('object', variable('triple')), ANY_TERM_TYPES ],
      [ 'a count', AF.createAggregateExpression('count', variable('iri'), false), [ 'Literal' ]],
      [ 'a min', AF.createAggregateExpression('min', variable('iri'), false), [ 'NamedNode' ]],
      [ 'an existence', AF.createExistenceExpression(false, AF.createNop()), [ 'Literal' ]],
      [ 'a cast', AF.createNamedExpression(DF.namedNode('http://www.w3.org/2001/XMLSchema#integer'), []), [ 'Literal' ]],
      [ 'an extension function', AF.createNamedExpression(DF.namedNode('ex:f'), []), ANY_TERM_TYPES ],
      [
        'an extension function of the XSD namespace',
        AF.createNamedExpression(DF.namedNode('http://www.w3.org/2001/XMLSchema#anyURI'), []),
        ANY_TERM_TYPES,
      ],
      [ 'an extension aggregate', {
        ...AF.createNamedExpression(DF.namedNode('http://www.w3.org/2001/XMLSchema#f'), []),
        aggregate: true,
      }, ANY_TERM_TYPES ],
      [ 'a wildcard', AF.createWildcardExpression(), ANY_TERM_TYPES ],
    ])('should give for %s', (_, expression, termTypes) => {
      expect(termTypesOfExpression(expression, scope)).toEqual(termTypes);
    });

    it('should give any term type for a subject accessor in symmetric RDF', () => {
      const symmetric = expressionScope(inputVariables, new ActionContext({
        [KeysInitQuery.rdfVariant.name]: 'symmetricRdf',
      }));
      expect(termTypesOfExpression(operator('subject', variable('triple')), symmetric)).toEqual(ANY_TERM_TYPES);
    });
  });

  describe('expressionCertainlyEvaluates', () => {
    const tripleTerm = (subject: RDF.Term, graph: RDF.Term = DF.defaultGraph()) =>
      term(DF.quad(<RDF.Quad_Subject> subject, DF.namedNode('ex:p'), DF.variable('literal'), <RDF.Quad_Graph> graph));

    it.each([
      [ 'a certainly bound variable', variable('iri') ],
      [ 'a constant', term(DF.literal('a')) ],
      [ 'a triple term of admitted terms', tripleTerm(DF.variable('iri')) ],
      [ 'a triple of admitted terms', operator('triple', variable('iri'), variable('iri'), variable('literal')) ],
      [ 'an accessor of a triple', operator('object', variable('triple')) ],
      [ 'a COALESCE with an argument that does', operator('coalesce', variable('optionalTriple'), variable('iri')) ],
    ])('should hold for %s', (_, expression) => {
      expect(expressionCertainlyEvaluates(expression, scope)).toBe(true);
    });

    it.each([
      [ 'a possibly undefined variable', variable('optionalTriple') ],
      [ 'a variable out of scope', variable('unknown') ],
      [ 'a triple term with a literal subject', tripleTerm(DF.variable('literal')) ],
      [ 'a quad with a graph', tripleTerm(DF.variable('iri'), DF.namedNode('ex:g')) ],
      [ 'a triple with a literal subject', operator('triple', variable('literal'), variable('iri'), variable('iri')) ],
      [ 'a triple with a term of any type', operator('triple', variable('any'), variable('iri'), variable('iri')) ],
      [
        'a triple with an undefined term',
        operator('triple', variable('optionalTriple'), variable('iri'), variable('iri')),
      ],
      [ 'a triple of two arguments', operator('triple', variable('iri'), variable('iri')) ],
      [ 'an accessor of a possibly undefined triple', operator('object', variable('optionalTriple')) ],
      [ 'an accessor of an IRI', operator('object', variable('iri')) ],
      [ 'an accessor of two arguments', operator('object', variable('triple'), variable('triple')) ],
      [ 'a COALESCE of possibly undefined arguments', operator('coalesce', variable('optionalTriple')) ],
      [ 'another operator', operator('str', variable('iri')) ],
      [ 'an aggregate', AF.createAggregateExpression('count', variable('iri'), false) ],
    ])('should not hold for %s', (_, expression) => {
      expect(expressionCertainlyEvaluates(expression, scope)).toBe(false);
    });
  });
});
