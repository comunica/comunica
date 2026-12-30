import { PassThrough } from 'node:stream';
import { ArrayIterator, TransformIterator, wrap } from 'asynciterator';
import { bufferAll } from '../lib/bufferAll';

describe('bufferAll', () => {
  it('should emit all items in order', async() => {
    await expect(bufferAll(new ArrayIterator([ 1, 2, 3 ], { autoStart: false }))().toArray())
      .resolves.toEqual([ 1, 2, 3 ]);
  });

  it('should emit no items for an empty iterator', async() => {
    await expect(bufferAll(new ArrayIterator([], { autoStart: false }))().toArray()).resolves.toEqual([]);
  });

  it('should only read its iterator once it is read', async() => {
    const iterator = new ArrayIterator([ 1 ], { autoStart: false });
    const toArray = jest.spyOn(iterator, 'toArray');
    const buffered = bufferAll(iterator)();
    await new Promise(setImmediate);
    expect(toArray).not.toHaveBeenCalled();
    await expect(buffered.toArray()).resolves.toEqual([ 1 ]);
    expect(toArray).toHaveBeenCalledTimes(1);
  });

  it('should read its iterator once for all created iterators', async() => {
    const iterator = new ArrayIterator([ 1, 2 ], { autoStart: false });
    const toArray = jest.spyOn(iterator, 'toArray');
    const createBuffered = bufferAll(iterator);
    await expect(Promise.all([ createBuffered().toArray(), createBuffered().toArray() ]))
      .resolves.toEqual([[ 1, 2 ], [ 1, 2 ]]);
    await expect(createBuffered().toArray()).resolves.toEqual([ 1, 2 ]);
    expect(toArray).toHaveBeenCalledTimes(1);
  });

  it('should emit nothing before its iterator ends', async() => {
    const input = new PassThrough({ objectMode: true });
    const buffered = bufferAll(wrap<number>(input))();
    const items: number[] = [];
    buffered.on('data', item => items.push(item));
    input.write(1);
    input.write(2);
    await new Promise(setImmediate);
    expect(items).toEqual([]);
    input.end();
    await new Promise(resolve => buffered.on('end', resolve));
    expect(items).toEqual([ 1, 2 ]);
  });

  it('should pass on errors of its iterator', async() => {
    const iterator = new TransformIterator<number>(() => Promise.reject(new Error('failed')), { autoStart: false });
    await expect(bufferAll(iterator)().toArray()).rejects.toThrow('failed');
  });

  it('should only emit an earlier error of its iterator on the created iterators that are read', async() => {
    const iterator = new ArrayIterator([ 1 ], { autoStart: false });
    const createBuffered = bufferAll(iterator);
    const unreadListener = jest.fn();
    createBuffered().on('error', unreadListener);
    iterator.emit('error', new Error('failed'));
    await expect(createBuffered().toArray()).rejects.toThrow('failed');
    expect(unreadListener).not.toHaveBeenCalled();
  });
});
