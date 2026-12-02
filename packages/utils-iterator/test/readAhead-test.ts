import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { readAhead } from '../lib/readAhead';

/**
 * An iterator that produces its items asynchronously, one at a time, and optionally an error after them.
 */
class SlowIterator<T> extends BufferedIterator<T> {
  private index = 0;

  public constructor(private readonly items: T[], private readonly error?: Error) {
    super({ autoStart: false, maxBufferSize: 1 });
  }

  protected override _read(count: number, done: () => void): void {
    setImmediate(() => {
      if (this.index < this.items.length) {
        this._push(this.items[this.index++]);
      } else if (this.error) {
        this.destroy(this.error);
      } else {
        this.close();
      }
      done();
    });
  }
}

describe('readAhead', () => {
  it('reads all items of an iterator that ends within the limit', async() => {
    const { items, ended, iterator } = await readAhead(new ArrayIterator([ 1, 2, 3 ], { autoStart: false }), 10);
    expect(items).toEqual([ 1, 2, 3 ]);
    expect(ended).toBe(true);
    await expect(iterator.toArray()).resolves.toEqual([ 1, 2, 3 ]);
  });

  it('reads all items of an empty iterator', async() => {
    const { items, ended, iterator } = await readAhead(new ArrayIterator<number>([], { autoStart: false }), 10);
    expect(items).toEqual([]);
    expect(ended).toBe(true);
    await expect(iterator.toArray()).resolves.toEqual([]);
  });

  it('reads up to the limit of an iterator that has more items', async() => {
    const original = new ArrayIterator([ 1, 2, 3, 4, 5 ], { autoStart: false });
    const { items, ended, iterator } = await readAhead(original, 2);
    expect(items).toEqual([ 1, 2 ]);
    expect(ended).toBe(false);
    await expect(iterator.toArray()).resolves.toEqual([ 1, 2, 3, 4, 5 ]);
  });

  it('waits for the items of an asynchronous iterator', async() => {
    const { items, ended, iterator } = await readAhead(new SlowIterator([ 1, 2, 3 ]), 10);
    expect(items).toEqual([ 1, 2, 3 ]);
    expect(ended).toBe(true);
    await expect(iterator.toArray()).resolves.toEqual([ 1, 2, 3 ]);
  });

  it('stops at the limit of an asynchronous iterator', async() => {
    const { items, ended, iterator } = await readAhead(new SlowIterator([ 1, 2, 3, 4 ]), 2);
    expect(items).toEqual([ 1, 2 ]);
    expect(ended).toBe(false);
    await expect(iterator.toArray()).resolves.toEqual([ 1, 2, 3, 4 ]);
  });

  it('rejects if the iterator emits an error', async() => {
    await expect(readAhead(new SlowIterator([ 1 ], new Error('readAhead error')), 10)).rejects
      .toThrow('readAhead error');
  });

  it('removes its listeners once it is done', async() => {
    const original = new SlowIterator([ 1, 2, 3 ]);
    await readAhead(original, 10);
    expect(original.listenerCount('readable')).toBe(0);
    expect(original.listenerCount('end')).toBe(0);
    expect(original.listenerCount('error')).toBe(0);
  });

  it('destroys the original iterator when the returned iterator is destroyed', async() => {
    const original = new ArrayIterator([ 1, 2, 3 ], { autoStart: false });
    const { iterator } = await readAhead(original, 1);
    iterator.destroy();
    expect(original.destroyed).toBe(true);
  });
});
