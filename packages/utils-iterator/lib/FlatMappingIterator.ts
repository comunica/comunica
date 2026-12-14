import { AsyncIterator } from 'asynciterator';

/**
 * An iterator that synchronously maps each item of its source to an array of items, without an iterator per item.
 */
export class FlatMappingIterator<S, D> extends AsyncIterator<D> {
  private mappedItems: D[] = [];
  private mappedItemsIndex = 0;

  /**
   * @param source The iterator to read items from, which is destroyed when this iterator ends.
   * @param flatMap Maps an item of the source to the items to return for it.
   */
  public constructor(
    protected readonly source: AsyncIterator<S>,
    protected readonly flatMap: (item: S) => D[],
  ) {
    super();
    const setReadable = (): void => {
      this.readable = true;
    };
    // Close lazily on end, as items mapped from the last source item may still be pending.
    source.on('readable', setReadable);
    source.on('end', setReadable);
    source.on('error', error => this.emit('error', error));
    if (source.done) {
      this.close();
    } else {
      this.readable = source.readable;
    }
  }

  /**
   * Return the next pending mapped item, or map the next item of the source if none are pending.
   * @return The next item, or null if none is available yet.
   */
  public override read(): D | null {
    while (!this.done) {
      if (this.mappedItemsIndex < this.mappedItems.length) {
        return this.mappedItems[this.mappedItemsIndex++];
      }
      const item = this.source.read();
      if (item === null) {
        this.readable = false;
        if (this.source.done) {
          this.close();
        }
        return null;
      }
      this.mappedItems = this.flatMap(item);
      this.mappedItemsIndex = 0;
    }
    return null;
  }

  /**
   * Destroy the source when this iterator ends.
   * @param destroy If this iterator is destroyed.
   */
  protected override _end(destroy?: boolean): void {
    super._end(destroy);
    this.source.destroy();
  }
}
