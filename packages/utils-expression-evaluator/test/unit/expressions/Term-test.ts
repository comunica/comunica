import type { ISuperTypeProvider } from '@comunica/types';
import { getMockSuperTypeProvider } from '@comunica/utils-jest';
import { DataFactory } from 'rdf-data-factory';
import {
  TypeURL,
  DoubleLiteral,
  FloatLiteral,
  IntegerLiteral,
  isNonLexicalLiteral,
  NonLexicalLiteral,
  DecimalLiteral,
} from '../../../lib';

const DF = new DataFactory();

describe('Term', () => {
  describe('has isNonLexicalLiteral function', () => {
    it('detects nonLexicalLiterals', () => {
      const superTypeProvider: ISuperTypeProvider = getMockSuperTypeProvider();
      expect(isNonLexicalLiteral(new NonLexicalLiteral(undefined, TypeURL.XSD_DECIMAL, superTypeProvider, '1')))
        .toBeTruthy();
    });

    it('detects when literal is not NonLexicalLiteral', () => {
      expect(isNonLexicalLiteral(new IntegerLiteral(1)))
        .toBeFalsy();
    });
  });

  describe('the string representation of numeric literals', () => {
    describe('like integers', () => {
      it('should properly express zero', () => {
        const num = new IntegerLiteral(0e0);
        expect(num.toRDF(DF).value).toBe('0');
      });

      it('should properly express one', () => {
        const num = new IntegerLiteral(1e0);
        expect(num.toRDF(DF).value).toBe('1');
      });

      it('should properly express small integer numbers', () => {
        const num = new IntegerLiteral(1.234e3);
        expect(num.toRDF(DF).value).toBe('1234');
      });

      it('should properly express large integer numbers', () => {
        const num = new IntegerLiteral(1e8);
        expect(num.toRDF(DF).value).toBe('100000000');
      });

      it('should not use exponential notation for very large integer numbers', () => {
        expect(new IntegerLiteral(1e21).toRDF(DF).value).toBe('1000000000000000000000');
        expect(new IntegerLiteral(-1e21).toRDF(DF).value).toBe('-1000000000000000000000');
        expect(new IntegerLiteral(2 ** 80).toRDF(DF).value).toBe('1208925819614629174706176');
        expect(new IntegerLiteral(1e300).toRDF(DF).value).toMatch(/^1\d{300}$/u);
      });

      it('should not fail on non-finite numbers', () => {
        expect(() => new IntegerLiteral(Number.POSITIVE_INFINITY).toRDF(DF)).not.toThrow();
      });
    });

    describe('like decimals', () => {
      it('should properly express zero', () => {
        const num = new DecimalLiteral(0e0);
        expect(num.toRDF(DF).value).toBe('0.0');
      });

      it('should always include decimal point', () => {
        const num = new DecimalLiteral(1e0);
        expect(num.toRDF(DF).value).toBe('1.0');
      });

      it('should properly express small positive decimal numbers', () => {
        const num = new DecimalLiteral(1e-12);
        expect(num.toRDF(DF).value).toBe('0.000000000001');
      });

      it('should properly express large positive decimal numbers', () => {
        const num = new DecimalLiteral(100000000000.333);
        expect(num.toRDF(DF).value).toBe('100000000000.333');
      });

      it('should properly express small negative decimal numbers', () => {
        const num = new DecimalLiteral(-1e-12);
        expect(num.toRDF(DF).value).toBe('-0.000000000001');
      });

      it('should properly express large negative decimal numbers', () => {
        const num = new DecimalLiteral(-100000000000.3);
        expect(num.toRDF(DF).value).toBe('-100000000000.3');
      });

      it('should not use exponential notation for very large decimal numbers', () => {
        expect(new DecimalLiteral(1e21).toRDF(DF).value).toBe('1000000000000000000000.0');
        expect(new DecimalLiteral(-1e21).toRDF(DF).value).toBe('-1000000000000000000000.0');
        expect(new DecimalLiteral(2 ** 80).toRDF(DF).value).toBe('1208925819614629174706176.0');
      });

      it('should not fail on non-finite numbers', () => {
        expect(() => new DecimalLiteral(Number.POSITIVE_INFINITY).toRDF(DF)).not.toThrow();
      });
    });

    describe.each([
      [ 'doubles', (val: number) => new DoubleLiteral(val) ],
      [ 'floats', (val: number) => new FloatLiteral(val) ],
    ])('like %s', (_, createLiteral) => {
      it('should properly express NaN', () => {
        const num = createLiteral(Number.NaN);
        expect(num.toRDF(DF).value).toBe('NaN');
      });

      it('should properly express positive infinity', () => {
        const num = createLiteral(Number.POSITIVE_INFINITY);
        expect(num.toRDF(DF).value).toBe('INF');
      });

      it('should properly express negative infinity', () => {
        const num = createLiteral(Number.NEGATIVE_INFINITY);
        expect(num.toRDF(DF).value).toBe('-INF');
      });

      it('should properly express zero', () => {
        const num = createLiteral(0);
        expect(num.toRDF(DF).value).toBe('0.0E0');
      });

      it('should properly express negative zero', () => {
        const num = createLiteral(-0);
        expect(num.toRDF(DF).value).toBe('-0.0E0');
      });

      it('should properly express large positive finite values', () => {
        const num = createLiteral(1100);
        expect(num.toRDF(DF).value).toBe('1.1E3');
      });

      it('should properly express small positive finite values', () => {
        const num = createLiteral(0.01);
        expect(num.toRDF(DF).value).toBe('1.0E-2');
      });

      it('should properly express large negative finite values', () => {
        const num = createLiteral(-1100);
        expect(num.toRDF(DF).value).toBe('-1.1E3');
      });

      it('should properly express small negative finite values', () => {
        const num = createLiteral(-0.01);
        expect(num.toRDF(DF).value).toBe('-1.0E-2');
      });
    });
  });
});
