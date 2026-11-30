import { ArrayIterator } from 'asynciterator';
import { CloseOnFirstErrorIterator } from '../lib/CloseOnFirstErrorIterator';

describe('CloseOnFirstErrorIterator', () => {
  let source: ArrayIterator<number>;
  let iterator: CloseOnFirstErrorIterator<number>;

  beforeEach(() => {
    source = new ArrayIterator([ 1, 2, 3 ], { autoStart: false });
    iterator = new CloseOnFirstErrorIterator(source);
  });

  it('passes through all items of its source', async() => {
    await expect(iterator.toArray()).resolves.toEqual([ 1, 2, 3 ]);
  });

  it('ends when its source already ended', async() => {
    const endedSource = new ArrayIterator<number>([], { autoStart: false });
    await endedSource.toArray();
    await expect(new CloseOnFirstErrorIterator(endedSource).toArray()).resolves.toEqual([]);
  });

  it('emits the first error of its source once, and then ends without further items', async() => {
    const onData = jest.fn();
    const onError = jest.fn();
    iterator.on('error', onError);
    expect(iterator.read()).toBe(1);

    source.emit('error', new Error('first'));
    source.emit('error', new Error('second'));
    expect(iterator.read()).toBeNull();
    iterator.on('data', onData);
    await new Promise(resolve => iterator.once('end', resolve));

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(new Error('first'));
    expect(onData).not.toHaveBeenCalled();
    expect(source.destroyed).toBe(true);
  });

  it('destroys its source when destroyed', () => {
    iterator.destroy();
    expect(source.destroyed).toBe(true);
  });

  it('ignores errors of its source after it was destroyed', () => {
    const onError = jest.fn();
    iterator.on('error', onError);
    iterator.destroy();

    expect(() => source.emit('error', new Error('late'))).not.toThrow();
    expect(onError).not.toHaveBeenCalled();
  });
});
