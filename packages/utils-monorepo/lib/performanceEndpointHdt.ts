// eslint-disable-next-line import/no-nodejs-modules
import { EventEmitter } from 'node:events';

// eslint-disable-next-line import/no-nodejs-modules
import { createReadStream, promises } from 'node:fs';

// eslint-disable-next-line import/no-nodejs-modules
import { pipeline } from 'node:stream';

import type * as RDF from '@rdfjs/types';
import { HdtDataset, HdtDatasetSource } from 'hdt-js';
import { StreamParser } from 'n3';
import type { IClusterLike } from './performanceEndpointMemory';
import { CliArgsHandlerMemory } from './performanceEndpointMemory';

/**
 * An RDF/JS store over an HDT dataset, which only has a default graph,
 * so that it can be both the source and the destination of updates.
 * Each import or removal is an update of the dataset, which writes a new generation of it to disk.
 */
export class HdtDatasetStore extends HdtDatasetSource implements RDF.Store {
  public import(stream: RDF.Stream): EventEmitter {
    return emitEnd(this.dataset.update({ insert: inDefaultGraph(stream) }));
  }

  public remove(stream: RDF.Stream): EventEmitter {
    return emitEnd(this.dataset.update({ delete: inDefaultGraph(stream) }));
  }

  public removeMatches(
    subject?: RDF.Term | null,
    predicate?: RDF.Term | null,
    object?: RDF.Term | null,
    graph?: RDF.Term | null,
  ): EventEmitter {
    return this.remove(this.match(subject, predicate, object, graph));
  }

  public deleteGraph(graph: RDF.Quad_Graph | string): EventEmitter {
    // Named graphs are always empty
    return emitEnd(typeof graph !== 'string' && graph.termType === 'DefaultGraph' ?
      this.dataset.clear() :
      Promise.resolve());
  }
}

/**
 * The quads of a stream, which must be in the default graph, as HDT datasets ignore graphs.
 * @param stream A stream of quads, which is async iterable.
 */
export async function* inDefaultGraph(stream: RDF.Stream): AsyncGenerator<RDF.Quad> {
  for await (const quad of <AsyncIterable<RDF.Quad>> <unknown> stream) {
    if (quad.graph.termType !== 'DefaultGraph') {
      throw new Error(`HDT datasets only have a default graph, but received a quad in the graph ${quad.graph.value}`);
    }
    yield quad;
  }
}

/**
 * An event emitter that emits end once the given promise resolves, or error if it rejects.
 * @param promise A promise.
 */
export function emitEnd(promise: Promise<unknown>): EventEmitter {
  const emitter = new EventEmitter();
  promise.then(() => emitter.emit('end'), (error: Error) => emitter.emit('error', error));
  return emitter;
}

/**
 * Parse RDF files into quads.
 * @param files The paths of N-Triples, N-Quads, Turtle or TriG files.
 */
export async function* parseFiles(files: string[]): AsyncGenerator<RDF.Quad> {
  for (const file of files) {
    // Errors of reading the file are errors of the parser
    const parser = pipeline(createReadStream(file), new StreamParser(), () => {
      // Errors are thrown by iterating over the parser
    });
    yield* parser;
  }
}

/**
 * Create an HDT dataset from RDF files, replacing any dataset that the directory has.
 * @param directory The directory of the dataset.
 * @param files The paths of N-Triples, N-Quads, Turtle or TriG files.
 */
export async function createDataset(directory: string, files: string[]): Promise<HdtDataset> {
  await promises.rm(directory, { recursive: true, force: true });
  return HdtDataset.create(directory, parseFiles(files));
}

/**
 * Handles the CLI arguments of a SPARQL endpoint over an HDT dataset that is created from local RDF files,
 * which can be updated, unlike the files themselves.
 *
 * Every worker creates the dataset again when it starts, which would revert all updates.
 * So only a single worker is allowed, and the endpoint stops instead of restarting it.
 */
export class CliArgsHandlerHdt extends CliArgsHandlerMemory {
  protected override readonly kind = 'HDT';

  public constructor(
    cluster: IClusterLike,
    stderr: { write: (message: string) => void },
    exit: (code: number) => void,
    private readonly directory: string,
  ) {
    super(cluster, stderr, exit);
  }

  protected override async loadSources(files: string[]): Promise<unknown[]> {
    return [ new HdtDatasetStore(await createDataset(this.directory, files)) ];
  }
}
