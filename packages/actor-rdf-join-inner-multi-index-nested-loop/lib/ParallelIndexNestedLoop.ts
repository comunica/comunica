import type { Bindings, BindingsStream } from '@comunica/types';
import type { AlgebraFactory } from '@comunica/utils-algebra';
import { Algebra, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';
import type { BindingsFactory } from '@comunica/utils-bindings-factory';
import { materializeOperation, materializeTerm } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, MultiTransformIterator, TransformIterator } from 'asynciterator';
import { termToString } from 'rdf-string';
import type { IIndexNestedLoopLookup } from './IndexNestedLoopIterator';

/**
 * Groups items, or arrays of items, into arrays of about a given size.
 * Larger arrays are split, and smaller ones are joined, of which the last one may be smaller.
 */
export class BlockIterator<T> extends TransformIterator<T | T[], T[]> {
  private block: T[] = [];

  public constructor(
    source: AsyncIterator<T> | AsyncIterator<T[]>,
    private readonly size: number,
    private readonly arrays: boolean,
  ) {
    super(<AsyncIterator<T | T[]>> source, { autoStart: false });
  }

  protected override _transform(item: T | T[], done: () => void, push: (block: T[]) => void): void {
    const items = this.arrays ? <T[]> item : [ <T> item ];
    for (const value of items) {
      this.block.push(value);
      if (this.block.length >= this.size) {
        push(this.block);
        this.block = [];
      }
    }
    done();
  }

  protected override _flush(done: () => void): void {
    if (this.block.length > 0) {
      this._push(this.block);
      this.block = [];
    }
    done();
  }
}

/**
 * An iterator over the iterator of a promise, which may be read later than the promise rejects.
 * Rejections are emitted as errors once it is read, and are not unhandled before that.
 */
export function promisedIterator<T>(promise: Promise<AsyncIterator<T>>): AsyncIterator<T> {
  promise.catch(() => {
    // Emitted once the iterator is read
  });
  return new TransformIterator<T, T>(promise, { autoStart: false });
}

/**
 * Joins the input with the lookups level by level, passing blocks of bindings between levels.
 * Each level looks up blocks with up to `concurrency` blocks in flight, and looks up identical operations once.
 * Blocks are passed to sources that look up operations together, and are otherwise looked up one by one.
 * Optional lookups are not supported.
 */
export function createParallelIndexNestedLoop(
  input: BindingsStream,
  lookups: IIndexNestedLoopLookup[],
  algebraFactory: AlgebraFactory,
  bindingsFactory: BindingsFactory | undefined,
  filters: ((bindings: Bindings) => boolean)[][],
  concurrency: number,
  blockSize: number,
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
  let blocks: AsyncIterator<Bindings[]> = new BlockIterator<Bindings>(input, blockSize, false);
  for (const [ level, lookup ] of lookups.entries()) {
    const levelFilters = filters[level];
    // Lookups are identified by the values of their variables, and by term objects if they have one variable
    const variables = isKnownOperation(lookup.operation, Algebra.Types.PATTERN) ?
        [ lookup.operation.subject, lookup.operation.predicate, lookup.operation.object, lookup.operation.graph ]
          .filter((term): term is RDF.Variable => term.termType === 'Variable') :
      undefined;
    const key = (parent: Bindings, index: number): unknown => {
      if (!variables) {
        return index;
      }
      if (variables.length === 1) {
        return parent.get(variables[0]) ?? '';
      }
      return variables.map((variable) => {
        const value = parent.get(variable);
        return value ? termToString(value) : '';
      }).join(' ');
    };
    blocks = new MultiTransformIterator<Bindings[], Bindings[]>(new BlockIterator(blocks, blockSize, true), {
      autoStart: false,
      maxBufferSize: concurrency,
      multiTransform(input: Bindings[]): AsyncIterator<Bindings[]> {
        const block = levelFilters ? input.filter(bindings => levelFilters.every(filter => filter(bindings))) : input;
        if (block.length === 0) {
          return new ArrayIterator<Bindings[]>([], { autoStart: false });
        }
        const slots: number[] = [];
        const operations: Algebra.Operation[] = [];
        const keys = new Map<unknown, number>();
        // Counters instead of entries(), which allocate in this hot loop
        let index = 0;
        for (const element of block) {
          const operationKey = key(element, index++);
          let slot = keys.get(operationKey);
          if (slot === undefined) {
            slot = operations.length;
            keys.set(operationKey, slot);
            operations.push(bind(lookup.operation, element));
          }
          slots.push(slot);
        }
        const join = (results: Bindings[][]): AsyncIterator<Bindings[]> => {
          const joined: Bindings[] = [];
          let parentIndex = 0;
          for (const parent of block) {
            for (const result of results[slots[parentIndex++]]) {
              // Results of lookups that only bind unused variables are empty
              const merged = result.size === 0 ? parent : result.merge(parent);
              if (merged) {
                joined.push(merged);
              }
            }
          }
          return new ArrayIterator([ joined ], { autoStart: false });
        };
        const results = lookup.source.queryBindingsBatch?.(operations, lookup.context) ??
          Promise.all(operations.map(operation => lookup.source.queryBindingsSynchronous?.(operation, lookup.context) ??
            lookup.source.queryBindings(operation, lookup.context).toArray()));
        return Array.isArray(results) ?
          join(results) :
          promisedIterator(results.then(join));
      },
    });
  }
  return <BindingsStream> blocks.transform<Bindings>({
    transform(block, done, push) {
      for (const bindings of block) {
        push(bindings);
      }
      done();
    },
  });
}
