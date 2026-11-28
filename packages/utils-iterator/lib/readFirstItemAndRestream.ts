import type { AsyncIterator } from 'asynciterator';

/**
 * Read the first item of a stream, and restore it in a new stream that produces all items.
 * @param stream A stream.
 * @return A stream producing all items of the given stream, or null if it ended without items.
 */
export function readFirstItemAndRestream<T>(stream: AsyncIterator<T>): Promise<AsyncIterator<T> | null> {
  return new Promise((resolve, reject) => {
    const removeListeners = (): void => {
      stream.removeListener('readable', tryRead);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onError);
    };
    const tryRead = (): void => {
      const item = stream.read();
      if (item !== null) {
        // Restream before removing the listeners, as reading ahead may already cause errors.
        const restream = deferErrorsUntilListened(stream.transform<T>({ prepend: [ item ], autoStart: false }));
        removeListeners();
        resolve(restream);
      } else if (stream.done) {
        onEnd();
      }
    };
    const onEnd = (): void => {
      removeListeners();
      resolve(null);
    };
    const onError = (error: Error): void => {
      removeListeners();
      reject(error);
    };
    stream.on('readable', tryRead);
    stream.on('end', onEnd);
    stream.on('error', onError);
    tryRead();
  });
}

/**
 * Hold back the first error of a stream until an error listener is attached, instead of throwing it.
 * @param stream A stream without error listeners.
 * @return The given stream.
 */
export function deferErrorsUntilListened<T>(stream: AsyncIterator<T>): AsyncIterator<T> {
  let deferredError: Error | undefined;
  const deferError = (error: Error): void => {
    deferredError ??= error;
  };
  const onNewListener = (event: string): void => {
    if (event === 'error') {
      stream.removeListener('newListener', onNewListener);
      stream.removeListener('error', deferError);
      if (deferredError) {
        // The new listener is only attached after this event
        queueMicrotask(() => stream.emit('error', deferredError));
      }
    }
  };
  stream.on('error', deferError);
  stream.on('newListener', onNewListener);
  return stream;
}
