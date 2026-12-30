import type { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import type { HdtDataset } from 'hdt-js';
import { DataFactory } from 'rdf-data-factory';
import {
  CliArgsHandlerHdt,
  createDataset,
  emitEnd,
  HdtDatasetStore,
  inDefaultGraph,
  parseFiles,
} from '../lib/performanceEndpointHdt';

const DF = new DataFactory();

function quad(subject: string, graph?: string): RDF.Quad {
  return DF.quad(
    DF.namedNode(`ex:${subject}`),
    DF.namedNode('ex:p'),
    DF.namedNode('ex:o'),
    graph ? DF.namedNode(graph) : DF.defaultGraph(),
  );
}

function ended(emitter: EventEmitter): Promise<void> {
  return new Promise((resolve, reject) => emitter.on('end', resolve).on('error', reject));
}

async function subjects(store: HdtDatasetStore): Promise<string[]> {
  return (await store.match().toArray()).map(result => result.subject.value).sort();
}

describe('performanceEndpointHdt', () => {
  let dir: string;
  let datasets: HdtDataset[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'performance-endpoint-hdt-test-'));
    datasets = [];
  });

  afterEach(async() => {
    await Promise.all(datasets.map(dataset => dataset.close()));
    rmSync(dir, { recursive: true, force: true });
  });

  async function create(...names: string[]): Promise<HdtDatasetStore> {
    const file = join(dir, 'dataset.nt');
    writeFileSync(file, names.map(name => `<ex:${name}> <ex:p> <ex:o> .\n`).join(''));
    const dataset = await createDataset(join(dir, 'dataset'), [ file ]);
    datasets.push(dataset);
    return new HdtDatasetStore(dataset);
  }

  describe('emitEnd', () => {
    it('emits end once the promise resolves', async() => {
      await expect(ended(emitEnd(Promise.resolve()))).resolves.toBeUndefined();
    });

    it('emits an error if the promise rejects', async() => {
      await expect(ended(emitEnd(Promise.reject(new Error('failed'))))).rejects.toThrow('failed');
    });
  });

  describe('inDefaultGraph', () => {
    it('produces the quads of the default graph', async() => {
      const quads: RDF.Quad[] = [];
      for await (const result of inDefaultGraph(new ArrayIterator([ quad('s1'), quad('s2') ], { autoStart: false }))) {
        quads.push(result);
      }
      expect(quads).toEqual([ quad('s1'), quad('s2') ]);
    });

    it('rejects quads of named graphs', async() => {
      const iterator = inDefaultGraph(new ArrayIterator([ quad('s1'), quad('s2', 'ex:g') ], { autoStart: false }));
      await expect(iterator.next()).resolves.toEqual({ done: false, value: quad('s1') });
      await expect(iterator.next()).rejects
        .toThrow('HDT datasets only have a default graph, but received a quad in the graph ex:g');
    });
  });

  describe('parseFiles', () => {
    it('parses files in order', async() => {
      const triples = join(dir, 'dataset.nt');
      writeFileSync(triples, '<ex:s1> <ex:p> <ex:o1> .\n');
      const turtle = join(dir, 'dataset.ttl');
      writeFileSync(turtle, '@prefix ex: <http://example.org/> .\nex:s2 ex:p ex:o2 , ex:o3 .\n');
      const quads: RDF.Quad[] = [];
      for await (const result of parseFiles([ triples, turtle ])) {
        quads.push(result);
      }
      expect(quads.map(result => result.object.value))
        .toEqual([ 'ex:o1', 'http://example.org/o2', 'http://example.org/o3' ]);
    });

    it('rejects on a missing file', async() => {
      await expect(parseFiles([ join(dir, 'missing.nt') ]).next()).rejects.toThrow('ENOENT');
    });

    it('rejects on an invalid file', async() => {
      const file = join(dir, 'invalid.nt');
      writeFileSync(file, '<ex:s> <ex:p> .\n');
      await expect(parseFiles([ file ]).next()).rejects.toThrow('Expected entity but got .');
    });
  });

  describe('createDataset', () => {
    it('replaces the files of the directory', async() => {
      mkdirSync(join(dir, 'dataset'));
      writeFileSync(join(dir, 'dataset', 'old.txt'), 'old');
      const store = await create('s1', 's2');
      expect(readdirSync(join(dir, 'dataset'))).not.toContain('old.txt');
      await expect(subjects(store)).resolves.toEqual([ 'ex:s1', 'ex:s2' ]);
    });
  });

  describe('HdtDatasetStore', () => {
    it('imports quads', async() => {
      const store = await create('s1');
      await ended(store.import(new ArrayIterator([ quad('s2') ], { autoStart: false })));
      await expect(subjects(store)).resolves.toEqual([ 'ex:s1', 'ex:s2' ]);
    });

    it('does not import quads of named graphs', async() => {
      const store = await create('s1');
      await expect(ended(store.import(new ArrayIterator([ quad('s2', 'ex:g') ], { autoStart: false }))))
        .rejects.toThrow('HDT datasets only have a default graph');
      await expect(subjects(store)).resolves.toEqual([ 'ex:s1' ]);
    });

    it('removes quads', async() => {
      const store = await create('s1', 's2');
      await ended(store.remove(new ArrayIterator([ quad('s1') ], { autoStart: false })));
      await expect(subjects(store)).resolves.toEqual([ 'ex:s2' ]);
    });

    it('removes matching quads', async() => {
      const store = await create('s1', 's2', 's3');
      await ended(store.removeMatches(DF.namedNode('ex:s2')));
      await expect(subjects(store)).resolves.toEqual([ 'ex:s1', 'ex:s3' ]);
    });

    it('deletes the default graph', async() => {
      const store = await create('s1', 's2');
      await ended(store.deleteGraph(DF.defaultGraph()));
      await expect(subjects(store)).resolves.toEqual([]);
    });

    it('deletes named graphs, which are empty', async() => {
      const store = await create('s1');
      await ended(store.deleteGraph(DF.namedNode('ex:g')));
      await ended(store.deleteGraph('ex:g'));
      await expect(subjects(store)).resolves.toEqual([ 'ex:s1' ]);
    });
  });

  describe('CliArgsHandlerHdt', () => {
    const cluster = { isPrimary: false, on: jest.fn() };
    const stderr = { write: jest.fn() };
    const exit = jest.fn();

    it('names the HDT endpoint in errors', () => {
      let check: (args: Record<string, any>) => boolean = () => true;
      const argumentsBuilder: any = {
        check: jest.fn((checkFunction) => {
          check = checkFunction;
          return argumentsBuilder;
        }),
      };
      new CliArgsHandlerHdt(cluster, stderr, exit, join(dir, 'dataset')).populateYargs(argumentsBuilder);
      expect(() => check({ workers: 2 }))
        .toThrow('The HDT endpoint only supports a single worker, as each worker has its own copy of the data');
    });

    it('creates a dataset from the sources in a worker', async() => {
      const file = join(dir, 'dataset.nt');
      writeFileSync(file, '<ex:s1> <ex:p> <ex:o> .\n');
      const context: Record<string, any> = { sources: [{ type: 'file', value: file }]};
      await new CliArgsHandlerHdt(cluster, stderr, exit, join(dir, 'dataset')).handleArgs({}, context);
      expect(context.sources).toHaveLength(1);
      const store: HdtDatasetStore = context.sources[0];
      expect(store).toBeInstanceOf(HdtDatasetStore);
      datasets.push(store.dataset);
      await expect(subjects(store)).resolves.toEqual([ 'ex:s1' ]);
    });

    it('rejects sources that are not files', async() => {
      const context: Record<string, any> = { sources: [{ type: 'sparql', value: 'http://example.org/sparql' }]};
      await expect(new CliArgsHandlerHdt(cluster, stderr, exit, join(dir, 'dataset')).handleArgs({}, context))
        .rejects.toThrow('The HDT endpoint only supports local files as sources');
    });
  });
});
