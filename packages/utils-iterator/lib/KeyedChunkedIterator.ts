import type { AsyncIterator, TransformIteratorOptions } from 'asynciterator';
import { ChunkedIterator } from './ChunkedIterator';

/**
 * Splits an iterator into chunks with at most a given number of distinct keys.
 *
 * In contrast to ChunkedIterator, this tries to fill up chunks based on distinct keys,
 * instead of just any items.
 * Items without key count as distinct, as do all items of a chunk with such an item.
 *
 * The number of items that is considered per chunk is limited.
 * This limit starts at the number of distinct keys, and doubles with each chunk up to a maximum,
 * so that the first chunks are not delayed by waiting for items with new keys.
 *
 * The number of distinct keys can also double with each chunk up to a maximum,
 * so that many items are split into few chunks, while the first chunks remain small.
 */
export class KeyedChunkedIterator<T> extends ChunkedIterator<T> {
  protected readonly maxChunkSize: number;
  protected readonly getKey: (item: T) => string | undefined;
  protected readonly keys = new Set<string>();
  protected hasItemWithoutKey = false;
  protected chunkSizeLimit: number;
  protected readonly maxBlockSize: number;
  protected blockSizeLimit: number;

  /**
   * @param source The iterator to split.
   * @param blockSize The maximum number of distinct keys in the first chunk.
   * @param maxChunkSize The maximum number of items to consider per chunk.
   * @param getKey The key of an item, or undefined if it has none.
   * @param options The options of the iterator.
   * @param maxBlockSize The maximum number of distinct keys per chunk,
   * up to which this blockSize doubles with each chunk.
   */
  public constructor(
    source: AsyncIterator<T>,
    blockSize: number,
    maxChunkSize: number,
    getKey: (item: T) => string | undefined,
    options?: TransformIteratorOptions<T>,
    maxBlockSize = blockSize,
  ) {
    super(source, blockSize, options);
    this.maxChunkSize = maxChunkSize;
    this.chunkSizeLimit = Math.min(blockSize, maxChunkSize);
    this.getKey = getKey;
    this.maxBlockSize = maxBlockSize;
    this.blockSizeLimit = blockSize;
  }

  protected override consumeChunkAsIterator(): AsyncIterator<T> {
    this.keys.clear();
    this.hasItemWithoutKey = false;
    this.chunkSizeLimit = Math.min(this.chunkSizeLimit * 2, this.maxChunkSize);
    this.blockSizeLimit = Math.min(this.blockSizeLimit * 2, this.maxBlockSize);
    return super.consumeChunkAsIterator();
  }

  protected override _transform(item: T, done: () => void, push: (i: AsyncIterator<T>) => void): void {
    // A chunk is completed before an item that exceeds its distinct keys, so items with the same key stay together
    const key = this.getKey(item);
    if (this.countDistinctWith(key) > this.blockSizeLimit) {
      push(this.consumeChunkAsIterator());
    }
    if (key === undefined) {
      this.hasItemWithoutKey = true;
    } else {
      this.keys.add(key);
    }
    this.chunk.push(item);
    if (this.chunk.length >= this.chunkSizeLimit) {
      push(this.consumeChunkAsIterator());
    }
    done();
  }

  /**
   * The number of distinct keys of the current chunk, if it would include an item with the given key.
   * @param key The key of an item, or undefined if it has none.
   */
  protected countDistinctWith(key: string | undefined): number {
    if (key === undefined || this.hasItemWithoutKey) {
      return this.chunk.length + 1;
    }
    return this.keys.size + (this.keys.has(key) ? 0 : 1);
  }
}
