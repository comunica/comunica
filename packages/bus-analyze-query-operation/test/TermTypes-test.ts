import type { MetadataVariable } from '@comunica/types';
import { DataFactory } from 'rdf-data-factory';
import {
  admitsAnyTermType,
  ANY_TERM_TYPES,
  intersectTermTypes,
  narrowVariable,
  termTypesOfVariable,
  uniteTermTypes,
  withTermTypes,
} from '../lib/TermTypes';

const DF = new DataFactory();

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  const untypedVariable = { variable: DF.variable(name), canBeUndef };
  return termTypes ? { ...untypedVariable, termTypes } : untypedVariable;
}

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

  describe('withTermTypes', () => {
    it('should set term types', () => {
      expect(withTermTypes(variable('x', false, [ 'Literal' ]), [ 'NamedNode' ]))
        .toStrictEqual(variable('x', false, [ 'NamedNode' ]));
    });

    it('should leave out term types admitting any term type', () => {
      expect(withTermTypes(variable('x', false, [ 'Literal' ]), [ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ]))
        .toStrictEqual(variable('x', false));
    });
  });

  describe('narrowVariable', () => {
    it('should keep the term types both admit', () => {
      expect(narrowVariable(variable('x', true, [ 'NamedNode', 'Literal' ]), [ 'Literal', 'Quad' ]))
        .toStrictEqual(variable('x', true, [ 'Literal' ]));
    });

    it('should narrow a variable without term types', () => {
      expect(narrowVariable(variable('x', false), [ 'Literal' ])).toStrictEqual(variable('x', false, [ 'Literal' ]));
    });

    it('should leave a variable without term types narrowed by every term type without term types', () => {
      expect(narrowVariable(variable('x', false), [ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ]))
        .toStrictEqual(variable('x', false));
    });
  });
});
