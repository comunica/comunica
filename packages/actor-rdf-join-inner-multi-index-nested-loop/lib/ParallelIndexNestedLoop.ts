import type { Bindings, BindingsStream, IQueryBindingsOptions, IQuerySource } from '@comunica/types';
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
 * Decode the encoded terms of the given bindings in the given sources.
 * @return A promise if data had to be loaded, or undefined.
 */
export function decodeBlock(
  block: Bindings[],
  sources: IQuerySource[],
  variables?: RDF.Variable[],
): Promise<void> | undefined {
  const terms: RDF.Term[] = [];
  for (const bindings of block) {
    if (variables) {
      for (const variable of variables) {
        const term = bindings.get(variable);
        if (term) {
          terms.push(term);
        }
      }
    } else {
      for (const term of bindings.values()) {
        terms.push(term);
      }
    }
  }
  if (terms.length === 0) {
    return undefined;
  }
  const loads: Promise<void>[] = [];
  for (const source of sources) {
    const loading = source.decodeTerms?.(terms);
    if (loading) {
      loads.push(loading);
    }
  }
  return loads.length > 0 ? Promise.all(loads).then(() => {}) : undefined;
}

/**
 * Joins the input with the lookups level by level, passing blocks of bindings between levels.
 * Each level looks up blocks with up to `concurrency` blocks in flight, and looks up identical operations once.
 * Blocks are passed to sources that look up operations together, and are otherwise looked up one by one.
 * With `decoders`, lookups in those sources produce encoded terms, which are decoded before they are read:
 * the variables of the filters per level, the variables of lookups in other sources,
 * and the given variables that are read after the join, or else all.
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
  decoders?: IQuerySource[],
  filterVariables: RDF.Variable[][] = [],
  readVariables?: RDF.Variable[],
): BindingsStream {
  const encodedOptions: IQueryBindingsOptions = { encodedTerms: true };
  // Encoded terms are identified by object, as sources produce the same object for the same term,
  // and as reading their values would decode them
  const termIds = new WeakMap<RDF.Term, string>();
  let nextTermId = 0;
  const termKey = (term: RDF.Term): string => {
    if (!decoders?.some(source => source.isEncodedTerm?.(term))) {
      return termToString(term);
    }
    let id = termIds.get(term);
    if (id === undefined) {
      // Starts with a character that terms as strings do not start with
      id = `\u0000${nextTermId++}`;
      termIds.set(term, id);
    }
    return id;
  };
  const bind = (operation: Algebra.Operation, bindings: Bindings): Algebra.Operation =>
    isKnownOperation(operation, Algebra.Types.PATTERN) ?
      algebraUtils.copyMetadata(algebraFactory.createPattern(
        materializeTerm(operation.subject, bindings),
        materializeTerm(operation.predicate, bindings),
        materializeTerm(operation.object, bindings),
        materializeTerm(operation.graph, bindings),
      ), operation) :
      materializeOperation(operation, bindings, algebraFactory, bindingsFactory!);

  // Joins a block with the results of its lookups
  const lookupBlock = (
    lookup: IIndexNestedLoopLookup,
    levelFilters: ((bindings: Bindings) => boolean)[] | undefined,
    key: (parent: Bindings, index: number) => unknown,
    input: Bindings[],
  ): AsyncIterator<Bindings[]> => {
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
    const { source, context } = lookup;
    const options = decoders?.includes(source) ? encodedOptions : undefined;
    const results = source.queryBindingsBatch?.(operations, context, options) ??
      Promise.all(operations.map(operation => source.queryBindingsSynchronous?.(operation, context, options) ??
        source.queryBindings(operation, context, options).toArray()));
    return Array.isArray(results) ?
      join(results) :
      promisedIterator(results.then(join));
  };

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
        if (!value) {
          return '';
        }
        return termKey(value);
      }).join(' ');
    };
    // Filters read values, and so do lookups in other sources than those of the encoded terms
    const foreignDecoders = decoders?.filter(decoder => decoder !== lookup.source) ?? [];
    const decode = (input: Bindings[]): Promise<void> | undefined => {
      const filterDecoding = levelFilters && decoders ?
        decodeBlock(input, decoders, filterVariables[level]) :
        undefined;
      const lookupDecoding = foreignDecoders.length > 0 ? decodeBlock(input, foreignDecoders, variables) : undefined;
      return filterDecoding && lookupDecoding ?
        Promise.all([ filterDecoding, lookupDecoding ]).then(() => {}) :
        filterDecoding ?? lookupDecoding;
    };
    blocks = new MultiTransformIterator<Bindings[], Bindings[]>(new BlockIterator(blocks, blockSize, true), {
      autoStart: false,
      maxBufferSize: concurrency,
      multiTransform(input: Bindings[]): AsyncIterator<Bindings[]> {
        const decoding = decode(input);
        return decoding ?
          promisedIterator(decoding.then(() => lookupBlock(lookup, levelFilters, key, input))) :
          lookupBlock(lookup, levelFilters, key, input);
      },
    });
  }
  // Results are decoded before they are produced
  const output: BindingsStream = <BindingsStream> blocks.transform<Bindings>({
    transform(block, done, push) {
      const emit = (): void => {
        for (const bindings of block) {
          push(bindings);
        }
        done();
      };
      const decoding = decoders ? decodeBlock(block, decoders, readVariables) : undefined;
      if (decoding) {
        decoding.then(emit, (error: Error) => output.destroy(error));
      } else {
        emit();
      }
    },
  });
  return output;
}
