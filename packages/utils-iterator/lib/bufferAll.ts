import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, TransformIterator } from 'asynciterator';

/**
 * An iterator that reads all items of the given iterator once it is first read,
 * and only emits them once all of them are known.
 */
export function bufferAll<T>(iterator: AsyncIterator<T>): AsyncIterator<T> {
  return new TransformIterator<T>(
    async() => new ArrayIterator(await iterator.toArray(), { autoStart: false }),
    { autoStart: false },
  );
}
