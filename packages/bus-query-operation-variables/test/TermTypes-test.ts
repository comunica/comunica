import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import { DataFactory } from 'rdf-data-factory';
import {
  admitsAnyTermType,
  ANY_TERM_TYPES,
  intersectTermTypes,
  RESOURCE_TERM_TYPES,
  termTypesOfVariable,
  termTypesOfPatternPosition,
  termTypesOfPosition,
  uniteTermTypes,
} from '../lib/TermTypes';

const DF = new DataFactory();

describe('TermTypes', () => {
  describe('termTypesOfVariable', () => {
    it('should give no term types for a variable out of scope', () => {
      expect(termTypesOfVariable(undefined)).toEqual([]);
    });

    it('should give any term type for a variable without term types', () => {
      expect(termTypesOfVariable({ variable: DF.variable('x'), canBeUndef: false })).toBe(ANY_TERM_TYPES);
    });

    it('should give the term types of a variable', () => {
      expect(termTypesOfVariable({ variable: DF.variable('x'), canBeUndef: false, termTypes: [ 'Literal' ]}))
        .toEqual([ 'Literal' ]);
    });
  });

  describe('admitsAnyTermType', () => {
    it('should hold for every term type in any order', () => {
      expect(admitsAnyTermType([ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ])).toBe(true);
    });

    it('should not hold for some term types', () => {
      expect(admitsAnyTermType(RESOURCE_TERM_TYPES)).toBe(false);
    });
  });

  describe('intersectTermTypes', () => {
    it('should give any term type for no ranges', () => {
      expect(intersectTermTypes([])).toEqual(ANY_TERM_TYPES);
    });

    it('should give the term types all ranges admit in canonical order', () => {
      expect(intersectTermTypes([[ 'Literal', 'BlankNode', 'NamedNode' ], [ 'Literal', 'NamedNode' ]]))
        .toEqual([ 'NamedNode', 'Literal' ]);
    });
  });

  describe('uniteTermTypes', () => {
    it('should give no term types for no ranges', () => {
      expect(uniteTermTypes([])).toEqual([]);
    });

    it('should give the term types any range admits in canonical order', () => {
      expect(uniteTermTypes([[ 'Quad' ], [ 'Literal', 'NamedNode' ]])).toEqual([ 'NamedNode', 'Literal', 'Quad' ]);
    });
  });

  describe('termTypesOfPosition', () => {
    it.each(<const> [
      [ 'subject', undefined, RESOURCE_TERM_TYPES ],
      [ 'subject', 'rdf', RESOURCE_TERM_TYPES ],
      [ 'subject', 'symmetricRdf', ANY_TERM_TYPES ],
      [ 'subject', 'generalizedRdf', ANY_TERM_TYPES ],
      [ 'predicate', 'symmetricRdf', [ 'NamedNode' ]],
      [ 'predicate', 'generalizedRdf', ANY_TERM_TYPES ],
      [ 'object', undefined, ANY_TERM_TYPES ],
      [ 'graph', undefined, RESOURCE_TERM_TYPES ],
      [ 'graph', 'symmetricRdf', RESOURCE_TERM_TYPES ],
    ])('should give for the %s position in %s', (position, rdfVariant, termTypes) => {
      expect(termTypesOfPosition(position, rdfVariant)).toEqual(termTypes);
    });
  });

  describe('termTypesOfPatternPosition', () => {
    it('should give the term types of the position in the RDF variant of the context', () => {
      const context = new ActionContext({ [KeysInitQuery.rdfVariant.name]: 'symmetricRdf' });
      expect(termTypesOfPatternPosition('subject', context)).toEqual(ANY_TERM_TYPES);
      expect(termTypesOfPatternPosition('graph', context)).toEqual(RESOURCE_TERM_TYPES);
    });

    it('should give any term type for the graph in union default graph mode', () => {
      const context = new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true });
      expect(termTypesOfPatternPosition('graph', context)).toBe(ANY_TERM_TYPES);
      expect(termTypesOfPatternPosition('subject', context)).toEqual(RESOURCE_TERM_TYPES);
    });
  });
});
