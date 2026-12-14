import { ANY_TERM_TYPES, TermTypeBit } from '@comunica/types';
import { DataFactory } from 'rdf-data-factory';
import {
  admitsOnly,
  intersectTermTypes,
  termTypeOfTerm,
  termTypesOfVariable,
  uniteTermTypes,
} from '../lib/TermTypes';

const { NamedNode, BlankNode, Literal, Quad } = TermTypeBit;

const DF = new DataFactory();

describe('TermTypes', () => {
  describe('termTypesOfVariable', () => {
    it('should give no term types for a variable out of scope', () => {
      expect(termTypesOfVariable(undefined)).toBe(0);
    });

    it('should give any term type for a variable without term types', () => {
      expect(termTypesOfVariable({ variable: DF.variable('x'), canBeUndef: false })).toBe(ANY_TERM_TYPES);
    });

    it('should give the term types of a variable', () => {
      expect(termTypesOfVariable({ variable: DF.variable('x'), canBeUndef: false, termTypes: Literal }))
        .toBe(Literal);
    });

    it('should give no term types for a variable that is never bound', () => {
      expect(termTypesOfVariable({ variable: DF.variable('x'), canBeUndef: true, termTypes: 0 })).toBe(0);
    });
  });

  describe('termTypeOfTerm', () => {
    it.each([
      [ DF.namedNode('ex:a'), NamedNode ],
      [ DF.blankNode('b'), BlankNode ],
      [ DF.literal('a'), Literal ],
      [ DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')), Quad ],
      [ DF.variable('x'), 0 ],
      [ DF.defaultGraph(), 0 ],
    ])('should give the term type of %s', (term, termTypes) => {
      expect(termTypeOfTerm(term)).toBe(termTypes);
    });
  });

  describe('uniteTermTypes', () => {
    it('should give no term types for no items', () => {
      expect(uniteTermTypes([], termTypes => termTypes)).toBe(0);
    });

    it('should give the term types any item has', () => {
      expect(uniteTermTypes([ Quad, NamedNode | Literal ], termTypes => termTypes)).toBe(NamedNode | Literal | Quad);
    });
  });

  describe('intersectTermTypes', () => {
    it('should give any term type for no items', () => {
      expect(intersectTermTypes([], termTypes => termTypes)).toBe(ANY_TERM_TYPES);
    });

    it('should give the term types all items have', () => {
      expect(intersectTermTypes([ NamedNode | BlankNode | Literal, NamedNode | Literal ], termTypes => termTypes))
        .toBe(NamedNode | Literal);
    });
  });

  describe('admitsOnly', () => {
    it('should hold for a subset of the admitted term types', () => {
      expect(admitsOnly(NamedNode, NamedNode | BlankNode)).toBe(true);
    });

    it('should not hold for term types outside the admitted ones', () => {
      expect(admitsOnly(NamedNode | Literal, NamedNode)).toBe(false);
    });

    it('should not hold for no term types', () => {
      expect(admitsOnly(0, ANY_TERM_TYPES)).toBe(false);
    });
  });
});
