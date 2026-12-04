import { TypeURL } from '../../../lib';
import { INTEGER_RANGES, parseXSDDecimal, parseXSDFloat, parseXSDInteger } from '../../../lib/util/Parsing';
import { superTypeDictTable } from '../../../lib/util/TypeHandling';

describe('Parsing', () => {
  describe('INTEGER_RANGES', () => {
    it('has a range for every built-in datatype derived from xsd:integer', () => {
      const derivedTypes = Object.entries(superTypeDictTable)
        .filter(([ type, superTypes ]) => type !== TypeURL.XSD_INTEGER && TypeURL.XSD_INTEGER in superTypes)
        .map(([ type ]) => type);
      expect(Object.keys(INTEGER_RANGES).sort()).toEqual(derivedTypes.sort());
    });
  });

  describe('parseXSDInteger', () => {
    it.each([
      [ '12', 12 ],
      [ '+12', 12 ],
      [ '-0', -0 ],
      [ '\t12\n', 12 ],
      [ '1000000000000000000000', 1e21 ],
    ])('parses %j', (value, expected) => {
      expect(parseXSDInteger(value)).toBe(expected);
    });

    it.each([ '', '1.5', '1.', '1e3', '0x10', 'Infinity', '1 2', '\u00A012' ])('rejects %j', (value) => {
      expect(parseXSDInteger(value)).toBeUndefined();
    });

    it('checks the ranges of the given super types', () => {
      const byte = superTypeDictTable[TypeURL.XSD_BYTE];
      expect(parseXSDInteger('127', byte)).toBe(127);
      expect(parseXSDInteger('128', byte)).toBeUndefined();
      expect(parseXSDInteger('128')).toBe(128);
    });
  });

  describe('parseXSDDecimal', () => {
    it.each([
      [ '1.5', 1.5 ],
      [ '5.', 5 ],
      [ '-.5', -0.5 ],
      [ ' 12 ', 12 ],
    ])('parses %j', (value, expected) => {
      expect(parseXSDDecimal(value)).toBe(expected);
    });

    it.each([ '', '.', '1e3', '0x10', 'INF', 'NaN', '1.2.3' ])('rejects %j', (value) => {
      expect(parseXSDDecimal(value)).toBeUndefined();
    });
  });

  describe('parseXSDFloat', () => {
    it.each([
      [ '1E2', 100 ],
      [ '-.5e-1', -0.05 ],
      [ 'INF', Number.POSITIVE_INFINITY ],
      [ '+INF', Number.POSITIVE_INFINITY ],
      [ ' -INF\n', Number.NEGATIVE_INFINITY ],
      [ '\tNaN ', Number.NaN ],
      [ ' 1.5 ', 1.5 ],
    ])('parses %j', (value, expected) => {
      expect(parseXSDFloat(value)).toBe(expected);
    });

    it.each([ '', ' ', '1e', '0x10', 'Infinity', 'inf', '-NaN', '1 2' ])('rejects %j', (value) => {
      expect(parseXSDFloat(value)).toBeUndefined();
    });
  });
});
