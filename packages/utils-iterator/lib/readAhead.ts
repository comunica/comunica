import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator } from 'asynciterator';

/**
 * The result of reading ahead in an iterator.
 */
export interface IReadAhead<T> {
  /**
   * The items that were read.
   */
  items: T[];
  /**
   * If the iterator ended within the items that were read.
   */
  ended: boolean;
  /**
   * An iterator over all items of the original iterator, including the items that were read.
   */
  iterator: AsyncIterator<T>;
}

/**
 * Read up to the given number of items from an iterator.
 * The original iterator must not be used anymore afterwards, only the returned iterator.
 * @param iterator An iterator.
 * @param limit The maximum number of items to read.
 * @return The items that were read, and an iterator over all items.
 */
export function readAhead<T>(iterator: AsyncIterator<T>, limit: number): Promise<IReadAhead<T>> {
  return new Promise((resolve, reject) => {
    const items: T[] = [];
    const cleanup = (): void => {
      iterator.removeListener('readable', read);
      iterator.removeListener('end', read);
      iterator.removeListener('error', onError);
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    function read(): void {
      while (items.length < limit) {
        const item = iterator.read();
        if (item === null) {
          break;
        }
        items.push(item);
      }
      if (iterator.done) {
        cleanup();
        resolve({ items, ended: true, iterator: new ArrayIterator(items, { autoStart: false }) });
      } else if (items.length >= limit) {
        cleanup();
        resolve({ items, ended: false, iterator: iterator.prepend(items) });
      }
    }
    iterator.on('readable', read);
    iterator.on('end', read);
    iterator.on('error', onError);
    read();
  });
}
