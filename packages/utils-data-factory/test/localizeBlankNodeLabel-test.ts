import { localizeBlankNodeLabel } from '../lib';

describe('localizeBlankNodeLabel', () => {
  it('should append the counter to the label', () => {
    expect(localizeBlankNodeLabel('a', 1)).toBe('a_1');
  });

  it('should distinguish labels and counters that concatenate to the same string', () => {
    expect(localizeBlankNodeLabel('a', 11)).not.toBe(localizeBlankNodeLabel('a1', 1));
  });
});
