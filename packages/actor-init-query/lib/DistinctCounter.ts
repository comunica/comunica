/**
 * Counts the distinct strings that are added to it.
 * Unlike a Set, it has no limit of 2^24 entries, and it takes less memory,
 * as it only keeps a 53-bit hash of each string, in an open-addressing hash table.
 * Strings with the same hash are counted once, but for 100 million strings, less than one such collision is expected.
 */
export class DistinctCounter {
  // A hash of 0 marks an empty slot, so the stored hashes are offset by 1.
  private hashes = new Float64Array(16);
  private count = 0;

  /**
   * The number of distinct strings that were added.
   */
  public get size(): number {
    return this.count;
  }

  /**
   * Add a string.
   * @param value A string.
   */
  public add(value: string): void {
    const hash = DistinctCounter.hash(value) + 1;
    if (DistinctCounter.insert(this.hashes, hash)) {
      this.count++;
      if (this.count * 2 > this.hashes.length) {
        this.grow();
      }
    }
  }

  /**
   * Compute a 53-bit hash of a string, based on the cyrb53 hash function.
   * @param value A string.
   * @return An integer from 0 up to 2^53.
   */
  public static hash(value: string): number {
    let h1 = 0xDEADBEEF;
    let h2 = 0x41C6CE57;
    for (let i = 0; i < value.length; i++) {
      const char = value.codePointAt(i)!;
      h1 = Math.imul(h1 ^ char, 2654435761);
      h2 = Math.imul(h2 ^ char, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }

  /**
   * Insert a hash into a hash table with linear probing.
   * @param hashes A hash table whose length is a power of two.
   * @param hash A non-zero hash.
   * @return If the hash was not in the table yet.
   */
  protected static insert(hashes: Float64Array, hash: number): boolean {
    const mask = hashes.length - 1;
    // The lowest 32 bits of the hash determine the slot
    let index = (hash >>> 0) & mask;
    let existing = hashes[index];
    while (existing !== 0) {
      if (existing === hash) {
        return false;
      }
      index = (index + 1) & mask;
      existing = hashes[index];
    }
    hashes[index] = hash;
    return true;
  }

  /**
   * Double the size of the hash table.
   */
  protected grow(): void {
    const hashes = new Float64Array(this.hashes.length * 2);
    for (const hash of this.hashes) {
      if (hash !== 0) {
        DistinctCounter.insert(hashes, hash);
      }
    }
    this.hashes = hashes;
  }
}
