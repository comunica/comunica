import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, TransformIterator } from 'asynciterator';

/**
 * Buffer all items of an iterator for multiple iterators, once the first of them is read.
 * @param iterator The iterator to buffer. The created iterators only emit its error once they are read.
 * @return A function that creates an iterator, which emits all items after the given iterator ends.
 */
export function bufferAll<T>(iterator: AsyncIterator<T>): () => AsyncIterator<T> {
  const failure = new Promise<never>((_, reject) => iterator.on('error', reject));
  failure.catch(() => {
    // The created iterators emit this error once they are read
  });

  let items: Promise<T[]> | undefined;
  return () => new TransformIterator<T>(async() => {
    items ??= Promise.race([ failure, iterator.toArray() ]);
    return new ArrayIterator(await items, { autoStart: false });
  }, { autoStart: false });
}
