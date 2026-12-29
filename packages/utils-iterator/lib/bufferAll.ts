import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, TransformIterator } from 'asynciterator';

/**
 * Buffer all items of an iterator, which is only read once any of the created iterators is read.
 * @param iterator The iterator to buffer, of which an error is only emitted by created iterators that are read.
 * @return A function that creates an iterator, which emits all items once all of them are known.
 */
export function bufferAll<T>(iterator: AsyncIterator<T>): () => AsyncIterator<T> {
  const failure = new Promise<never>((_, reject) => iterator.on('error', reject));
  failure.catch(() => {
    // The created iterators emit this error once they are read
  });

  let items: Promise<T[]> | undefined;
  const readItems = (): Promise<T[]> => items ??= Promise.race([ failure, iterator.toArray() ]);
  return () => new TransformIterator<T>(
    async() => new ArrayIterator(await readItems(), { autoStart: false }),
    { autoStart: false },
  );
}
