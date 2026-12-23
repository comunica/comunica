import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { FlatMappingIterator } from '../lib/FlatMappingIterator';

describe('FlatMappingIterator', () => {
  const duplicateOdd = (item: number): number[] => item % 2 === 1 ? [ item, item ] : [];

  it('should flatten the mapped items in order', async() => {
    const iterator = new FlatMappingIterator(new ArrayIterator([ 1, 2, 3 ], { autoStart: false }), duplicateOdd);
    await expect(iterator.toArray()).resolves.toEqual([ 1, 1, 3, 3 ]);
  });

  it('should end for a source that already ended', async() => {
    const source = new ArrayIterator<number>([], { autoStart: false });
    await source.toArray();
    const iterator = new FlatMappingIterator(source, duplicateOdd);
    await expect(iterator.toArray()).resolves.toEqual([]);
  });

  describe('for a source that is not available yet', () => {
    let source: BufferedIterator<number>;
    let iterator: FlatMappingIterator<number, number>;
    beforeEach(() => {
      source = new BufferedIterator<number>({ autoStart: false });
      iterator = new FlatMappingIterator(source, duplicateOdd);
    });

    it('should wait for items', async() => {
      expect(iterator.read()).toBeNull();
      expect(iterator.readable).toBe(false);
      const items = iterator.toArray();
      (<any> source)._push(1);
      source.close();
      await expect(items).resolves.toEqual([ 1, 1 ]);
    });

    it('should return pending items after the source ended', async() => {
      (<any> source)._push(1);
      expect(iterator.read()).toBe(1);
      source.close();
      await new Promise(setImmediate);
      expect(iterator.done).toBe(false);
      await expect(iterator.toArray()).resolves.toEqual([ 1 ]);
    });

    it('should forward source errors', async() => {
      const items = iterator.toArray();
      source.emit('error', new Error('source failure'));
      await expect(items).rejects.toThrow('source failure');
    });

    it('should destroy its source when ended early', () => {
      iterator.destroy();
      expect(source.destroyed).toBe(true);
      expect(iterator.read()).toBeNull();
    });
  });
});
