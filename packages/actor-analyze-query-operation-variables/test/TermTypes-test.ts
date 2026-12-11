import { DataFactory } from 'rdf-data-factory';
import {
  admitsAnyTermType,
  ANY_TERM_TYPES,
  intersectTermTypes,
  termTypesOfVariable,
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
      expect(admitsAnyTermType([ 'DefaultGraph', 'Quad', 'Literal', 'BlankNode', 'NamedNode' ])).toBe(true);
    });

    it('should not hold for the term types of RDF terms without the default graph', () => {
      expect(admitsAnyTermType([ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ])).toBe(false);
    });

    it('should not hold for some term types', () => {
      expect(admitsAnyTermType([ 'NamedNode', 'BlankNode' ])).toBe(false);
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
});
