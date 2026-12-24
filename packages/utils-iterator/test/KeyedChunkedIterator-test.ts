import { ArrayIterator } from 'asynciterator';
import { KeyedChunkedIterator } from '../lib/KeyedChunkedIterator';

async function getChunks(
  items: string[],
  blockSize: number,
  maxChunkSize: number,
  maxBlockSize?: number,
): Promise<string[][]> {
  const chunks = new KeyedChunkedIterator(
    new ArrayIterator(items, { autoStart: false }),
    blockSize,
    maxChunkSize,
    item => item.startsWith('_') ? undefined : item[0],
    { autoStart: false },
    maxBlockSize,
  );
  return Promise.all((await chunks.toArray()).map(chunk => chunk.toArray()));
}

describe('KeyedChunkedIterator', () => {
  it('returns no chunks for an empty iterator', async() => {
    await expect(getChunks([], 2, 10)).resolves.toEqual([]);
  });

  it('returns chunks with at most the block size of distinct keys', async() => {
    await expect(getChunks([ 'a1', 'b1', 'c1', 'c2', 'b2', 'd1', 'e1' ], 2, 10)).resolves.toEqual([
      [ 'a1', 'b1' ],
      [ 'c1', 'c2', 'b2' ],
      [ 'd1', 'e1' ],
    ]);
  });

  it('starts with chunks of at most the block size of items, doubling up to the maximum chunk size', async() => {
    const items = [ 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', 'a11', 'a12' ];
    await expect(getChunks(items, 2, 5)).resolves.toEqual([
      [ 'a1', 'a2' ],
      [ 'a3', 'a4', 'a5', 'a6' ],
      [ 'a7', 'a8', 'a9', 'a10', 'a11' ],
      [ 'a12' ],
    ]);
  });

  it('starts with chunks of at most the maximum chunk size if it is below the block size', async() => {
    await expect(getChunks([ 'a1', 'b1', 'c1' ], 3, 2)).resolves.toEqual([
      [ 'a1', 'b1' ],
      [ 'c1' ],
    ]);
  });

  it('doubles the number of distinct keys per chunk up to the maximum block size', async() => {
    const items = [ ...'abcdefghijkl' ];
    await expect(getChunks(items, 1, 10, 3)).resolves.toEqual([
      [ 'a' ],
      [ 'b', 'c' ],
      [ 'd', 'e', 'f' ],
      [ 'g', 'h', 'i' ],
      [ 'j', 'k', 'l' ],
    ]);
  });

  it('counts items without key as distinct', async() => {
    await expect(getChunks([ '_1', '_2', '_3' ], 2, 10)).resolves.toEqual([
      [ '_1', '_2' ],
      [ '_3' ],
    ]);
  });

  it('counts all items of a chunk with an item without key as distinct', async() => {
    await expect(getChunks([ 'a1', 'a2', 'a3', 'a4', 'a5', '_1', 'a6', 'a7', 'a8' ], 2, 10)).resolves.toEqual([
      [ 'a1', 'a2' ],
      [ 'a3', 'a4', 'a5' ],
      [ '_1', 'a6' ],
      [ 'a7', 'a8' ],
    ]);
  });
});
