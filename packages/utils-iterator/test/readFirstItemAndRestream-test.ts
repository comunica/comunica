import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, BufferedIterator, TransformIterator } from 'asynciterator';
import { deferErrorsUntilListened, readFirstItemAndRestream } from '../lib/readFirstItemAndRestream';

/**
 * A stream that produces one item, and then fails when reading ahead for the next one.
 */
class FailingAfterFirstItemIterator extends BufferedIterator<number> {
  private reads = 0;

  public constructor() {
    super({ autoStart: false });
  }

  public override _read(count: number, done: () => void): void {
    this.reads++;
    if (this.reads === 1) {
      this._push(1);
    } else {
      this.emit('error', new Error('second item failed'));
    }
    done();
  }
}

describe('readFirstItemAndRestream', () => {
  it('should restream an item that is available immediately', async() => {
    const stream = new ArrayIterator([ 1, 2 ], { autoStart: false });
    const restream = await readFirstItemAndRestream(stream);
    await expect(restream!.toArray()).resolves.toEqual([ 1, 2 ]);
  });

  it('should wait for an item that becomes available later', async() => {
    const stream = new TransformIterator<number>(
      Promise.resolve(new ArrayIterator([ 1, 2 ], { autoStart: false })),
      { autoStart: false },
    );
    const restream = await readFirstItemAndRestream(stream);
    await expect(restream!.toArray()).resolves.toEqual([ 1, 2 ]);
  });

  it('should be null for a stream that ends without items', async() => {
    const stream = new TransformIterator<number>(
      Promise.resolve(new ArrayIterator<number>([], { autoStart: false })),
      { autoStart: false },
    );
    await expect(readFirstItemAndRestream(stream)).resolves.toBeNull();
  });

  it('should be null for a stream that already ended', async() => {
    const stream = new ArrayIterator<number>([], { autoStart: false });
    await expect(stream.toArray()).resolves.toEqual([]);
    await expect(readFirstItemAndRestream(stream)).resolves.toBeNull();
  });

  it('should reject for a stream that fails before its first item', async() => {
    const stream = new TransformIterator<number>(Promise.reject(new Error('stream error')), { autoStart: false });
    await expect(readFirstItemAndRestream(stream)).rejects.toThrow('stream error');
  });

  it('should pass errors after the first item to the consumer of the restream', async() => {
    const restream = await readFirstItemAndRestream(new FailingAfterFirstItemIterator());
    await new Promise(resolve => setTimeout(resolve, 10));
    await expect(restream!.toArray()).rejects.toThrow('second item failed');
  });
});

describe('deferErrorsUntilListened', () => {
  let stream: AsyncIterator<number>;

  beforeEach(() => {
    stream = deferErrorsUntilListened(new ArrayIterator([ 1 ], { autoStart: false }));
  });

  it('should emit an error once an error listener is attached', async() => {
    stream.on('end', () => {});
    stream.emit('error', new Error('early error'));
    await expect(new Promise(resolve => stream.on('error', resolve))).resolves.toEqual(new Error('early error'));
  });

  it('should not emit anything without an error', async() => {
    const errorListener = jest.fn();
    stream.on('error', errorListener);
    await expect(stream.toArray()).resolves.toEqual([ 1 ]);
    expect(errorListener).not.toHaveBeenCalled();
  });
});
