import arrayifyStream from 'arrayify-stream';
import { ArrayIterator } from 'asynciterator';
import { EndNotifyingMappingIterator } from '../lib/EndNotifyingMappingIterator';

describe('EndNotifyingMappingIterator', () => {
  it('should map all items and notify once it ended', async() => {
    const onEnd = jest.fn();
    const iterator = new EndNotifyingMappingIterator(
      new ArrayIterator([ 1, 2 ], { autoStart: false }),
      item => item * 10,
      onEnd,
    );
    await expect(arrayifyStream(iterator)).resolves.toEqual([ 10, 20 ]);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('should notify when it is closed early', async() => {
    const onEnd = jest.fn();
    const iterator = new EndNotifyingMappingIterator(
      new ArrayIterator([ 1, 2 ], { autoStart: false }),
      item => item,
      onEnd,
    );
    const ended = new Promise(resolve => iterator.on('end', resolve));
    iterator.close();
    await ended;
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('should notify when it is destroyed', () => {
    const onEnd = jest.fn();
    const iterator = new EndNotifyingMappingIterator(
      new ArrayIterator([ 1 ], { autoStart: false }),
      item => item,
      onEnd,
    );
    iterator.destroy();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
