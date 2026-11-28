import { UnboundedSet } from '../lib/UnboundedSet';

describe('UnboundedSet', () => {
  it('should be empty initially', () => {
    expect(new UnboundedSet<string>().has('a')).toBe(false);
  });

  it('should only add absent values', () => {
    const set = new UnboundedSet<string>();
    expect(set.add('a')).toBe(true);
    expect(set.add('a')).toBe(false);
    expect(set.add('b')).toBe(true);
    expect(set.has('a')).toBe(true);
    expect(set.has('b')).toBe(true);
    expect(set.has('c')).toBe(false);
  });

  it('should spread values over multiple native sets', () => {
    const set = new UnboundedSet<number>(2);
    for (let value = 0; value < 5; value++) {
      expect(set.add(value)).toBe(true);
    }
    for (let value = 0; value < 5; value++) {
      expect(set.has(value)).toBe(true);
      expect(set.add(value)).toBe(false);
    }
    expect(set.has(5)).toBe(false);
    expect((<any>set).fullNativeSets.map((nativeSet: Set<number>) => nativeSet.size)).toEqual([ 2, 2 ]);
    expect((<any>set).currentNativeSet.size).toBe(1);
  });
});
