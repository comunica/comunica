import { ANY_TERM_TYPES, TermTypeBit } from '../lib/IMetadata';

describe('IMetadata', () => {
  describe('ANY_TERM_TYPES', () => {
    it('should hold every term type bit', () => {
      const bits = Object.values(TermTypeBit).filter(value => typeof value === 'number');
      expect(ANY_TERM_TYPES).toBe(bits.reduce((termTypes, bit) => termTypes | bit, 0));
    });
  });
});
