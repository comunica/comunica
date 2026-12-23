import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
import { ActionContext } from '@comunica/core';
import type { Bindings } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { PathWalker } from '../lib/PathWalker';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory(DF);

describe('PathWalker', () => {
  const predicate = AF.createLink(DF.namedNode('p'));
  const context = new ActionContext();
  let edges: Record<string, string[]>;
  let createStream: (values: string[]) => AsyncIterator<Bindings>;
  let mediate: jest.Mock;
  let walker: PathWalker;

  function node(value: string): RDF.NamedNode {
    return DF.namedNode(value);
  }

  async function walk(start: string, reached = start, graph = 'g'): Promise<string[]> {
    return (await walker.walk(node(start), node(reached), node(graph)).toArray()).map(term => term.value).sort();
  }

  beforeEach(() => {
    edges = {};
    createStream = values => new ArrayIterator<Bindings>(
      values.map(value => BF.bindings([[ DF.variable('b'), node(value) ]])),
      { autoStart: false },
    );
    mediate = jest.fn(async({ operation }: { operation: Algebra.Path }) => ({
      type: 'bindings',
      bindingsStream: createStream(edges[operation.subject.value] ?? []),
    }));
    walker = new PathWalker(AF, predicate, context, <MediatorQueryOperation> <any> { mediate });
  });

  it('should walk over cycles', async() => {
    edges = { a: [ 'b', 'c' ], b: [ 'a', 'd' ], d: [ 'd' ]};
    await expect(walk('a')).resolves.toEqual([ 'a', 'b', 'c', 'd' ]);
    expect(mediate).toHaveBeenCalledTimes(4);
    expect(mediate).toHaveBeenCalledWith({
      operation: AF.createPath(node('a'), predicate, DF.variable('b'), node('g')),
      context,
    });
  });

  it('should look up neighbours only once for multiple walks', async() => {
    edges = { a: [ 'c' ], b: [ 'c' ], c: [ 'd' ]};
    await expect(walk('a')).resolves.toEqual([ 'a', 'c', 'd' ]);
    await expect(walk('b')).resolves.toEqual([ 'b', 'c', 'd' ]);
    expect(mediate).toHaveBeenCalledTimes(4);
  });

  it('should not return terms again for the same start', async() => {
    edges = { a: [ 'b', 'c' ], b: [ 'd' ], c: [ 'd' ], d: [ 'e' ]};
    await expect(walk('a', 'b')).resolves.toEqual([ 'b', 'd', 'e' ]);
    await expect(walk('a', 'c')).resolves.toEqual([ 'c' ]);
    await expect(walk('a', 'd')).resolves.toEqual([]);
    await expect(walk('c', 'd')).resolves.toEqual([ 'd', 'e' ]);
  });

  it('should return all terms over concurrent walks for the same start', async() => {
    edges = { a: [ 'b', 'c' ], b: [ 'd' ], c: [ 'd' ], d: [ 'e' ]};
    const results = await Promise.all([ walk('a', 'b'), walk('a', 'c') ]);
    expect(results.flat().sort()).toEqual([ 'b', 'c', 'd', 'e' ]);
  });

  it('should walk separately over each graph', async() => {
    edges = { a: [ 'b' ]};
    await expect(walk('a', 'a', 'g1')).resolves.toEqual([ 'a', 'b' ]);
    await expect(walk('a', 'a', 'g2')).resolves.toEqual([ 'a', 'b' ]);
    expect(mediate).toHaveBeenCalledTimes(4);
  });

  it('should return more terms than fit in a buffer', async() => {
    edges = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [ `${i}`, [ `${i + 1}`, `${i + 2}` ]]));
    await expect(walk('0')).resolves.toHaveLength(502);
  });

  it('should limit the number of concurrent lookups', async() => {
    edges = { a: Array.from({ length: 2 * PathWalker.MAX_LOOKUPS }, (_, i) => `${i}`) };
    let running = 0;
    let maxRunning = 0;
    const mediateActual = mediate.getMockImplementation()!;
    mediate.mockImplementation(async(action) => {
      maxRunning = Math.max(maxRunning, ++running);
      await new Promise(setImmediate);
      running--;
      return mediateActual(action);
    });
    await expect(walk('a')).resolves.toHaveLength(2 * PathWalker.MAX_LOOKUPS + 1);
    expect(maxRunning).toBe(PathWalker.MAX_LOOKUPS);
  });

  it('should emit errors of lookups', async() => {
    edges = { a: [ 'b', 'c' ]};
    const mediateActual = mediate.getMockImplementation()!;
    mediate.mockImplementation(async(action) => {
      if (action.operation.subject.value === 'b') {
        throw new Error('lookup error');
      }
      return mediateActual(action);
    });
    await expect(walk('a')).rejects.toThrow('lookup error');
  });

  it('should ignore lookups that finish after a walk was destroyed', async() => {
    edges = { a: [ 'b' ]};
    const iterator = walker.walk(node('a'), node('a'), node('g'));
    const mediateActual = mediate.getMockImplementation()!;
    mediate.mockImplementation(async(action) => {
      iterator.destroy();
      return mediateActual(action);
    });
    const onData = jest.fn();
    iterator.on('data', onData);
    await new Promise(setImmediate);
    expect(iterator.destroyed).toBe(true);
    expect(mediate).toHaveBeenCalledTimes(1);
    expect(onData).toHaveBeenCalledTimes(1);
  });

  it('should destroy running lookups', async() => {
    const bindingsStream = new BufferedIterator<Bindings>({ autoStart: false });
    createStream = () => bindingsStream;
    const iterator = walker.walk(node('a'), node('a'), node('g'));
    iterator.on('data', () => {
      // Start the walk
    });
    await new Promise(setImmediate);
    expect(bindingsStream.destroyed).toBe(false);
    walker.destroy();
    expect(bindingsStream.destroyed).toBe(true);
  });
});
