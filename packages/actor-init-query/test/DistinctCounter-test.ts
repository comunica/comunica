import { DistinctCounter } from '../lib/DistinctCounter';

describe('DistinctCounter', () => {
  it('should be empty initially', () => {
    expect(new DistinctCounter().size).toBe(0);
  });

  it('should count distinct strings', () => {
    const counter = new DistinctCounter();
    counter.add('a');
    counter.add('b');
    counter.add('a');
    counter.add('');
    counter.add('');
    expect(counter.size).toBe(3);
  });

  it('should count strings beyond its initial capacity', () => {
    const counter = new DistinctCounter();
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 10_000; i++) {
        counter.add(`http://example.org/${i}`);
      }
    }
    expect(counter.size).toBe(10_000);
  });

  it('should hash strings to 53-bit integers', () => {
    const hashes = new Set([ '', 'a', 'b', 'ab', 'ba', '"a"@en' ].map(value => DistinctCounter.hash(value)));
    expect(hashes.size).toBe(6);
    for (const hash of hashes) {
      expect(Number.isSafeInteger(hash)).toBe(true);
      expect(hash).toBeGreaterThanOrEqual(0);
    }
    expect(DistinctCounter.hash('a')).toBe(DistinctCounter.hash('a'));
  });
});
