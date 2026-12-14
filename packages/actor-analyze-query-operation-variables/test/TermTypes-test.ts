import { TermTypeBit } from '@comunica/types';
import { DataFactory } from 'rdf-data-factory';
import { admitsOnly, ANY_TERM_TYPES, termTypesOfVariable } from '../lib/TermTypes';

const { NamedNode, BlankNode, Literal } = TermTypeBit;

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
