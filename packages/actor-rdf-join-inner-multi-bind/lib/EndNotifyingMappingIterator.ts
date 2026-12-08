import type { AsyncIterator } from 'asynciterator';
import { MappingIterator } from 'asynciterator';

/**
 * A mapping iterator that calls a callback once it ended, also when it was closed or destroyed early.
 */
export class EndNotifyingMappingIterator<S, D = S> extends MappingIterator<S, D> {
  public constructor(
    source: AsyncIterator<S>,
    map: (item: S) => D,
    private readonly onEnd: () => void,
  ) {
    super(source, map);
  }

  protected override _end(destroy: boolean): void {
    super._end(destroy);
    this.onEnd();
  }
}
