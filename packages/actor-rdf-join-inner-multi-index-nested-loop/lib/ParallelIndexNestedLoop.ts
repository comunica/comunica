import type { Bindings, BindingsStream } from '@comunica/types';
import type { AlgebraFactory } from '@comunica/utils-algebra';
import { Algebra, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';
import type { BindingsFactory } from '@comunica/utils-bindings-factory';
import { materializeOperation, materializeTerm } from '@comunica/utils-query-operation';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, MultiTransformIterator, TransformIterator } from 'asynciterator';
import type { IIndexNestedLoopLookup } from './IndexNestedLoopIterator';

/**
 * Joins the input with the lookups level by level, with up to `concurrency` lookups per level in flight.
 * Lookups that a source answers synchronously skip the asynchronous path.
 * Optional lookups are not supported.
 */
export function createParallelIndexNestedLoop(
  input: BindingsStream,
  lookups: IIndexNestedLoopLookup[],
  algebraFactory: AlgebraFactory,
  bindingsFactory: BindingsFactory | undefined,
  filters: ((bindings: Bindings) => boolean)[][],
  concurrency: number,
): BindingsStream {
  const bind = (operation: Algebra.Operation, bindings: Bindings): Algebra.Operation =>
    isKnownOperation(operation, Algebra.Types.PATTERN) ?
      algebraUtils.copyMetadata(algebraFactory.createPattern(
        materializeTerm(operation.subject, bindings),
        materializeTerm(operation.predicate, bindings),
        materializeTerm(operation.object, bindings),
        materializeTerm(operation.graph, bindings),
      ), operation) :
      materializeOperation(operation, bindings, algebraFactory, bindingsFactory!);
  let stream: AsyncIterator<Bindings> = input;
  for (const [ level, lookup ] of lookups.entries()) {
    const levelFilters = filters[level];
    const filtered = levelFilters ? stream.filter(bindings => levelFilters.every(filter => filter(bindings))) : stream;
    stream = new MultiTransformIterator<Bindings, Bindings>(filtered, {
      autoStart: false,
      maxBufferSize: concurrency,
      multiTransform(parent: Bindings): AsyncIterator<Bindings> {
        const bound = bind(lookup.operation, parent);
        const results = lookup.source.queryBindingsSynchronous?.(bound, lookup.context);
        // Source streams are lazy, so asynchronous lookups are read right away to keep them in flight together.
        const stream = results ?
          new ArrayIterator(results, { autoStart: false }) :
          new TransformIterator<Bindings, Bindings>(lookup.source.queryBindings(bound, lookup.context).toArray()
            .then(list => new ArrayIterator(list, { autoStart: false })), { autoStart: false });
        return stream.map(result => result.merge(parent) ?? null);
      },
    });
  }
  return <BindingsStream> stream;
}
