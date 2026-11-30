import { AsyncIterator } from 'asynciterator';

/**
 * An AsyncIterator that passes through the items of its source until the first error of that source.
 * This error is emitted once, after which this iterator ends normally and destroys its source.
 */
export class CloseOnFirstErrorIterator<T> extends AsyncIterator<T> {
  private readonly source: AsyncIterator<T>;

  /**
   * @param source The iterator to pass through.
   */
  public constructor(source: AsyncIterator<T>) {
    super();
    this.source = source;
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
    // Items that the source still produces after an error are not passed through
    const item = this.closed ? null : this.source.read();
    if (item === null) {
      this.readable = false;
    }
    return item;
  }

  protected override _end(destroy: boolean): void {
    // Destroying the source stops it from producing further items
    this.source.destroy();
    super._end(destroy);
  }
}
