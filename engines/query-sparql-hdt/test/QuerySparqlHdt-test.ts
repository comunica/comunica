import { createReadStream, statSync } from 'node:fs';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { QueryStringContext } from '@comunica/types';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { DataFactory } from 'rdf-data-factory';
import { QueryEngine } from '../lib/QueryEngine';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const assets = join(__dirname, 'assets');

/**
 * Serve the test assets, with range requests.
 */
function createAssetServer(): Server {
  return createServer((request, response) => {
    const path = join(assets, request.url!);
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      response.writeHead(404).end();
      return;
    }
    const match = /^bytes=(\d+)-(\d+)$/u.exec(request.headers.range ?? '');
    if (!match) {
      response.writeHead(200, { 'content-length': size });
      createReadStream(path).pipe(response);
      return;
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), size - 1);
    response.writeHead(206, { 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
    createReadStream(path, { start, end }).pipe(response);
  });
}

describe('System test: QuerySparqlHdt', () => {
  let engine: QueryEngine;

  beforeEach(() => {
    engine = new QueryEngine();
  });

  describe('over a local HDT file', () => {
    let context: QueryStringContext;

    beforeEach(() => {
      context = { sources: [{ type: 'hdt', value: join(assets, 'test.hdt') }]};
    });

    it('should return all triples', async() => {
      const bindings = await (await engine.queryBindings('SELECT * WHERE { ?s ?p ?o }', context)).toArray();
      expect(bindings).toHaveLength(5);
    });

    it('should evaluate joins', async() => {
      const bindings = await (await engine.queryBindings(`
        SELECT ?o WHERE {
          <http://example.org/s1> <http://example.org/q> ?x.
          ?x <http://example.org/p> ?o.
        }`, context)).toArray();
      expect(bindings).toEqualBindingsArray([
        BF.fromRecord({ o: DF.literal('b', 'en') }),
      ]);
    });

    it('should evaluate filters on literals', async() => {
      const bindings = await (await engine.queryBindings(`
        SELECT ?s WHERE {
          ?s <http://example.org/p> ?o.
          FILTER(?o > 2)
        }`, context)).toArray();
      expect(bindings).toEqualBindingsArray([
        BF.fromRecord({ s: DF.namedNode('http://example.org/s3') }),
      ]);
    });

    it('should count triples', async() => {
      const bindings = await (await engine.queryBindings('SELECT (COUNT(*) AS ?c) WHERE { ?s ?p ?o }', context))
        .toArray();
      expect(bindings[0].get('c')!.value).toBe('5');
    });

    it('should identify a path ending in .hdt without type', async() => {
      const bindings = await (await engine.queryBindings('SELECT * WHERE { ?s ?p ?o }', {
        sources: [ join(assets, 'test.hdt') ],
      })).toArray();
      expect(bindings).toHaveLength(5);
    });
  });

  describe('over a remote HDT file', () => {
    let server: Server;
    let url: string;

    beforeAll(async() => {
      server = createAssetServer();
      await new Promise<void>(resolve => server.listen(0, 'localhost', resolve));
      url = `http://localhost:${(<AddressInfo> server.address()).port}/test.hdt`;
    });

    afterAll(async() => {
      await new Promise(resolve => server.close(resolve));
    });

    it('should return all triples, requested through the HTTP actors', async() => {
      const fetch = jest.fn(globalThis.fetch);
      const context: QueryStringContext = { sources: [{ type: 'hdt', value: url }], fetch };
      const bindings = await (await engine.queryBindings('SELECT * WHERE { ?s ?p ?o }', context)).toArray();
      expect(bindings).toHaveLength(5);
      expect(fetch).toHaveBeenCalledWith(url, expect.anything());

      // The opened document is reused by later queries
      const requests = fetch.mock.calls.length;
      await expect((await engine.queryBindings('SELECT * WHERE { ?s ?p ?o }', context)).toArray())
        .resolves.toHaveLength(5);
      expect(fetch).toHaveBeenCalledTimes(requests);
    });

    it('should identify a URL ending in .hdt without type, and only request ranges', async() => {
      const fetch = jest.fn(globalThis.fetch);
      const bindings = await (await engine.queryBindings('SELECT * WHERE { ?s ?p ?o }', { sources: [ url ], fetch }))
        .toArray();
      expect(bindings).toHaveLength(5);
      expect(fetch).toHaveBeenCalledWith(url, expect.anything());
      for (const [ , init ] of fetch.mock.calls) {
        expect(new Headers(init?.headers).has('range')).toBe(true);
      }
    });
  });
});
