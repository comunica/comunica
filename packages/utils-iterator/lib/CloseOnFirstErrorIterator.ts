import { AsyncIterator } from 'asynciterator';

/**
 * An AsyncIterator that passes through the items of its source until the first error of that source.
 * This error is emitted once, after which this iterator ends normally and destroys its source.
 */
export class CloseOnFirstErrorIterator<T> extends AsyncIterator<T> {
  /**
   * @param source The iterator to pass through.
   */
  public constructor(private readonly source: AsyncIterator<T>) {
    super();
    source.on('readable', () => {
      this.readable = true;
    });
    source.on('end', () => this.close());
    // This listener is never removed, so that errors of the destroyed source are ignored instead of unhandled.
    source.on('error', (error: Error) => {
      if (!this.closed) {
        this.emit('error', error);
        this.close();
      }
    });
    if (source.done) {
      this.close();
    }
    this.readable = source.readable;
  }

  public override read(): T | null {
    // Closing ends asynchronously, and the source may error while reading, so drop items once closed
    const item = this.closed ? null : this.source.read();
    if (item !== null && !this.closed) {
      return item;
    }
    this.readable = false;
    // A source that is destroyed without an error emits no end event
    if (this.source.done) {
      this.close();
    }
    return null;
  }

  protected override _end(destroy: boolean): void {
    this.source.destroy();
    super._end(destroy);
  }
}
