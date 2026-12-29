/** @jest-environment setup-polly-jest/jest-environment-node */

import { once } from 'node:events';
import { Readable } from 'node:stream';
import { QuerySourceRdfJs } from '@comunica/actor-query-source-identify-rdfjs';
import { KeysHttpWayback, KeysInitQuery, KeysQuerySourceIdentify } from '@comunica/context-entries';
import { Logger } from '@comunica/types';
import type { ExtensionAggregator, QueryBindings, QueryStringContext } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import type { Bindings } from '@comunica/utils-bindings-factory';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { BlankNodeScoped } from '@comunica/utils-data-factory';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { stringify as stringifyStream } from '@jeswr/stream-to-string';
import type * as RDF from '@rdfjs/types';
import arrayifyStream from 'arrayify-stream';
import { ArrayIterator, wrap } from 'asynciterator';
import 'jest-rdf';
import '@comunica/utils-jest';
import { Store, StreamParser } from 'n3';
import { DataFactory } from 'rdf-data-factory';
import { RdfStore } from 'rdf-stores';
import { QueryEngine } from '../lib/QueryEngine';
import { fetch as cachedFetch } from './util';

const stringToStream = require('streamify-string');

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const factory = new AlgebraFactory();

globalThis.fetch = cachedFetch;

describe('System test: QuerySparql', () => {
  let engine: QueryEngine;
  beforeAll(() => {
    engine = new QueryEngine();
  });

  beforeEach(async() => {
    // Tests should not share HTTP state, such as the rate limiting that a test with a slow host leaves behind
    await engine.invalidateHttpCache();
  });

  /**
   * Create a fetch function that exposes each given store as a SPARQL endpoint.
   * @param endpoints A mapping from endpoint URLs to the stores they answer queries over.
   * @return A fetch function that answers the queries and service description requests of these endpoints.
   */
  function createSparqlEndpointsFetch(endpoints: Record<string, RdfStore>): typeof fetch {
    return async(input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : input);
      const query = url.searchParams.get('query') ??
        (init?.body ? new URLSearchParams(String(init.body)).get('query') : null);
      // Requests without a query are service description lookups
      if (!query) {
        return new Response('', { status: 200, headers: { 'content-type': 'text/turtle' }});
      }
      const { data } = await engine.resultToString(
        await engine.query(query, { sources: [ endpoints[`${url.origin}${url.pathname}`] ]}),
        'application/sparql-results+json',
      );
      return new Response(
        await stringifyStream(data),
        { status: 200, headers: { 'content-type': 'application/sparql-results+json' }},
      );
    };
  }

  describe('getResultMediaTypes', () => {
    it('prefers the standard SPARQL results formats over the generic JSON format', async() => {
      const mediaTypes = await engine.getResultMediaTypes();
      expect(mediaTypes['application/sparql-results+json']).toBeGreaterThan(mediaTypes['application/json']);
      expect(mediaTypes['application/sparql-results+xml']).toBeGreaterThan(mediaTypes['application/json']);
    });
  });

  describe('instantiated multiple times', () => {
    it('should contain different actors', () => {
      const engine2 = new QueryEngine();

      expect((<any> engine).actorInitQuery).toBe((<any> engine).actorInitQuery);
      expect((<any> engine2).actorInitQuery).toBe((<any> engine2).actorInitQuery);
      expect((<any> engine).actorInitQuery).not.toBe((<any> engine2).actorInitQuery);
    });
  });

  describe('query', () => {
    describe('simple SPO on a raw RDF document', () => {
      it('with results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?o.
    }`, { sources: <string[]> [ 'https://www.rubensworks.net/' ]});
        expect((await arrayifyStream(await result.execute())).length).toBeGreaterThan(100);
      });

      it('without results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s <ex:dummy> ?o.
    }`, { sources: [ 'https://www.rubensworks.net/' ]});
        await expect((arrayifyStream(await result.execute()))).resolves.toEqual([]);
      });

      it('for the single source context entry', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?o.
    }`, { sources: [ 'https://www.rubensworks.net/' ]});
        expect((await arrayifyStream(await result.execute())).length).toBeGreaterThan(100);
      });

      it('repeated with the same engine', async() => {
        const query = `SELECT * WHERE {
      ?s ?p ?o.
    }`;
        const context: QueryStringContext = { sources: [ 'https://www.rubensworks.net/' ]};
        expect((await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))
          .length).toBeGreaterThan(100);
        expect((await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))
          .length).toBeGreaterThan(100);
        expect((await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))
          .length).toBeGreaterThan(100);
        expect((await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))
          .length).toBeGreaterThan(100);
        expect((await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))
          .length).toBeGreaterThan(100);
      });

      it('repeated with the same engine without results', async() => {
        const query = `SELECT * WHERE {
      ?s <ex:dummy> ?o.
    }`;
        const context: QueryStringContext = { sources: [ 'https://www.rubensworks.net/' ]};
        await expect((arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))).resolves
          .toEqual([]);
        await expect((arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))).resolves
          .toEqual([]);
        await expect((arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))).resolves
          .toEqual([]);
        await expect((arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))).resolves
          .toEqual([]);
        await expect((arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute()))).resolves
          .toEqual([]);
      });

      describe('string source query', () => {
        const query = 'CONSTRUCT WHERE { ?s ?p ?o }';
        const value = `{
          "@id":"ex:s",
          "ex:p":{"@id":"ex:o"},
          "ex:p2":{"@id":"ex:o2"}
        }
        `;
        const value2 = '<ex:s> <ex:p3> <ex:o3>. <ex:s> <ex:p4> <ex:o4>.';
        const expectedResult: RDF.Quad[] = [
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')),
        ];

        it('should return the valid result with a turtle data source', async() => {
          const turtleValue = '<ex:s> <ex:p> <ex:o>. <ex:s> <ex:p2> <ex:o2>.';
          const context: QueryStringContext = { sources: [
            { type: 'serialized', value: turtleValue, mediaType: 'text/turtle', baseIRI: 'http://example.org/' },
          ]};

          const result = await arrayifyStream(await engine.queryQuads(query, context));
          expect(result).toHaveLength(expectedResult.length);
          expect(result).toBeRdfIsomorphic(expectedResult);
        });

        it('should return the valid result with a json-ld data source', async() => {
          const context: QueryStringContext = { sources: [
            { type: 'serialized', value, mediaType: 'application/ld+json', baseIRI: 'http://example.org/' },
          ]};

          const result = await arrayifyStream(await engine.queryQuads(query, context));
          expect(result).toHaveLength(expectedResult.length);
          expect(result).toBeRdfIsomorphic(expectedResult);
        });

        it('should return the valid result with no base IRI', async() => {
          const context: QueryStringContext = { sources: [
            { type: 'serialized', value, mediaType: 'application/ld+json' },
          ]};

          const result = await arrayifyStream(await engine.queryQuads(query, context));
          expect(result).toHaveLength(expectedResult.length);
          expect(result).toMatchObject(expectedResult);
        });

        it('should return the valid result with multiple serialized', async() => {
          const context: QueryStringContext = { sources: [
            { type: 'serialized', value, mediaType: 'application/ld+json' },
            { type: 'serialized', value: value2, mediaType: 'text/turtle' },
          ]};

          const expectedResult: RDF.Quad[] = [
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')),
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p3'), DF.namedNode('ex:o3')),
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')),
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4')),
          ];

          const result = await arrayifyStream(await engine.queryQuads(query, context));
          expect(result).toHaveLength(expectedResult.length);
          expect(result).toBeRdfIsomorphic(expectedResult);
        });

        it('should return the valid result with multiple sources', async() => {
          const quads = [
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p5'), DF.namedNode('ex:o5')),
          ];
          const store = new Store();
          store.addQuads(quads);

          const context: QueryStringContext = { sources: [
            { type: 'serialized', value, mediaType: 'application/ld+json' },
            { type: 'serialized', value: value2, mediaType: 'text/turtle' },
            store,
          ]};
          await expect(arrayifyStream(await engine.queryQuads(query, context))).resolves.toBeRdfIsomorphic([
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')),
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p3'), DF.namedNode('ex:o3')),
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p5'), DF.namedNode('ex:o5')),
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')),
            DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4')),
          ]);
        });

        it('should serialise results correctly', async() => {
          const context: QueryStringContext = { sources: [
            { type: 'serialized', value, mediaType: 'application/ld+json', baseIRI: 'http://example.org/' },
          ]};

          const resultString = await engine.resultToString(await engine.query(query, context), 'application/n-quads');
          await expect(stringifyStream(resultString.data)).resolves.toBe(
            '<ex:s> <ex:p> <ex:o> .\n<ex:s> <ex:p2> <ex:o2> .\n',
          );
        });

        it('should have stats that are strictly increasing', async() => {
          const context: QueryStringContext = {
            sources: [
              { type: 'serialized', value, mediaType: 'application/ld+json', baseIRI: 'http://example.org/' },
            ],
            [KeysInitQuery.queryTimestampHighResolution.name]: performance.now(),
          };

          const resultString: string = await stringifyStream(
            (await engine.resultToString(await engine.query(query, context), 'stats', context)).data,
          );
          const times = resultString.split('\n').slice(1, -1).map(line => Number.parseFloat(line.split(',')[1]));
          expect(times).toHaveLength(4);
          for (let i = 0; i < 2; i++) {
            expect(times[i]).toBeLessThanOrEqual(times[i + 1]);
          }
        });
      });

      describe('handle blank nodes with DESCRIBE queries', () => {
        let store: Store;
        let quads: RDF.Quad[];
        const query = `DESCRIBE ?o  {
          ?s ?p ?o .
      }`;

        beforeEach(() => {
          store = new Store();
        });

        it('return consistent blank nodes with a data source that should return one blank node', async() => {
          quads = [
            DF.quad(DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('c')),

            DF.quad(DF.namedNode('a'), DF.namedNode('d'), DF.blankNode('e')),

            DF.quad(DF.blankNode('e'), DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(DF.blankNode('e'), DF.namedNode('h'), DF.namedNode('i')),
          ];
          store.addQuads(quads);
          const context = <any> { sources: [ store ]};

          const blankNode = new BlankNodeScoped('bc_0_e', DF.namedNode('urn:comunica_skolem:source_0:e'));
          const expectedResult = [
            DF.quad(blankNode, DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(blankNode, DF.namedNode('h'), DF.namedNode('i')),
          ];

          const result = await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute());

          expect(result).toHaveLength(expectedResult.length);
          expect(result).toMatchObject(expectedResult);
        });

        it('return consistent blank nodes with a data source that should return multiple blank nodes', async() => {
          quads = [
            DF.quad(DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('c')),

            DF.quad(DF.namedNode('a'), DF.namedNode('d'), DF.blankNode('e')),
            DF.quad(DF.namedNode('a'), DF.namedNode('d'), DF.blankNode('j')),
            DF.quad(DF.namedNode('a'), DF.namedNode('d'), DF.blankNode('k')),

            DF.quad(DF.blankNode('e'), DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(DF.blankNode('e'), DF.namedNode('h'), DF.namedNode('i')),
            DF.quad(DF.blankNode('j'), DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(DF.blankNode('j'), DF.namedNode('h'), DF.namedNode('i')),
            DF.quad(DF.blankNode('k'), DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(DF.blankNode('k'), DF.namedNode('h'), DF.namedNode('i')),
          ];
          store.addQuads(quads);
          const context = <any> { sources: [ store ]};

          const blankNodeE = new BlankNodeScoped('bc_0_e', DF.namedNode('urn:comunica_skolem:source_0:e'));
          const blankNodeJ = new BlankNodeScoped('bc_0_j', DF.namedNode('urn:comunica_skolem:source_0:j'));
          const blankNodeK = new BlankNodeScoped('bc_0_k', DF.namedNode('urn:comunica_skolem:source_0:k'));
          const expectedResult = [
            DF.quad(blankNodeE, DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(blankNodeE, DF.namedNode('h'), DF.namedNode('i')),
            DF.quad(blankNodeJ, DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(blankNodeJ, DF.namedNode('h'), DF.namedNode('i')),
            DF.quad(blankNodeK, DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(blankNodeK, DF.namedNode('h'), DF.namedNode('i')),
          ];

          const result = await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute());

          expect(result).toHaveLength(expectedResult.length);
          expect(result).toMatchObject(expectedResult);
        });

        it('return consistent blank nodes with a data source containing a nested blank node', async() => {
          quads = [
            DF.quad(DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('c')),

            DF.quad(DF.namedNode('a'), DF.namedNode('d'), DF.blankNode('e')),

            DF.quad(DF.blankNode('e'), DF.namedNode('f'), DF.blankNode('g')),
            DF.quad(DF.blankNode('e'), DF.namedNode('h'), DF.namedNode('i')),

            DF.quad(DF.blankNode('g'), DF.namedNode('i'), DF.namedNode('j')),
          ];
          store.addQuads(quads);
          const context = <any> { sources: [ store ]};

          const blankNodeE = new BlankNodeScoped('bc_0_e', DF.namedNode('urn:comunica_skolem:source_0:e'));
          const blankNodeG = new BlankNodeScoped('bc_0_g', DF.namedNode('urn:comunica_skolem:source_0:g'));
          const expectedResult = [
            DF.quad(blankNodeE, DF.namedNode('f'), blankNodeG),
            DF.quad(blankNodeE, DF.namedNode('h'), DF.namedNode('i')),

            DF.quad(blankNodeG, DF.namedNode('i'), DF.namedNode('j')),
          ];

          const result = await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute());

          expect(result).toHaveLength(expectedResult.length);
          expect(result).toMatchObject(expectedResult);
        });

        it(`return consistent blank nodes with a data source that should return one blank node and one named node`, async() => {
          quads = [
            DF.quad(DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('c')),

            DF.quad(DF.namedNode('a'), DF.namedNode('d'), DF.blankNode('e')),

            DF.quad(DF.blankNode('e'), DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(DF.blankNode('e'), DF.namedNode('h'), DF.namedNode('i')),

            DF.quad(DF.namedNode('c'), DF.namedNode('i'), DF.namedNode('j')),
          ];
          store.addQuads(quads);
          const context = <any> { sources: [ store ]};

          const blankNode = new BlankNodeScoped('bc_0_e', DF.namedNode('urn:comunica_skolem:source_0:e'));
          const expectedResult = [
            DF.quad(DF.namedNode('c'), DF.namedNode('i'), DF.namedNode('j')),
            DF.quad(blankNode, DF.namedNode('f'), DF.namedNode('g')),
            DF.quad(blankNode, DF.namedNode('h'), DF.namedNode('i')),
          ];

          const result = await arrayifyStream(await (<QueryBindings> await engine.query(query, context)).execute());

          expect(result).toHaveLength(expectedResult.length);
          expect(result).toMatchObject(expectedResult);
        });
      });

      describe('handle DESCRIBE queries that are not the outermost operation', () => {
        let store: Store;
        const quadDefault = DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'));
        const quadNamed = DF
          .quad(DF.namedNode('ex:sg'), DF.namedNode('ex:pg'), DF.namedNode('ex:og'), DF.namedNode('ex:g'));

        async function describeQuads(query: string): Promise<RDF.Quad[]> {
          return arrayifyStream(await engine.queryQuads(query, <any> { sources: [ store ]}));
        }

        beforeEach(() => {
          store = new Store();
          store.addQuads([ quadDefault, quadNamed ]);
        });

        it('handles a describe wrapped in a FROM dataset', async() => {
          await expect(describeQuads('DESCRIBE <ex:sg> FROM <ex:g>')).resolves
            .toEqualRdfQuadArray([ DF.quad(DF.namedNode('ex:sg'), DF.namedNode('ex:pg'), DF.namedNode('ex:og')) ]);
        });

        it('handles a describe wrapped in a FROM dataset that excludes the term', async() => {
          await expect(describeQuads('DESCRIBE <ex:s> FROM <ex:g>')).resolves.toEqualRdfQuadArray([]);
        });

        it('handles a describe with variable terms wrapped in a FROM dataset', async() => {
          await expect(describeQuads('DESCRIBE ?s FROM <ex:g> WHERE { ?s ?p ?o }')).resolves
            .toEqualRdfQuadArray([ DF.quad(DF.namedNode('ex:sg'), DF.namedNode('ex:pg'), DF.namedNode('ex:og')) ]);
        });

        it('handles a describe wrapped in a FROM NAMED dataset with an empty default graph', async() => {
          // SPARQL 1.1 spec (13.2): when FROM NAMED is used without a FROM, the default graph must be empty
          await expect(describeQuads('DESCRIBE <ex:s> FROM NAMED <ex:g>')).resolves.toEqualRdfQuadArray([]);
        });

        it('handles a describe wrapped in a slice', async() => {
          await expect(describeQuads('DESCRIBE <ex:s> LIMIT 10')).resolves.toEqualRdfQuadArray([ quadDefault ]);
        });

        it('handles a describe wrapped in both a FROM dataset and a slice', async() => {
          await expect(describeQuads('DESCRIBE <ex:sg> FROM <ex:g> LIMIT 10')).resolves
            .toEqualRdfQuadArray([ DF.quad(DF.namedNode('ex:sg'), DF.namedNode('ex:pg'), DF.namedNode('ex:og')) ]);
        });
      });

      describe('extension function', () => {
        let funcAllow: string;
        let store: Store;
        let baseFunctions: Record<string, (args: RDF.Term[]) => Promise<RDF.Term>>;
        let baseFunctionCreator: (functionName: RDF.NamedNode) => ((args: RDF.Term[]) => Promise<RDF.Term>) | undefined;
        let quads: RDF.Quad[];
        let stringType: RDF.NamedNode;
        let booleanType: RDF.NamedNode;
        let integerType: RDF.NamedNode;
        beforeEach(() => {
          stringType = DF.namedNode('http://www.w3.org/2001/XMLSchema#string');
          booleanType = DF.namedNode('http://www.w3.org/2001/XMLSchema#boolean');
          integerType = DF.namedNode('http://www.w3.org/2001/XMLSchema#integer');
          funcAllow = 'allowAll';
          baseFunctions = {
            'http://example.org/functions#allowAll': async() => DF.literal('true', booleanType),
          };
          baseFunctionCreator = () => async() => DF.literal('true', booleanType);
          store = new Store();
          quads = [
            DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p1'), DF.literal('apple', stringType)),
            DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p2'), DF.literal('APPLE', stringType)),
            DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p3'), DF.literal('Apple', stringType)),
            DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p4'), DF.literal('aPPLE', stringType)),
          ];
          store.addQuads(quads);
        });
        const baseQuery = (funcName: string) => `PREFIX func: <http://example.org/functions#>
        SELECT * WHERE {
              ?s ?p ?o.
            FILTER (func:${funcName}(?o))
        }`;

        it('rejects when record does not match', async() => {
          const context = <any> { sources: [ store ]};
          context.extensionFunctions = baseFunctions;
          await expect(engine.query(baseQuery('nonExist'), context)).rejects.toThrow(
            `Creation of function evaluator failed: no configured actor was able to evaluate function http://example.org/functions#nonExist`,
          );
        });

        it('rejects when creator returns null', async() => {
          const context = <any> { sources: [ store ]};
          context.extensionFunctionCreator = () => null;
          await expect(engine.query(baseQuery(funcAllow), context)).rejects.toThrow(
            `Creation of function evaluator failed: no configured actor was able to evaluate function http://example.org/functions#${funcAllow}`,
          );
        });

        it('with results and pointless custom filter given by creator', async() => {
          const context = <any> { sources: [ store ]};
          context.extensionFunctionCreator = baseFunctionCreator;
          const result = <QueryBindings> await engine.query(baseQuery(funcAllow), context);
          await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(store.size);
        });

        it('with results and pointless custom filter given by record', async() => {
          const context = <any> { sources: [ store ]};
          context.extensionFunctions = baseFunctions;
          const result = <QueryBindings> await engine.query(baseQuery(funcAllow), context);
          await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(4);
        });

        it('with results but all filtered away', async() => {
          const context = <any> { sources: [ store ]};
          context.extensionFunctionCreator = () => () =>
            DF.literal('false', booleanType);
          const result = <QueryBindings> await engine.query(baseQuery('rejectAll'), context);
          await expect(arrayifyStream(await result.execute())).resolves.toEqual([]);
        });

        it('throws error when supplying both record and creator', async() => {
          const context = <any> { sources: [ store ]};
          context.extensionFunctions = baseFunctions;
          context.extensionFunctionCreator = baseFunctionCreator;
          await expect(engine.query(baseQuery(funcAllow), context)).rejects
            .toThrow('Illegal simultaneous usage of extensionFunctionCreator and extensionFunctions in context');
        });

        /**
         * These tests are integration tests to check the correct behaviour of filter pushdown with extension functions.
         * Comunica should not pushdown when it supports the extension function, but no endpoint does.
         * If comunica doesn't support it, then the filter pushdown behaviour is as normal.
         */
        describe('filter pushdown behaviour with extension functions', () => {
          let containsFilter: boolean;
          let endpoint1: string;
          let endpoint2: string;
          let createMockedFetch: (arg0: boolean, arg1: boolean) => (input: string) => Promise<Response>;
          let createContext: (arg0: boolean, arg1: boolean) => any;

          beforeEach(async() => {
            await engine.invalidateHttpCache();
            containsFilter = false;
            endpoint1 = 'http://example.com/1/sparql';
            endpoint2 = 'http://example.com/2/sparql';
            createMockedFetch = (endpoint1SupportsFunction: boolean, endpoint2SupportsFunction: boolean) =>
              (input: string) => {
                if (input.includes('FILTER')) {
                  containsFilter = true;
                }
                const createServiceDescription = (supportsFunction: boolean, endpoint: string): string =>
                  supportsFunction ?
                  `
                    @prefix sd: <http://www.w3.org/ns/sparql-service-description#> .
                    <${endpoint}> sd:extensionFunction "http://example.org/functions#allowAll" .
                  ` :
                  ``;
                if (input.includes(endpoint1)) {
                  if (input === endpoint1) {
                    // Service description fetch on endpoint1
                    return Promise.resolve(new Response(
                      createServiceDescription(endpoint1SupportsFunction, endpoint1),
                      { status: 200, headers: { 'Content-Type': 'text/turtle' }},
                    ));
                  }
                  if (input.includes('ASK')) {
                    // ASK on endpoint1
                    return Promise.resolve(new Response(
                      JSON.stringify({ head: {}, boolean: true }),
                      { status: 200, headers: { 'Content-Type': 'application/sparql-results+json' }},
                    ));
                  }
                  // Query fetch on endpoint1
                  return Promise.resolve(new Response(
                    ``,
                    { status: 200, headers: { 'Content-Type': 'application/sparql-results+json' }},
                  ));
                }
                if (input === endpoint2) {
                  // Service description fetch on endpoint2
                  return Promise.resolve(new Response(
                    createServiceDescription(endpoint2SupportsFunction, endpoint2),
                    { status: 200, headers: { 'Content-Type': 'text/turtle' }},
                  ));
                }
                if (input.includes('ASK')) {
                  // ASK on endpoint2
                  return Promise.resolve(new Response(
                    JSON.stringify({ head: {}, boolean: true }),
                    { status: 200, headers: { 'Content-Type': 'application/sparql-results+json' }},
                  ));
                }
                // Query fetch on endpoint2
                return Promise.resolve(new Response(
                  JSON.stringify({
                    head: { vars: [ 's', 'p', 'o' ]},
                    results: {
                      bindings: [
                        { s: { type: 'uri', value: 'http://example.org/2/s1' }, p: { type: 'uri', value: 'http://example.org/2/p' }, o: { type: 'literal', value: '1', datatype: 'http://www.w3.org/2001/XMLSchema#integer' }},
                        { s: { type: 'uri', value: 'http://example.org/2/s2' }, p: { type: 'uri', value: 'http://example.org/2/p' }, o: { type: 'literal', value: '2', datatype: 'http://www.w3.org/2001/XMLSchema#integer' }},
                      ],
                    },
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/sparql-results+json' }},
                ));
              };
            createContext = (arg0: boolean, arg1: boolean) => <any> {
              sources: [ endpoint1, endpoint2 ],
              extensionFunctions: baseFunctions,
              fetch: createMockedFetch(arg0, arg1),
            };
          });

          it('do filter pushdown if both endpoints supports the extension function', async() => {
            await engine.query(baseQuery(funcAllow), createContext(true, true));

            expect(containsFilter).toBeTruthy();
          });

          it('do filter pushdown if one endpoint doesn\'t support the extension function', async() => {
            await engine.query(baseQuery(funcAllow), createContext(true, false));

            expect(containsFilter).toBeTruthy();
          });

          it('should evaluate extension functions client side for the endpoint that doesn\'t support it', async() => {
            const context: QueryStringContext = <QueryStringContext> {
              sources: [ endpoint1, endpoint2 ],
              extensionFunctions: {
                'http://example.org/functions#allowAll': async(args: RDF.Literal[]): Promise<RDF.Literal> => {
                  // Doesn't allow all, but reusing this function means I don't need to touch the service description
                  if (args.length < 2) {
                    return DF.literal('true', booleanType);
                  }
                  return DF.literal(args[0].value < args[1].value ? 'true' : 'false', booleanType);
                },
              },
              fetch: createMockedFetch(true, false),
            };
            const bindingsStream = await engine.queryBindings(`
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX func: <http://example.org/functions#>
SELECT * WHERE {
  ?s ?p ?o .
  FILTER (func:allowAll(?o, "2"^^xsd:integer))
}
            `, context);

            // Make sure that the filter was actually pushed down
            expect(containsFilter).toBeTruthy();

            // Client-side, the ex:s2 result should be filtered out
            await expect(bindingsStream).toEqualBindingsStream([ BF.bindings([
              [ DF.variable('s'), DF.namedNode('http://example.org/2/s1') ],
              [ DF.variable('p'), DF.namedNode('http://example.org/2/p') ],
              [ DF.variable('o'), DF.literal('1', integerType) ],
            ]) ]);
          });

          it('don\'t filter pushdown if both endpoints don\'t support the extension function', async() => {
            await engine.query(baseQuery(funcAllow), createContext(false, false));

            expect(containsFilter).toBeFalsy();
          });

          it('don\'t filter pushdown if comunica doesn\'t support the extension function', async() => {
            const context: QueryStringContext = <QueryStringContext> {
              sources: [ endpoint1, endpoint2 ],
              fetch: createMockedFetch(false, false),
              extensionFunctions: {},
            };
            await expect(engine.query(baseQuery(funcAllow), context)).rejects.toThrow(`no configured actor was able to evaluate function http://example.org/functions#allowAll`);
          });

          it(`do filter pushdown if comunica doesn't define extension functions`, async() => {
            const context: QueryStringContext = <QueryStringContext> {
              sources: [ endpoint1, endpoint2 ],
              fetch: createMockedFetch(false, false),
            };
            await engine.query(baseQuery(funcAllow), context);

            expect(containsFilter).toBeTruthy();
          });
        });

        it('handles complex queries with BIND to', async() => {
          const context = <any> { sources: [ store ]};
          const complexQuery = `PREFIX func: <http://example.org/functions#>
        SELECT ?caps WHERE {
              ?s ?p ?o.
              BIND (func:to-upper-case(?o) AS ?caps)
        }
          `;
          context.extensionFunctions = {
            'http://example.org/functions#to-upper-case': async function(args: RDF.Term[]) {
              const arg = args[0];
              if (arg.termType === 'Literal' && arg.datatype.equals(DF.literal('', stringType).datatype)) {
                return DF.literal(arg.value.toUpperCase(), stringType);
              }
              return arg;
            },
          };
          const bindingsStream = await engine.queryBindings(complexQuery, context);
          expect((await bindingsStream.toArray()).map(res => res.get(DF.variable('caps'))!.value)).toEqual(
            quads.map(q => q.object.value.toUpperCase()),
          );
        });

        describe('handles complex queries with groupBy', () => {
          let context: any;
          let complexQuery: string;
          let extensionBuilder: (timout: boolean) => (args: RDF.Term[]) => Promise<RDF.Term>;

          beforeEach(() => {
            context = <any> { sources: [ store ]};
            complexQuery = `PREFIX func: <http://example.org/functions#>
        SELECT (SUM(func:count-chars(?o)) AS ?sum) WHERE {
              ?s ?p ?o.
        }
          `;
            extensionBuilder = (timout: boolean) => async(args: RDF.Term[]) => {
              const arg = args[0];
              if (arg.termType === 'Literal' && arg.datatype.equals(DF.literal('', stringType).datatype)) {
                if (timout) {
                  await new Promise(resolve => setTimeout(resolve, 1));
                }
                return DF.literal(String(arg.value.length), integerType);
              }
              return arg;
            };
          });

          it('can be evaluated', async() => {
            context.extensionFunctions = {
              'http://example.org/functions#count-chars': extensionBuilder(false),
            };
            const bindingsStream = await engine.queryBindings(complexQuery, context);
            expect((await bindingsStream.toArray()).map(res => res.get(DF.variable('sum'))!.value)).toEqual([ '20' ]);
          });

          it('can be truly async', async() => {
            context.extensionFunctions = {
              'http://example.org/functions#count-chars': extensionBuilder(true),
            };
            const bindingsStream = await engine.queryBindings(complexQuery, context);
            expect((await bindingsStream.toArray()).map(res => res.get(DF.variable('sum'))!.value)).toEqual([ '20' ]);
          });
        });

        it('evaluates a HAVING with an extension function locally over the groups of an endpoint', async() => {
          const queries: (string | null)[] = [];
          const bindingsStream = await engine.queryBindings(`PREFIX func: <http://example.org/functions#>
SELECT ?s WHERE { ?s ?p ?o } GROUP BY ?s HAVING (func:f(?s))`, {
            sources: [{ type: 'sparql', value: 'http://example.org/having/sparql' }],
            extensionFunctions: {
              // Only the group of s1 passes
              'http://example.org/functions#f': async(args: RDF.Term[]) =>
                DF.literal(String(args[0].equals(DF.namedNode('http://example.org/s1'))), booleanType),
            },
            fetch: async(input: RequestInfo | URL) => {
              queries.push(new URL(<string> input).searchParams.get('query'));
              return new Response(JSON.stringify({
                head: { vars: [ 's' ]},
                results: { bindings: [
                  { s: { type: 'uri', value: 'http://example.org/s1' }},
                  { s: { type: 'uri', value: 'http://example.org/s2' }},
                ]},
              }), { status: 200, headers: { 'Content-Type': 'application/sparql-results+json' }});
            },
          });

          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([[ DF.variable('s'), DF.namedNode('http://example.org/s1') ]]),
          ]);
          // The endpoint does not declare support for the function, so it only receives the grouping
          expect(queries).toEqual([ 'SELECT ?s WHERE { ?s ?p ?o . } GROUP BY ?s' ]);
        });

        describe('with a GROUP BY over an endpoint and an extension function above it', () => {
          const endpoint = 'http://example.org/aggregates/sparql';
          let queries: (string | null)[];
          let context: QueryStringContext;

          beforeEach(() => {
            const store = RdfStore.createDefault();
            store.addQuad(DF.quad(DF.namedNode('http://example.org/s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o1')));
            store.addQuad(DF.quad(DF.namedNode('http://example.org/s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o2')));
            store.addQuad(DF.quad(DF.namedNode('http://example.org/s2'), DF.namedNode('ex:p'), DF.namedNode('ex:o1')));
            const endpointsFetch = createSparqlEndpointsFetch({ [endpoint]: store });
            queries = [];
            context = {
              sources: [{ type: 'sparql', value: endpoint }],
              extensionFunctions: {
                // The function only holds for s1
                'http://example.org/functions#f': async(args: RDF.Term[]) =>
                  DF.literal(String(args[0].equals(DF.namedNode('http://example.org/s1'))), booleanType),
              },
              fetch: async(input: RequestInfo | URL, init?: RequestInit) => {
                queries.push(new URL(<string> input).searchParams.get('query'));
                return endpointsFetch(input, init);
              },
            };
          });

          it('sends the aggregates to the endpoint when evaluating a HAVING locally', async() => {
            const bindingsStream = await engine.queryBindings(`PREFIX func: <http://example.org/functions#>
SELECT ?s (COUNT(?o) AS ?c) WHERE { ?s ?p ?o } GROUP BY ?s HAVING (func:f(?s))`, context);

            await expect(bindingsStream).toEqualBindingsStream([
              BF.bindings([
                [ DF.variable('s'), DF.namedNode('http://example.org/s1') ],
                [ DF.variable('c'), DF.literal('2', integerType) ],
              ]),
            ]);
            expect(queries).toEqual([ 'SELECT ( COUNT( ?o ) AS ?var0 ) ?s WHERE { ?s ?p ?o . } GROUP BY ?s' ]);
          });

          it('sends the aggregates to the endpoint when evaluating an ORDER BY locally', async() => {
            const bindingsStream = await engine.queryBindings(`PREFIX func: <http://example.org/functions#>
SELECT ?s (COUNT(?o) AS ?c) WHERE { ?s ?p ?o } GROUP BY ?s ORDER BY (func:f(?s))`, context);

            await expect(bindingsStream).toEqualBindingsStream([
              BF.bindings([
                [ DF.variable('s'), DF.namedNode('http://example.org/s2') ],
                [ DF.variable('c'), DF.literal('1', integerType) ],
              ]),
              BF.bindings([
                [ DF.variable('s'), DF.namedNode('http://example.org/s1') ],
                [ DF.variable('c'), DF.literal('2', integerType) ],
              ]),
            ]);
            expect(queries).toEqual([
              'SELECT ( COUNT( ?o ) AS ?var0 ) ?s ( COUNT( ?o ) AS ?c ) WHERE { ?s ?p ?o . } GROUP BY ?s',
            ]);
          });
        });

        it('sends a query with an undeclared extension function as-is to a single endpoint', async() => {
          const queries: (string | null)[] = [];
          const query = `PREFIX func: <http://example.org/functions#>
SELECT ?s ?label WHERE {
  ?s a <http://example.org/C> ;
    <http://example.org/label> ?label .
  FILTER(func:contains(?label, "'term'"))
}`;
          const bindingsStream = await engine.queryBindings(query, {
            sources: [{ type: 'sparql', value: 'http://example.org/verbatim/sparql' }],
            fetch: async(input: RequestInfo | URL, init?: RequestInit) => {
              queries.push(init?.body ?
                new URLSearchParams(String(init.body)).get('query') :
                new URL(<string> input).searchParams.get('query'));
              return new Response(JSON.stringify({
                head: { vars: [ 's', 'label' ]},
                results: { bindings: [
                  { s: { type: 'uri', value: 'http://example.org/s1' }, label: { type: 'literal', value: 'term' }},
                ]},
              }), { status: 200, headers: { 'Content-Type': 'application/sparql-results+json' }});
            },
          });

          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([
              [ DF.variable('s'), DF.namedNode('http://example.org/s1') ],
              [ DF.variable('label'), DF.literal('term') ],
            ]),
          ]);
          // Without local extension functions, the endpoint is trusted to evaluate the function
          expect(queries).toEqual([ query ]);
        });

        it('pushes down an undeclared extension function only into the patterns binding its arguments', async() => {
          const queries: string[] = [];
          const query = `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?person ?label WHERE {
  ?person a <http://example.org/Painter> ;
    rdfs:label ?label .
  FILTER(<bif:contains>(?label, "'rembrandt'"))
}`;
          const bindingsStream = await engine.queryBindings(query, {
            // Multiple endpoints prevent sending the query as-is, so the filter is pushed down
            sources: [
              { type: 'sparql', value: 'http://example.org/pushdown1/sparql' },
              { type: 'sparql', value: 'http://example.org/pushdown2/sparql' },
            ],
            fetch: async(input: RequestInfo | URL, init?: RequestInit) => {
              const sparqlQuery = init?.body ?
                new URLSearchParams(String(init.body)).get('query') :
                new URL(<string> input).searchParams.get('query');
              if (!sparqlQuery) {
                // Service description
                return new Response('', { status: 200, headers: { 'Content-Type': 'text/turtle' }});
              }
              queries.push(sparqlQuery);
              if (sparqlQuery.startsWith('ASK')) {
                return new Response(JSON.stringify({ head: {}, boolean: true }), {
                  status: 200,
                  headers: { 'Content-Type': 'application/sparql-results+json' },
                });
              }
              // Painters are found, but no labels that match
              const bindings = sparqlQuery.includes('<http://example.org/Painter>') && !sparqlQuery.includes('COUNT') ?
                  [{ person: { type: 'uri', value: 'http://example.org/rembrandt' }}] :
                  [];
              return new Response(JSON.stringify({ head: { vars: [ 'person' ]}, results: { bindings }}), {
                status: 200,
                headers: { 'Content-Type': 'application/sparql-results+json' },
              });
            },
          });
          await expect(bindingsStream.toArray()).resolves.toEqual([]);

          // The filter must never be sent along with a pattern that does not bind ?label
          expect(queries.filter(sparqlQuery => sparqlQuery.includes('bif:contains') &&
            !sparqlQuery.includes('<http://www.w3.org/2000/01/rdf-schema#label> ?label'))).toEqual([]);
          // The filter must be sent along with the pattern that binds ?label, to each endpoint
          const labelQueries = queries.filter(sparqlQuery => sparqlQuery.startsWith('SELECT ?person ?label') &&
            sparqlQuery.includes('<http://www.w3.org/2000/01/rdf-schema#label> ?label'));
          expect(labelQueries).toHaveLength(2);
          for (const labelQuery of labelQueries) {
            expect(labelQuery).toContain('FILTER ( <bif:contains> ( ?label , "\'rembrandt\'"^^<http://www.w3.org/2001/XMLSchema#string> ) )');
          }
        });
      });

      describe('extension aggregate', () => {
        const integerType = DF.namedNode('http://www.w3.org/2001/XMLSchema#integer');
        const product: ExtensionAggregator = () => {
          let value = 1;
          return {
            put([ term ]) {
              if (term.termType !== 'Literal') {
                throw new Error(`Can not multiply ${term.value}`);
              }
              value *= Number.parseInt(term.value, 10);
            },
            result: () => DF.literal(String(value), integerType),
          };
        };
        const byRecord = { extensionAggregators: { 'http://example.org/product': product }};
        const byCreator = {
          extensionAggregatorCreator: (iri: RDF.NamedNode) => iri.value === 'http://example.org/product' ? product : undefined,
        };
        const registrations: [string, Record<string, unknown>][] = [[ 'record', byRecord ], [ 'creator', byCreator ]];
        let store: RdfStore;
        const groupedQuery = (distinct = '') => `PREFIX ex: <http://example.org/>
        SELECT ?s (ex:product(${distinct} ?o) AS ?product) WHERE { ?s ?p ?o } GROUP BY ?s`;
        const productBindings = (productA: string): Bindings[] => [
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:a') ],
            [ DF.variable('product'), DF.literal(productA, integerType) ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:b') ],
            [ DF.variable('product'), DF.literal('5', integerType) ],
          ]),
        ];

        beforeEach(() => {
          store = RdfStore.createDefault();
          store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p1'), DF.literal('2', integerType)));
          store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p2'), DF.literal('2', integerType)));
          store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p3'), DF.literal('3', integerType)));
          store.addQuad(DF.quad(DF.namedNode('ex:b'), DF.namedNode('ex:p1'), DF.literal('5', integerType)));
        });

        it('rejects when the aggregate is not registered', async() => {
          await expect(engine.queryBindings(groupedQuery(), { sources: [ store ]})).rejects.toThrow(
            `Creation of function evaluator failed: no configured actor was able to evaluate function http://example.org/product`,
          );
        });

        it.each(registrations)('aggregates groups given by %s', async(_, registration) => {
          const bindingsStream = await engine.queryBindings(groupedQuery(), { sources: [ store ], ...registration });
          await expect(bindingsStream).toEqualBindingsStream(productBindings('12'));
        });

        it('aggregates groups with DISTINCT', async() => {
          const bindingsStream = await engine.queryBindings(groupedQuery('DISTINCT'), {
            sources: [ store ],
            ...byRecord,
          });
          await expect(bindingsStream).toEqualBindingsStream(productBindings('6'));
        });

        it('leaves the result unbound when the aggregate errors', async() => {
          const bindingsStream = await engine.queryBindings(`PREFIX ex: <http://example.org/>
          SELECT ?s (ex:product(?p) AS ?product) WHERE { ?s ?p ?o } GROUP BY ?s`, {
            sources: [ store ],
            ...byRecord,
          });
          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([[ DF.variable('s'), DF.namedNode('ex:a') ]]),
            BF.bindings([[ DF.variable('s'), DF.namedNode('ex:b') ]]),
          ]);
        });

        it('aggregates in HAVING', async() => {
          const bindingsStream = await engine.queryBindings(`PREFIX ex: <http://example.org/>
          SELECT ?s WHERE { ?s ?p ?o } GROUP BY ?s HAVING (ex:product(?o) > 10)`, {
            sources: [ store ],
            ...byRecord,
          });
          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([[ DF.variable('s'), DF.namedNode('ex:a') ]]),
          ]);
        });

        it('aggregates an empty input without grouping', async() => {
          const bindingsStream = await engine.queryBindings(`PREFIX ex: <http://example.org/>
          SELECT (ex:product(?o) AS ?product) WHERE { ?s ex:none ?o }`, {
            sources: [ store ],
            ...byRecord,
          });
          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([[ DF.variable('product'), DF.literal('1', integerType) ]]),
          ]);
        });

        it('throws error when supplying both record and creator', async() => {
          await expect(engine.queryBindings(groupedQuery(), {
            sources: [ store ],
            ...byRecord,
            ...byCreator,
          })).rejects
            .toThrow('Illegal simultaneous usage of extensionAggregatorCreator and extensionAggregators in context');
        });

        it.each(registrations)('does not push down the %s aggregate to a SPARQL endpoint', async(_, registration) => {
          // The endpoint does not know the aggregate, so pushing it down would make the query fail
          const endpoint = 'http://example.com/aggregates/sparql';
          const bindingsStream = await engine.queryBindings(groupedQuery(), {
            sources: [ endpoint ],
            ...registration,
            fetch: createSparqlEndpointsFetch({ [endpoint]: store }),
          });
          await expect(bindingsStream).toEqualBindingsStream(productBindings('12'));
        });
      });

      describe('functionArgumentsCache', () => {
        let query: string;
        let stringType: RDF.NamedNode;
        let quads: RDF.Quad[];
        let store: Store;
        beforeAll(() => {
          // The query provided is completely arbitrary and should not change the results of this test
          // besides the value in the cache.
          query = `SELECT (strlen(?x) AS ?len) WHERE {
            ?s ?p ?x
          }
          `;
          stringType = DF.namedNode('http://www.w3.org/2001/XMLSchema#string');
          store = new Store();
          quads = [
            DF.quad(DF.namedNode(':a'), DF.namedNode(':p'), DF.literal('apple', stringType)),
          ];
          store.addQuads(quads);
        });

        it('is used when provided', async() => {
          const context = <any> { sources: [ store ]};
          const functionArgumentsCache = {};
          context.functionArgumentsCache = functionArgumentsCache;

          const bindingsStream = await engine.queryBindings(query, context);
          expect((await bindingsStream.toArray()).map(res => res.get(DF.variable('len'))!.value)).toEqual(
            quads.map(q => String(q.object.value.length)),
          );
          expect(Object.keys(functionArgumentsCache)).toContain('strlen');
        });
      });
    });

    describe('simple SPS', () => {
      it('Raw Source', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?s.
    }`, { sources: [ 'https://www.rubensworks.net/' ]});
        await expect(((arrayifyStream(await result.execute())))).resolves.toHaveLength(1);
      });

      it('RDFJS Source', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('s')),
          DF.quad(DF.namedNode('l'), DF.namedNode('m'), DF.namedNode('n')),
        ]);
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?s.
    }`, { sources: [ store ]});
        await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(1);
      });

      it('RDFJS Dataset', async() => {
        const store = RdfStore.createDefault();
        store.addQuad(DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('s')));
        store.addQuad(DF.quad(DF.namedNode('l'), DF.namedNode('m'), DF.namedNode('n')));
        const dataset = store.asDataset();
        let result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?s.
    }`, { sources: [ dataset ]});
        const datasetBindings = await arrayifyStream(await result.execute());
        expect(datasetBindings).toHaveLength(1);

        // Compare with result of store
        result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?s.
    }`, { sources: [ store ]});
        const storeBindings = await arrayifyStream(await result.execute());
        expect(storeBindings).toEqualBindingsArray(datasetBindings);
      });
    });

    describe('variables that a query does not use', () => {
      it('are passed to RDF/JS sources that support not binding them', async() => {
        const store = RdfStore.createDefault();
        store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:name'), DF.literal('A')));
        store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:knows'), DF.namedNode('ex:b')));
        store.addQuad(DF.quad(DF.namedNode('ex:b'), DF.namedNode('ex:name'), DF.literal('B')));
        // A source that does not bind the unused variables it gets
        const options: any[] = [];
        const source = {
          features: { ...store.features, unusedVariables: true },
          match: store.match.bind(store),
          matchBindings(bindingsFactory: any, subject: any, predicate: any, object: any, graph: any, option?: any) {
            options.push(option);
            return store.matchBindings(bindingsFactory, subject, predicate, object, graph)
              .map(bindings => (option?.unusedVariables ?? [])
                .reduce((result: RDF.Bindings, variable: RDF.Variable) => result.delete(variable), bindings));
          },
        };
        const result = <QueryBindings> await engine.query(`SELECT ?person WHERE {
      ?person <ex:name> ?name.
      ?person <ex:knows> ?other.
    }`, { sources: [ source ]});
        const bindings = await arrayifyStream(await result.execute());
        expect(bindings).toEqualBindingsArray([ BF.fromRecord({ person: DF.namedNode('ex:a') }) ]);
        // The name and the other person are not used elsewhere, unlike the person
        expect(options).toEqual(expect.arrayContaining([
          { unusedVariables: [ DF.variable('name') ]},
          { unusedVariables: [ DF.variable('other') ]},
        ]));
      });
    });

    describe('two-pattern query on a raw RDF document', () => {
      it('with results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT ?name WHERE {
  <https://www.rubensworks.net/#me> <http://xmlns.com/foaf/0.1/knows> ?v0.
  ?v0 <http://xmlns.com/foaf/0.1/name> ?name.
    }`, { sources: [ 'https://www.rubensworks.net/' ]});
        expect((await arrayifyStream(await result.execute())).length).toBeGreaterThan(20);
      });

      it('without results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT ?name WHERE {
  <https://www.rubensworks.net/#me> <http://xmlns.com/foaf/0.1/knows> ?v0.
  ?v0 <ex:dummy> ?name.
    }`, { sources: [ 'https://www.rubensworks.net/' ]});
        await expect((arrayifyStream(await result.execute()))).resolves.toEqual([]);
      });

      it('for the single source entry', async() => {
        const result = <QueryBindings> await engine.query(`SELECT ?name WHERE {
  <https://www.rubensworks.net/#me> <http://xmlns.com/foaf/0.1/knows> ?v0.
  ?v0 <http://xmlns.com/foaf/0.1/name> ?name.
    }`, { sources: [ 'https://www.rubensworks.net/' ]});
        expect((await arrayifyStream(await result.execute())).length).toBeGreaterThan(20);
      });

      describe('SHACL Compact Syntax Serialisation', () => {
        it('handles the query with SHACL compact syntax as a source', async() => {
          const result = <QueryBindings> await engine.query(`SELECT * WHERE {
    ?s a <http://www.w3.org/2002/07/owl#Ontology>.
  }`, { sources: [
            'https://raw.githubusercontent.com/w3c/data-shapes/gh-pages/shacl-compact-syntax/' +
          'tests/valid/basic-shape-iri.shaclc',
          ]});
          await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(1);
        });

        it('correctly serializes construct query on a shape in .shaclc as shaclc', async() => {
          const result = <QueryBindings> await engine.query(`CONSTRUCT WHERE {
    ?s ?p ?o
  }`, { sources: [
            'https://raw.githubusercontent.com/w3c/data-shapes/gh-pages/shacl-compact-syntax/' +
          'tests/valid/basic-shape-iri.shaclc',
          ]});

          const { data } = await engine.resultToString(result, 'text/shaclc');

          await expect((stringifyStream(data))).resolves.toEqual('BASE <http://example.org/basic-shape-iri>\n\n' +
    'shape <http://example.org/test#TestShape> {\n' +
    '}\n');
        });

        it('correctly serializes construct query on a shape in .ttl as shaclc', async() => {
          const result = <QueryBindings> await engine.query(`CONSTRUCT WHERE {
    ?s ?p ?o
  }`, { sources: [
            'https://raw.githubusercontent.com/w3c/data-shapes/gh-pages/shacl-compact-syntax/' +
          'tests/valid/basic-shape-iri.ttl',
          ]});

          const { data } = await engine.resultToString(result, 'text/shaclc');

          await expect((stringifyStream(data))).resolves.toEqual('BASE <http://example.org/basic-shape-iri>\n\n' +
    'shape <http://example.org/test#TestShape> {\n' +
    '}\n');
        });
      });
    });

    describe('simple SPO on a TPF entrypoint', () => {
      it('with results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?o.
    } LIMIT 300`, { sources: [ 'https://fragments.dbpedia.org/2016-04/en' ]});
        await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(300);
        await new Promise(resolve => setTimeout(resolve, 10)); // To avoid unhandled errors
      });

      it('with filtered results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s a ?o.
    } LIMIT 300`, { sources: [ 'https://fragments.dbpedia.org/2016-04/en' ]});
        await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(300);
        await new Promise(resolve => setTimeout(resolve, 10)); // To avoid unhandled errors
      });
    });

    describe('two-pattern query on a TPF entrypoint', () => {
      it('with results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?city a <http://dbpedia.org/ontology/Airport>;
            <http://dbpedia.org/property/cityServed> <http://dbpedia.org/resource/Italy>.
    }`, { sources: [ 'https://fragments.dbpedia.org/2016-04/en' ]});
        await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(19);
      });

      it('without results', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?city a <http://dbpedia.org/ontology/Airport>;
            <http://dbpedia.org/property/cityServed> <http://dbpedia.org/resource/UNKNOWN>.
    }`, { sources: [ 'https://fragments.dbpedia.org/2016-04/en' ]});
        await expect((arrayifyStream(await result.execute()))).resolves.toEqual([]);
      });
    });

    it('should not share values or errors between the aggregates of different groups', async() => {
      const integer = (value: string) => DF.literal(value, DF.namedNode('http://www.w3.org/2001/XMLSchema#integer'));
      const decimal = (value: string) => DF.literal(value, DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal'));
      const names = [ 'group', 'count', 'countAll', 'sum', 'avg', 'min', 'max', 'sample', 'concat' ];
      const expected = (...values: (RDF.Term | undefined)[]) => BF.bindings(values
        .flatMap((value, i): [RDF.Variable, RDF.Term][] => value ? [[ DF.variable(names[i]), value ]] : []));
      await expect((await engine.queryBindings(`
        SELECT ?group (COUNT(DISTINCT ?v) AS ?count) (COUNT(DISTINCT *) AS ?countAll) (SUM(DISTINCT ?v) AS ?sum)
          (AVG(DISTINCT ?v) AS ?avg) (MIN(DISTINCT ?v) AS ?min) (MAX(DISTINCT ?v) AS ?max)
          (SAMPLE(DISTINCT ?v) AS ?sample) (GROUP_CONCAT(DISTINCT ?v) AS ?concat) {
          VALUES (?group ?v) { ("error" <ex:a>) ("first" 1) ("first" 2) ("second" 1) ("second" 1) ("second" 2) }
        } GROUP BY ?group`, { sources: [ new Store() ]})).toArray()).resolves.toEqualBindingsArray([
        expected(
          DF.literal('error'),
          integer('1'),
          integer('1'),
          undefined,
          undefined,
          undefined,
          undefined,
          DF.namedNode('ex:a'),
          DF.literal('ex:a'),
        ),
        ...[ 'first', 'second' ].map(group => expected(
          DF.literal(group),
          integer('2'),
          integer('2'),
          integer('3'),
          decimal('1.5'),
          integer('1'),
          integer('2'),
          integer('1'),
          DF.literal('1 2'),
        )),
      ]);
    });

    describe('join with an aggregate subquery', () => {
      it('should keep the single result of an aggregate without GROUP BY over an empty pattern', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('http://ex.org/s'), DF.namedNode('http://ex.org/p'), DF.namedNode('http://ex.org/o')),
        ]);
        const xsdInteger = DF.namedNode('http://www.w3.org/2001/XMLSchema#integer');

        const result = <QueryBindings> await engine.query(`
          PREFIX ex: <http://ex.org/>
          SELECT * WHERE {
            ?s ex:p ?o .
            { SELECT (COUNT(*) AS ?c) WHERE { ?x ex:none ?y } }
          }`, { sources: [ store ]});

        await expect(result.execute()).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://ex.org/s') ],
            [ DF.variable('o'), DF.namedNode('http://ex.org/o') ],
            [ DF.variable('c'), DF.literal('0', xsdInteger) ],
          ]),
        ]);
      });
    });

    describe('filter with an equality between patterns that are not joined otherwise', () => {
      let store: Store;

      beforeEach(() => {
        const ex = (name: string): RDF.NamedNode => DF.namedNode(`http://ex.org/${name}`);
        store = new Store([
          DF.quad(ex('a1'), ex('name'), DF.literal('Alice', 'en')),
          DF.quad(ex('a2'), ex('name'), DF.literal('Bob', 'en')),
          DF.quad(ex('a3'), ex('name'), DF.blankNode('b')),
          DF.quad(ex('m1'), ex('actor'), DF.literal('Alice')),
          DF.quad(ex('m2'), ex('actor'), ex('Alice')),
          DF.quad(ex('m3'), ex('actor'), DF.literal('Carol')),
          DF.quad(ex('m4'), ex('actor'), DF.blankNode('b')),
          DF.quad(ex('a1'), ex('knows'), ex('m2')),
          DF.quad(ex('m1'), ex('likes'), ex('m2')),
          DF.quad(ex('m1'), ex('likes'), ex('m3')),
        ]);
      });

      it('should join on an equality of STR calls', async() => {
        const result = <QueryBindings> await engine.query(`
          PREFIX ex: <http://ex.org/>
          SELECT * WHERE {
            ?a ex:name ?n .
            ?m ex:actor ?x .
            FILTER(STR(?n) = STR(?x))
          }`, { sources: [ store ]});

        await expect(result.execute()).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('http://ex.org/a1') ],
            [ DF.variable('n'), DF.literal('Alice', 'en') ],
            [ DF.variable('m'), DF.namedNode('http://ex.org/m1') ],
            [ DF.variable('x'), DF.literal('Alice') ],
          ]),
        ]);
      });

      it('should join on a sameTerm call', async() => {
        const result = <QueryBindings> await engine.query(`
          PREFIX ex: <http://ex.org/>
          SELECT * WHERE {
            ?a ex:knows ?x .
            ?b ex:likes ?y .
            FILTER(sameTerm(?x, ?y))
          }`, { sources: [ store ]});

        await expect(result.execute()).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('http://ex.org/a1') ],
            [ DF.variable('x'), DF.namedNode('http://ex.org/m2') ],
            [ DF.variable('b'), DF.namedNode('http://ex.org/m1') ],
            [ DF.variable('y'), DF.namedNode('http://ex.org/m2') ],
          ]),
        ]);
      });
    });

    describe('left join with an optional', () => {
      it('should handle filters inside the optional block', async() => {
        const store = new Store();

        store.addQuad(
          DF.namedNode('http://ex.org/Pluto'),
          DF.namedNode('http://ex.org/type'),
          DF.namedNode('http://ex.org/Dog'),
        );
        store.addQuad(
          DF.namedNode('http://ex.org/Mickey'),
          DF.namedNode('http://ex.org/name'),
          DF.literal('Lorem ipsum', 'nl'),
        );

        const result = <QueryBindings> await engine.query(`
        SELECT * WHERE { 
          ?s ?p ?o .
      
          OPTIONAL {
            ?s <http://ex.org/name> ?name .
            FILTER(lang(?name) = 'nl')
          }
        }`, { sources: [ store ]});

        const expectedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://ex.org/Pluto') ],
            [ DF.variable('p'), DF.namedNode('http://ex.org/type') ],
            [ DF.variable('o'), DF.namedNode('http://ex.org/Dog') ],
          ]),
          BF.bindings([
            [ DF.variable('name'), DF.literal('Lorem ipsum', 'nl') ],
            [ DF.variable('s'), DF.namedNode('http://ex.org/Mickey') ],
            [ DF.variable('p'), DF.namedNode('http://ex.org/name') ],
            [ DF.variable('o'), DF.literal('Lorem ipsum', 'nl') ],
          ]),
        ];

        await expect(result.execute()).resolves.toEqualBindingsStream(expectedResult);
      });

      it('should correctly handle leftJoin expression on targeting left', async() => {
        const store = new Store();

        store.addQuad(
          DF.namedNode('http://ex.org/s'),
          DF.namedNode('http://ex.org/p1'),
          DF.literal('4', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')),
        );
        store.addQuad(
          DF.namedNode('http://ex.org/s'),
          DF.namedNode('http://ex.org/p2'),
          DF.literal('10', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')),
        );

        const result = <QueryBindings> await engine.query(`
          SELECT * WHERE { 
          ?s <http://ex.org/p1> ?v1 .
          OPTIONAL {
            ?s <http://ex.org/p2> ?v2 .
            FILTER(?v1 < 3)
          }
        }`, { sources: [ store ]});

        const expectedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://ex.org/s') ],
            [ DF.variable('v1'), DF.literal('4', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
          ]),
        ];

        await expect(result.execute()).resolves.toEqualBindingsStream(expectedResult);

        // First filters are collected and a single filter wraps the group.
        // Then that outer filter in the right is placed as and expression for the leftJoin:
        // https://www.w3.org/TR/sparql12-query/#sparqlTranslateGraphPatterns
        const resultWithExtraFilter = <QueryBindings> await engine.query(`
          SELECT * WHERE { 
          ?s <http://ex.org/p1> ?v1 .
          OPTIONAL {
            ?s <http://ex.org/p2> ?v2 .
            FILTER(?v1 < 3) .
            FILTER( true ) .
          }
        }`, { sources: [ store ]});
        await expect(resultWithExtraFilter.execute()).resolves.toEqualBindingsStream(expectedResult);
      });

      it('should handle a leftJoin expression on an optional subquery that can not be bound', async() => {
        const store = new Store();
        const xsdInteger = DF.namedNode('http://www.w3.org/2001/XMLSchema#integer');
        store.addQuads([
          DF.quad(DF.namedNode('http://ex.org/a'), DF.namedNode('http://ex.org/id'), DF.literal('1', xsdInteger)),
          DF.quad(DF.namedNode('http://ex.org/a'), DF.namedNode('http://ex.org/name'), DF.literal('a')),
          DF.quad(DF.namedNode('http://ex.org/b'), DF.namedNode('http://ex.org/id'), DF.literal('2', xsdInteger)),
          DF.quad(DF.namedNode('http://ex.org/b'), DF.namedNode('http://ex.org/name'), DF.literal('b')),
          DF.quad(DF.namedNode('http://ex.org/b'), DF.namedNode('http://ex.org/name'), DF.literal('b2')),
          DF.quad(DF.namedNode('http://ex.org/c'), DF.namedNode('http://ex.org/id'), DF.literal('3', xsdInteger)),
        ]);

        // The FILTER only shares ?id with the left side, and the GROUP BY subquery can not be bound,
        // so this must be evaluated by a left join that evaluates the expression itself.
        const result = <QueryBindings> await engine.query(`
          PREFIX ex: <http://ex.org/>
          SELECT ?s ?t ?c WHERE {
            ?s ex:id ?id .
            OPTIONAL {
              { SELECT ?t (COUNT(*) AS ?c) WHERE { ?t ex:name ?n } GROUP BY ?t }
              ?t ex:id ?id2 .
              FILTER(?id = ?id2)
            }
          }
          ORDER BY ?s`, { sources: [ store ]});

        await expect(result.execute()).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://ex.org/a') ],
            [ DF.variable('t'), DF.namedNode('http://ex.org/a') ],
            [ DF.variable('c'), DF.literal('1', xsdInteger) ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://ex.org/b') ],
            [ DF.variable('t'), DF.namedNode('http://ex.org/b') ],
            [ DF.variable('c'), DF.literal('2', xsdInteger) ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://ex.org/c') ],
          ]),
        ]);
      });

      it('should handle join with empty estimate cardinality', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix ex: <http://example.org/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
ex:personA a ex:Person.
#ex:personA ex:hasName "Homer".
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX ex: <http://example.org/>
SELECT ?person ?personName WHERE {
    OPTIONAL {
        ?person ex:hasName ?personName
    }
    ?person a ex:Person
}
`, context)))).resolves.toHaveLength(1);
      });

      describe('correlation of a shared variable produced by a rename under the optional branch', () => {
        // Regression test for a bug where the join-optional(bind) physical actor produced a
        // cross join instead of a correlated left join,
        // whenever the shared OPTIONAL-side variable was not literally present in a leaf triple pattern,
        // but produced by an Extend (BIND/AS) wrapped in a Project (i.e. any sub-SELECT that renames a variable).
        let store: Store;

        beforeEach(() => {
          store = new Store();
          store.addQuads([
            DF.quad(DF.namedNode('ex:t1'), DF.namedNode('ex:p1'), DF.namedNode('ex:alice')),
            DF.quad(DF.namedNode('ex:t2'), DF.namedNode('ex:p1'), DF.namedNode('ex:bob')),
            DF.quad(DF.namedNode('ex:t1'), DF.namedNode('ex:statedBy'), DF.namedNode('ex:wiki')),
            DF.quad(DF.namedNode('ex:t2'), DF.namedNode('ex:statedBy'), DF.namedNode('ex:survey')),
          ]);
        });

        const expectedCorrelatedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('t'), DF.namedNode('ex:t1') ],
            [ DF.variable('s'), DF.namedNode('ex:alice') ],
            [ DF.variable('agent'), DF.namedNode('ex:wiki') ],
          ]),
          BF.bindings([
            [ DF.variable('t'), DF.namedNode('ex:t2') ],
            [ DF.variable('s'), DF.namedNode('ex:bob') ],
            [ DF.variable('agent'), DF.namedNode('ex:survey') ],
          ]),
        ];

        it('control: no rename on the OPTIONAL side', async() => {
          const result = <QueryBindings> await engine.query(`
            SELECT * WHERE {
              { SELECT ?t ?s WHERE { ?t <ex:p1> ?s } }
              OPTIONAL {
                SELECT ?t ?agent WHERE { ?t <ex:statedBy> ?agent }
              }
            }
          `, { sources: [ store ]});
          await expect(result.execute()).resolves.toEqualBindingsStream(expectedCorrelatedResult);
        });

        it('OPTIONAL side exposes the shared variable via a SELECT ... AS rename', async() => {
          const result = <QueryBindings> await engine.query(`
            SELECT * WHERE {
              { SELECT ?t ?s WHERE { ?t <ex:p1> ?s } }
              OPTIONAL {
                SELECT ( ?tOrig AS ?t ) ?agent WHERE { ?tOrig <ex:statedBy> ?agent }
              }
            }
          `, { sources: [ store ]});
          await expect(result.execute()).resolves.toEqualBindingsStream(expectedCorrelatedResult);
        });

        it('OPTIONAL side exposes the shared variable via BIND', async() => {
          const result = <QueryBindings> await engine.query(`
            SELECT * WHERE {
              { SELECT ?t ?s WHERE { ?t <ex:p1> ?s } }
              OPTIONAL {
                SELECT ?t ?agent WHERE {
                  ?tOrig <ex:statedBy> ?agent .
                  BIND(?tOrig AS ?t)
                }
              }
            }
          `, { sources: [ store ]});
          await expect(result.execute()).resolves.toEqualBindingsStream(expectedCorrelatedResult);
        });

        it('OPTIONAL side exposes the shared variable via an extra layer of subquery nesting', async() => {
          const result = <QueryBindings> await engine.query(`
            SELECT * WHERE {
              { SELECT ?t ?s WHERE { ?t <ex:p1> ?s } }
              OPTIONAL {
                SELECT ?t ?agent WHERE {
                  { SELECT ( ?tOrig AS ?t ) ?agent WHERE { ?tOrig <ex:statedBy> ?agent } }
                }
              }
            }
          `, { sources: [ store ]});
          await expect(result.execute()).resolves.toEqualBindingsStream(expectedCorrelatedResult);
        });
      });
    });

    describe('with a throwing fetch function', () => {
      function throwingFetch() {
        throw new Error('Fetch failed!');
      }

      it('should throw when querying once', async() => {
        await expect(engine.query(`
        SELECT ?s ?p ?o WHERE { ?s ?p ?o }`, {
          sources: [ 'https://my.failing.url' ],
          fetch: <any> throwingFetch,
        })).rejects.toThrow('Fetch failed!');
      });

      it('should throw when querying twice', async() => {
        await expect(engine.query(`
        SELECT ?s ?p ?o WHERE { ?s ?p ?o }`, {
          sources: [ 'https://my.failing.url' ],
          fetch: <any> throwingFetch,
        })).rejects.toThrow('Fetch failed!');

        await expect(engine.query(`
        SELECT ?s ?p ?o WHERE { ?s ?p ?o }`, {
          sources: [ 'https://my.failing.url' ],
          fetch: <any> throwingFetch,
        })).rejects.toThrow('Fetch failed!');
      });
    });

    describe('on a remote source', () => {
      it('with non-matching query with limit and filter', async() => {
        const bindingsStream = await engine.queryBindings(`
SELECT * WHERE {
  ?s ?p <http://purl.org/dc/terms/dontExist>
  FILTER(?s>1)
} LIMIT 1`, {
          sources: [ 'https://www.rubensworks.net/' ],
        });
        let called = 0;
        const dataListener = () => {
          called++;
        };
        bindingsStream.on('data', dataListener);
        await new Promise((resolve, reject) => {
          bindingsStream.on('error', reject);
          bindingsStream.on('end', resolve);
        });
        expect(called).toBe(0);
      });

      it('with two triple patterns over a paged collection', async() => {
        const bindingsStream = await engine.queryBindings(`
SELECT *
WHERE {
  <https://opendata.picturae.com/dataset/dre_a2a_webservice> <http://purl.org/dc/terms/identifier> ?i.
  <https://opendata.picturae.com/dataset/dre_a2a_webservice> <http://purl.org/dc/terms/issued> ?issued.
}`, {
          sources: [ 'https://opendata.picturae.com/catalog.ttl?page=1' ],
        });
        expect((await bindingsStream.toArray()).length > 0).toBeTruthy();
      });

      // TODO: re-enable this test once https://api.community.hubl.world/skills/ is back up (also performance/benchmark-web/input/queries/hubl...)
      // eslint-disable-next-line multiline-comment-style, style/spaced-comment, jest/no-commented-out-tests
      /*it('with join over union', async() => {
        const bindingsStream = await engine.queryBindings(`
SELECT * WHERE {
  <https://api.community.hubl.world/skills/> <http://www.w3.org/ns/ldp#contains> ?contains.
  {
    { ?contains <http://www.w3.org/2000/01/rdf-schema#label> ?preload_0. }
    UNION
    { ?contains <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> ?preload_1. }
  }
}`, {
          sources: [ 'https://api.community.hubl.world/skills/' ],
        });
        expect((await bindingsStream.toArray()).length > 0).toBeTruthy();
      });*/

      it('on the LOV SPARQL service description', async() => {
        await expect(engine.queryBindings(`
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT DISTINCT ?sq ?comment ?query
WHERE {
  ?sq a sh:SPARQLExecutable ;
    rdfs:comment ?comment ;
    sh:select ?query .
} ORDER BY ?sq`, {
          sources: [{ type: 'file', value: 'https://lov.linkeddata.es/dataset/lov/sparql' }],
        })).rejects.toThrow('Could not determine the media type of https://lov.linkeddata.es/dataset/lov/sparql from its content type (text/plain;charset=UTF-8) or the extension of its URL');
      });

      it('on the LOV SPARQL service description with property paths (2)', async() => {
        await expect(engine.queryBindings(`
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT DISTINCT ?sq ?comment ?query
WHERE {
  ?sq a sh:SPARQLExecutable ;
    rdfs:comment ?comment ;
    sh:select|sh:ask|sh:construct|sh:describe ?query .
} ORDER BY ?sq`, {
          sources: [{ type: 'file', value: 'https://lov.linkeddata.es/dataset/lov/sparql' }],
        })).rejects.toThrow('Could not determine the media type of https://lov.linkeddata.es/dataset/lov/sparql from its content type (text/plain;charset=UTF-8) or the extension of its URL');
      });

      it('should time out slow SPARQL service description requests and continue processing', async() => {
        await engine.invalidateHttpCache();

        const endpoint = 'https://example.org/sparql';
        const entity = 'http://example.org/entity/Q42';

        let serviceDescriptionAbortedResolve!: () => void;
        const serviceDescriptionAborted = new Promise<void>((resolve) => {
          serviceDescriptionAbortedResolve = resolve;
        });

        let serviceDescriptionAbortReason: unknown;
        let serviceDescriptionInitSignal: AbortSignal | undefined;
        let queryRequested = false;
        let queryInitSignal: AbortSignal | undefined;

        const customFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          const method = init?.method ?? (typeof input === 'string' || input instanceof URL ? 'GET' : input.method);

          if (url === endpoint && method === 'GET') {
            if (!init?.signal) {
              return Promise.reject(new Error('Expected an AbortSignal for SPARQL service description request'));
            }
            serviceDescriptionInitSignal = init.signal;

            if (init.signal.aborted) {
              serviceDescriptionAbortReason = init.signal.reason;
              serviceDescriptionAbortedResolve();
              return Promise.reject(init.signal.reason);
            }

            return new Promise<Response>((_resolve, reject) => {
              init.signal!.addEventListener('abort', () => {
                serviceDescriptionAbortReason = init.signal!.reason;
                serviceDescriptionAbortedResolve();
                reject(init.signal!.reason);
              }, { once: true });
            });
          }

          if (url.startsWith(endpoint)) {
            queryRequested = true;
            queryInitSignal = init?.signal ?? undefined;
            return Promise.resolve(new Response(JSON.stringify({
              head: { vars: [ 's' ]},
              results: { bindings: [
                { s: { type: 'uri', value: entity }},
              ]},
            }), { status: 200, headers: { 'Content-Type': 'application/sparql-results+json' }}));
          }

          return Promise.reject(new Error(`Unexpected fetch call to ${url}`));
        };

        const bindingsStream = await engine.queryBindings(
          `SELECT ?s WHERE { VALUES ?s { <${entity}> } }`,
          { sources: [ endpoint ], fetch: customFetch },
        );

        const bindingsExpectationPromise = expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode(entity) ],
          ]),
        ]);

        await serviceDescriptionAborted;
        await bindingsExpectationPromise;

        expect(serviceDescriptionAbortReason).toBeInstanceOf(Error);
        expect((<Error> serviceDescriptionAbortReason).message)
          .toContain(`Fetch timed out for ${endpoint} after 3000 ms`);
        expect(queryRequested).toBeTruthy();
        expect(queryInitSignal).not.toBe(serviceDescriptionInitSignal);
      });

      it('should not push distinct construct into a SPARQL endpoint', async() => {
        const quadsStream = await engine.queryQuads(`
PREFIX dcat: <http://www.w3.org/ns/dcat#>
construct { ?s a dcat:Dataset }
where {
  ?s a dcat:Dataset ;
    dcat:distribution ?distro . FILTER(?s = <http://data.bibliotheken.nl/id/dataset/rise-alba>)
}`, {
          distinctConstruct: true,
          sources: [{ type: 'sparql', value: 'https://datasetregister.netwerkdigitaalerfgoed.nl/sparql' }],
        });
        await expect((quadsStream.toArray())).resolves.toHaveLength(1);
      });

      it('should not push unsupported extension functions into a SPARQL endpoint', async() => {
        const bindingsStream = await engine.queryBindings(`
PREFIX dbr: <http://dbpedia.org/resource/>
PREFIX dbo: <http://dbpedia.org/ontology/>
PREFIX tfn: <https://w3id.org/time-fn#>

SELECT ?birthDate
WHERE {
  dbr:Haren_Das dbo:birthDate ?date;
                 dbo:birthPlace ?birthPlace.
  ?birthPlace dbo:utcOffset ?timezone.
  BIND (tfn:bindDefaultTimezone(?date, ?timezone) AS ?birthDate)
}`, {
          sources: [ 'https://dbpedia.org/sparql' ],
          extensionFunctions: {
            'https://w3id.org/time-fn#bindDefaultTimezone': async function(args: RDF.Term[]) {
              return args[0];
            },
          },
        });
        await expect((bindingsStream.toArray())).resolves.toHaveLength(1);
      });

      it('on a SPARQL endpoint detected via Server header', async() => {
        const result = await engine.queryBindings(`
        SELECT * WHERE {
          ?s ?p ?o.
        } LIMIT 1`, { sources: [ 'http://data.cervantesvirtual.com/openrdf-sesame/repositories/data' ]});

        const expectedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://www.openlinksw.com/virtrdf-data-formats#default-iid') ],
            [ DF.variable('p'), DF.namedNode('http://www.w3.org/1999/02/22-rdf-syntax-ns#type') ],
            [ DF.variable('o'), DF.namedNode('http://www.openlinksw.com/schemas/virtrdf#QuadMapFormat') ],
          ]),
        ];

        await expect(result).toEqualBindingsStream(expectedResult);
      });
    });

    describe('on multiple sources', () => {
      it.each([
        [ 'FILTER NOT EXISTS', 'SELECT ?s { ?s <ex:p> ?o FILTER NOT EXISTS { ?s <ex:q> ?x } }', [ 'ex:s', 'ex:s' ]],
        [ 'BIND NOT EXISTS', 'SELECT ?s { ?s <ex:p> ?o BIND(NOT EXISTS { ?s <ex:q> ?x } AS ?b) }', [ 'ex:s', 'ex:s' ]],
        [ 'MINUS', 'SELECT ?s WHERE { ?s <ex:p> ?o MINUS { ?s <ex:q> ?x } }', [ 'ex:s', 'ex:s' ]],
        [ 'COUNT', 'SELECT (COUNT(*) AS ?s) WHERE { ?x <ex:q> ?y }', [ '0' ]],
        [ 'zero-or-more path', 'SELECT ?s WHERE { <ex:s> <ex:q>* ?s }', [ 'ex:s' ]],
        [ 'zero-or-one path', 'SELECT ?s WHERE { <ex:s> <ex:q>? ?s }', [ 'ex:s' ]],
      ])('with a %s over a pattern that none of the sources has results for', async(_, query, expected) => {
        // Such patterns are pruned from the query, which should not affect the operations around them
        const createStore = (): RdfStore => {
          const store = RdfStore.createDefault();
          store.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
          return store;
        };
        const bindings = await (await engine.queryBindings(query, { sources: [ createStore(), createStore() ]}))
          .toArray();
        expect(bindings.map(entry => entry.get('s')!.value)).toEqual(expected);
      });

      it.each([
        [ 'FILTER NOT EXISTS', 'SELECT ?s ?b { ?s <ex:r> ?o FILTER NOT EXISTS { ?s <ex:q> ?x } }', [ 'ex:s' ], []],
        [ 'BIND EXISTS', 'SELECT ?s ?b { ?s <ex:r> ?o BIND(EXISTS { ?s <ex:q> ?x } AS ?b) }', [ 'ex:s' ], [ 'false' ]],
        [
          'BIND NOT EXISTS',
          'SELECT ?s ?b { ?s <ex:r> ?o BIND(NOT EXISTS { ?s <ex:q> ?x } AS ?b) }',
          [ 'ex:s' ],
          [ 'true' ],
        ],
        [
          'FILTER NOT EXISTS with a UNION',
          `SELECT ?s { ?s <ex:r> ?o FILTER NOT EXISTS {
            { ?s <ex:p> ?y FILTER(?y = <ex:x>) } UNION { ?s <ex:q> ?x }
          } }`,
          [ 'ex:s' ],
          [],
        ],
        [
          'FILTER NOT EXISTS with a COUNT',
          'SELECT ?s { ?s <ex:r> ?o FILTER NOT EXISTS { SELECT (COUNT(*) AS ?c) { ?s <ex:q> ?x } } }',
          [],
          [],
        ],
      ])('with a %s over a pattern that none of the SPARQL endpoints has results for', async(_, query, s, b) => {
        // The other patterns only have results in a single endpoint, which may then receive the (NOT) EXISTS
        const endpoint1 = 'http://example.org/pruned-exists1/sparql';
        const endpoint2 = 'http://example.org/pruned-exists2/sparql';
        const store1 = RdfStore.createDefault();
        store1.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:r'), DF.namedNode('ex:o')));
        const store2 = RdfStore.createDefault();
        store2.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
        const bindings = await (await engine.queryBindings(query, {
          sources: [ endpoint1, endpoint2 ],
          fetch: createSparqlEndpointsFetch({ [endpoint1]: store1, [endpoint2]: store2 }),
        })).toArray();
        expect(bindings.map(entry => entry.get('s')!.value)).toEqual(s);
        expect(bindings.flatMap(entry => entry.has('b') ? [ entry.get('b')!.value ] : [])).toEqual(b);
      });

      it('with an explicit SERVICE clause without sources in context', async() => {
        const bindingsStream = await engine.queryBindings(`
SELECT ?movie ?title ?name
WHERE {
  SERVICE <https://fragments.dbpedia.org/2016-04/en> {
    ?movie dbpedia-owl:starring [ rdfs:label "Brad Pitt"@en ];
         rdfs:label ?title;
         dbpedia-owl:director [ rdfs:label ?name ].
    FILTER LANGMATCHES(LANG(?title), "EN")
    FILTER LANGMATCHES(LANG(?name),  "EN")
  }
}`, {
          sources: [],
        });
        await expect(bindingsStream.toArray()).resolves.toHaveLength(43);
      });

      it('with explicit SERVICE clauses without sources in context', async() => {
        const bindingsStream = await engine.queryBindings(`
SELECT ?person ?name ?book ?title {
  SERVICE <https://fragments.dbpedia.org/2016-04/en> {
    ?person dbpedia-owl:birthPlace [ rdfs:label "San Francisco"@en ].
  }
  SERVICE <https://data.linkeddatafragments.org/viaf> {
    ?viafID schema:sameAs ?person;
               schema:name ?name.
  }
  SERVICE <https://data.linkeddatafragments.org/harvard> {
    ?book dc:contributor [ foaf:name ?name ];
              dc:title ?title.
  }
} LIMIT 10
`, {
          sources: [],
        });
        await expect(bindingsStream.toArray()).resolves.toHaveLength(10);
      });

      it('should not prune a SPARQL endpoint for a class of which its VoID description has no count', async() => {
        const endpoint1 = 'http://example.org/void-class1/sparql';
        const endpoint2 = 'http://example.org/void-class2/sparql';
        const store1 = RdfStore.createDefault();
        store1.addQuad(DF.quad(
          DF.namedNode('ex:s'),
          DF.namedNode('http://www.w3.org/1999/02/22-rdf-syntax-ns#type'),
          DF.namedNode('ex:C'),
        ));
        const endpointsFetch = createSparqlEndpointsFetch({
          [endpoint1]: store1,
          [endpoint2]: RdfStore.createDefault(),
        });
        // The class partition lists the class, but not its number of entities
        const serviceDescription = `
@prefix sd: <http://www.w3.org/ns/sparql-service-description#> .
@prefix void: <http://rdfs.org/ns/void#> .
<${endpoint1}> a sd:Service ;
  sd:endpoint <${endpoint1}> ;
  sd:feature sd:UnionDefaultGraph ;
  sd:defaultDataset <${endpoint1}#dataset> .
<${endpoint1}#dataset> a sd:Dataset ;
  sd:defaultGraph <${endpoint1}#default-graph> ;
  sd:namedGraph <ex:graph> .
<${endpoint1}#default-graph> a sd:Graph ;
  void:triples 1 .
<ex:graph> a sd:NamedGraph ;
  sd:name <ex:graph> ;
  sd:graph <${endpoint1}#graph> .
<${endpoint1}#graph> a sd:Graph ;
  void:triples 1 ;
  void:classPartition [ void:class <ex:C> ] .`;
        const bindingsStream = await engine.queryBindings(`SELECT * { ?s a <ex:C> }`, {
          sources: [{ type: 'sparql', value: endpoint1 }, { type: 'sparql', value: endpoint2 }],
          fetch: async(input: RequestInfo | URL, init?: RequestInit) =>
            String(input) === endpoint1 && !init?.body ?
              new Response(serviceDescription, { status: 200, headers: { 'content-type': 'text/turtle' }}) :
              endpointsFetch(input, init),
        });
        await expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DF.variable('s'), DF.namedNode('ex:s') ]]),
        ]);
      });

      describe('with a FILTER (NOT) EXISTS next to a SERVICE clause', () => {
        const endpoint = 'http://example.org/service-exists/sparql';
        let context: QueryStringContext;
        beforeEach(() => {
          const store = RdfStore.createDefault();
          store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:q'), DF.namedNode('ex:o')));
          // Only ex:s2 has ex:q in the endpoint, so evaluating the EXISTS there swaps the results
          const endpointStore = RdfStore.createDefault();
          endpointStore.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
          endpointStore.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
          endpointStore.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:q'), DF.namedNode('ex:o')));
          context = {
            sources: [ store ],
            fetch: createSparqlEndpointsFetch({ [endpoint]: endpointStore }),
          };
        });

        it('should evaluate EXISTS over the sources in the context', async() => {
          const bindingsStream = await engine.queryBindings(`
            SELECT ?s WHERE {
              SERVICE <${endpoint}> { ?s <ex:p> ?o }
              FILTER EXISTS { ?s <ex:q> ?x }
            }`, context);
          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([[ DF.variable('s'), DF.namedNode('ex:s1') ]]),
          ]);
        });

        it('should evaluate NOT EXISTS over the sources in the context', async() => {
          const bindingsStream = await engine.queryBindings(`
            SELECT ?s WHERE {
              SERVICE <${endpoint}> { ?s <ex:p> ?o }
              FILTER NOT EXISTS { ?s <ex:q> ?x }
            }`, context);
          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([[ DF.variable('s'), DF.namedNode('ex:s2') ]]),
          ]);
        });
      });

      describe('with a FILTER NOT EXISTS over multiple SPARQL endpoints', () => {
        const endpoint1 = 'http://example.org/not-exists1/sparql';
        const endpoint2 = 'http://example.org/not-exists2/sparql';
        let context: QueryStringContext;
        beforeEach(() => {
          const store1 = RdfStore.createDefault();
          store1.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
          // No endpoint has ex:q, so the pattern within the NOT EXISTS is pruned for all of them
          context = {
            sources: [ endpoint1, endpoint2 ],
            fetch: createSparqlEndpointsFetch({ [endpoint1]: store1, [endpoint2]: RdfStore.createDefault() }),
          };
        });

        it('should evaluate NOT EXISTS in an ASK query', async() => {
          await expect(engine.queryBoolean(`
            ASK { ?s <ex:p> ?o FILTER NOT EXISTS { ?s <ex:q> ?x } }`, context)).resolves.toBe(true);
        });

        it('should evaluate NOT EXISTS in an OPTIONAL', async() => {
          const bindingsStream = await engine.queryBindings(`
            SELECT ?s {
              ?s <ex:p> ?o
              OPTIONAL { ?s <ex:p> ?y FILTER NOT EXISTS { ?s <ex:q> ?x } }
            }`, context);
          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([[ DF.variable('s'), DF.namedNode('ex:s') ]]),
          ]);
        });
      });

      describe('with a failing SPARQL endpoint', () => {
        const endpoint1 = 'http://example.org/failing1/sparql';
        const endpoint2 = 'http://example.org/failing2/sparql';
        let context: QueryStringContext;
        beforeEach(() => {
          const store1 = RdfStore.createDefault();
          store1.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
          const endpointsFetch = createSparqlEndpointsFetch({ [endpoint1]: store1 });
          context = {
            sources: [{ type: 'sparql', value: endpoint1 }, { type: 'sparql', value: endpoint2 }],
            fetch: async(input: RequestInfo | URL, init?: RequestInit) =>
              String(input instanceof Request ? input.url : input).startsWith(endpoint2) ?
                new Response('Internal error', { status: 500 }) :
                endpointsFetch(input, init),
          };
        });

        it('should fail outside of lenient mode', async() => {
          const bindingsStream = await engine.queryBindings(`SELECT * { ?s <ex:p> ?o }`, context);
          await expect(bindingsStream.toArray()).rejects
            .toThrow(`Invalid SPARQL endpoint response from ${endpoint2} (HTTP status 500)`);
        });

        it('should produce the results of the other endpoints in lenient mode', async() => {
          const bindingsStream = await engine.queryBindings(`SELECT * { ?s <ex:p> ?o }`, { ...context, lenient: true });
          await expect(bindingsStream).toEqualBindingsStream([
            BF.bindings([
              [ DF.variable('s'), DF.namedNode('ex:s') ],
              [ DF.variable('o'), DF.namedNode('ex:o') ],
            ]),
          ]);
        });
      });
    });

    describe('compositefile source', () => {
      it('should query over a compositefile source with multiple file URLs', async() => {
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?o.
    }`, {
          sources: [{
            type: 'compositefile',
            value: [
              'https://www.rubensworks.net/',
              'https://raw.githubusercontent.com/w3c/data-shapes/gh-pages/shacl-compact-syntax/tests/valid/basic-shape-iri.ttl',
            ],
          }],
        });
        expect((await arrayifyStream(await result.execute())).length).toBeGreaterThan(0);
      });

      it('should produce the same results as individual file sources grouped by the optimizer', async() => {
        const query = `SELECT * WHERE { ?s ?p ?o }`;
        const compositeResult = await engine.queryBindings(query, {
          sources: [{
            type: 'compositefile',
            value: [
              'https://www.rubensworks.net/',
              'https://raw.githubusercontent.com/w3c/data-shapes/gh-pages/shacl-compact-syntax/tests/valid/basic-shape-iri.ttl',
            ],
          }],
        });
        const compositeBindings = await compositeResult.toArray();

        // Two file-type sources will be grouped into a compositefile by the optimizer
        const groupedResult = await engine.queryBindings(query, {
          sources: [
            { type: 'file', value: 'https://www.rubensworks.net/' },
            { type: 'file', value: 'https://raw.githubusercontent.com/w3c/data-shapes/gh-pages/shacl-compact-syntax/tests/valid/basic-shape-iri.ttl' },
          ],
        });
        const groupedBindings = await groupedResult.toArray();

        expect(compositeBindings).toHaveLength(groupedBindings.length);
        expect(compositeBindings.length).toBeGreaterThan(0);
      });

      it('should internally use a single compositefile source when grouping file sources', async() => {
        const url1 = 'https://www.rubensworks.net/';
        const url2 = 'https://raw.githubusercontent.com/w3c/data-shapes/gh-pages/shacl-compact-syntax/tests/valid/basic-shape-iri.ttl';

        // Explain the physical plan for two individual file sources
        const result = await engine.explain(`SELECT * WHERE { ?s ?p ?o }`, {
          sources: [
            { type: 'file', value: url1 },
            { type: 'file', value: url2 },
          ],
        }, 'physical');

        // The physical plan should show a single composite source, not two separate file sources
        expect(result.data).toContain(`QuerySourceRdfJs(composite: ${url1},${url2})`);
        // Only one source (SkolemID:0), not two (SkolemID:0 and SkolemID:1)
        expect(result.data).not.toContain('SkolemID:1');
      });
    });

    describe('property paths', () => {
      it('should join a negated property set with a variable named like an internal one', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')),
          DF.quad(DF.namedNode('ex:o'), DF.namedNode('ex:q'), DF.namedNode('ex:z')),
        ]);
        await expect(engine.queryBindings(`SELECT ?b { ?x !<ex:q> ?y . ?y <ex:q>* ?b }`, {
          sources: [ store ],
        })).resolves.toEqualBindingsStream([
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:o') ]]),
          BF.bindings([[ DF.variable('b'), DF.namedNode('ex:z') ]]),
        ]);
      });

      it.each([
        [ '?x ex:a? ?y . ?x ex:b ?z', 12 ],
        [ '?x (^ex:a)+ ?y . ?y ex:b ?z', 12 ],
        [ '?x ex:a+ ?y . ?x ex:b ?z', 12 ],
        [ 'ex:n2 ex:a* ?b . ?b ex:b ?z', 2 ],
      ])('should find all solutions of joins over an ordered store for %s', async(pattern, expected) => {
        // Nodes are linked in pairs, so every path from a node reaches both that node and its partner
        const pairs = [[ 'n1', 'n2' ], [ 'n2', 'n1' ], [ 'n3', 'n4' ], [ 'n4', 'n3' ], [ 'n5', 'n6' ], [ 'n6', 'n5' ]];
        const store = RdfStore.createOrdered({});
        for (const [ node, partner ] of pairs) {
          store.addQuad(DF.quad(DF.namedNode(`ex:${node}`), DF.namedNode('ex:a'), DF.namedNode(`ex:${partner}`)));
          store.addQuad(DF.quad(DF.namedNode(`ex:${node}`), DF.namedNode('ex:b'), DF.namedNode('ex:z')));
        }
        const bindingsStream = await engine
          .queryBindings(`PREFIX ex: <ex:> SELECT * WHERE { ${pattern} }`, { sources: [ store ]});
        await expect(bindingsStream.toArray()).resolves.toHaveLength(expected);
      });

      it('should find one-or-more paths in the named graphs of multiple sources', async() => {
        const stores = [ 'ex:b', 'ex:c' ].map((object) => {
          const store = RdfStore.createDefault();
          store.addQuad(
            DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode(object), DF.namedNode('ex:g')),
          );
          return store;
        });
        const bindingsStream = await engine
          .queryBindings('SELECT * WHERE { GRAPH ?g { ?s <ex:p>+ ?o } }', { sources: <any> stores });
        await expect(bindingsStream.toArray()).resolves.toHaveLength(2);
      });

      describe('of zero length that take their nodes from a join', () => {
        /**
         * Create a store with random quads between a few nodes, so that many of these are self-loops.
         * @param seed The seed of the random generator.
         * @return The store.
         */
        function createRandomStore(seed: number): RdfStore {
          const store = RdfStore.createDefault();
          // Unrelated quads make the paths large enough for bind joins
          for (let i = 0; i < (seed % 5 === 0 ? 1_500 : 0); i++) {
            store.addQuad(DF.quad(DF.namedNode(`ex:m${i}`), DF.namedNode('ex:p0'), DF.namedNode(`ex:m${i >> 1}`)));
          }
          const random = (max: number): number => {
            seed = (seed * 48_271) % 2_147_483_647;
            return seed % max;
          };
          const node = (): RDF.NamedNode | RDF.BlankNode =>
            random(4) === 0 ? DF.blankNode(`b${random(2)}`) : DF.namedNode(`ex:n${random(3)}`);
          for (let i = 0; i < 12; i++) {
            store.addQuad(DF.quad(node(), DF.namedNode(`ex:p${random(2)}`), node(), DF.defaultGraph()));
            store.addQuad(DF.quad(node(), DF.namedNode(`ex:p${random(2)}`), node(), DF.namedNode(`ex:g${random(2)}`)));
          }
          return store;
        }

        async function getSolutions(query: string, context: any): Promise<RDF.Bindings[]> {
          return (await engine.queryBindings(`PREFIX ex: <ex:> SELECT * ${query}`, context)).toArray();
        }

        it('should send valid queries to SPARQL endpoints', async() => {
          const endpoint = 'http://example.org/sparql';
          const store = createRandomStore(1);
          const query = `WHERE {
            ?s ex:p1+ ?x . ?s (ex:p0/ex:p1)? ?o .
            FILTER(isIRI(?s) && isIRI(?x) && isIRI(?o))
          }`;
          await expect(getSolutions(query, {
            sources: [ endpoint, RdfStore.createDefault() ],
            fetch: createSparqlEndpointsFetch({ [endpoint]: store }),
          })).resolves.toEqualBindingsArray(await getSolutions(query, { sources: [ store ]}), true);
        });

        it.each<string[]>([
          [ '?s ex:p1 ?x .', '?s ex:p0? ?o' ],
          [ '?s ex:p1 ?x .', '?s ex:p0* ?o' ],
          [ '?x ex:p1 ?o .', '?s ex:p0* ?o' ],
          [ '?s ex:p1 ?o .', '?s ex:p0* ?o' ],
          [ '?s ex:p1 ex:n0 .', '?s (ex:p0/ex:p1)? ?o' ],
          [ '?s ex:p1 ?x .', '?s (ex:p0|^ex:p1)* ?o' ],
          [ '?s ex:p1+ ?x .', '?s ex:p0? ?o' ],
          [ '?x ex:p1 ?s . { SELECT ?s WHERE { ?s ex:p0 ?y } }', '?s ex:p0* ?o' ],
          [ '?s ex:p1 ?x . OPTIONAL { ?x ex:p0 ?y } FILTER(?x != ex:n1)', '?s ex:p0? ?o' ],
          [ '?x ex:p1 ?s . ?o ex:p1 ex:n0 .', '?s ex:p0* ?o' ],
          [ '?s ex:p1 ?x .', '?x ex:p0* ?y', '?y ex:p1? ?z' ],
        ])('should keep all solutions for %s %s', async(patterns, ...paths) => {
          const getQueries = (pathPatterns: string): string[] => {
            const where = `{ ${patterns} ${pathPatterns} }`;
            return [ `WHERE ${where}`, `WHERE { GRAPH ?g ${where} }`, `FROM ex:g0 WHERE ${where}` ];
          };
          const queries = getQueries(paths.join(' . '));
          // Paths in a sub-select are not joined with the patterns outside of it, so these are not rewritten
          const originalQueries = getQueries(paths.map(path => `{ SELECT * WHERE { ${path} } }`).join(' '));
          for (let seed = 1; seed <= 10; seed++) {
            const store = createRandomStore(seed);
            for (const sources of [[ store ], [ store, store ]]) {
              for (const [ i, query ] of queries.entries()) {
                await expect(getSolutions(query, { sources })).resolves
                  .toEqualBindingsArray(await getSolutions(originalQueries[i], { sources }), true);
              }
            }
          }
        });
      });

      it('should handle zero-or-more paths with lists', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
PREFIX fhir: <http://hl7.org/fhir/>

<http://hl7.org/fhir/Observation/58671>
  fhir:id [ fhir:v "58671" ];
  fhir:value [
    fhir:coding ( [
      a <http://snomed.info/id/8517006>;
    ] )
  ];
  fhir:component ( [
    fhir:value [
      fhir:coding [] # comment this line
    ];
  ] ).
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX fhir: <http://hl7.org/fhir/>
SELECT ?obsId {
  ?obs
    fhir:id [ fhir:v ?obsId ].
  ?obs fhir:value [
      fhir:coding [ rdf:rest*/rdf:first [
        a <http://snomed.info/id/8517006> ;
      ] ]
    ].
}
`, context)))).resolves.toHaveLength(1);
      });

      it('should handle zero-or-more paths with 2 variables for no data', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT * {
  ?s rdf:rest* ?p.
}
`, context)))).resolves.toHaveLength(0);
      });

      it('should handle one-or-more paths with 2 variables for no data', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT * {
  ?s rdf:rest+ ?p.
}
`, context)))).resolves.toHaveLength(0);
      });

      it('should handle one-or-more paths with the same variable as subject and object', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix : <http://example.org/> .
:a :knows :b . :b :knows :c . :c :knows :a .
:g :knows :g .
:h :knows :h . :h :knows :x .
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect(arrayifyStream(await engine.queryBindings(`
PREFIX : <http://example.org/>
SELECT ?s {
  ?s :knows+ ?s.
}
`, context))).resolves.toEqualBindingsArray([
          BF.bindings([[ DF.variable('s'), DF.namedNode('http://example.org/a') ]]),
          BF.bindings([[ DF.variable('s'), DF.namedNode('http://example.org/b') ]]),
          BF.bindings([[ DF.variable('s'), DF.namedNode('http://example.org/c') ]]),
          BF.bindings([[ DF.variable('s'), DF.namedNode('http://example.org/g') ]]),
          BF.bindings([[ DF.variable('s'), DF.namedNode('http://example.org/h') ]]),
        ], true);
      });

      it('should handle one-or-more paths with the same variable as subject and object in named graphs', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix : <http://example.org/> .
:g1 { :a :knows :b . :b :knows :a . }
:g2 { :b :knows :c . :c :knows :b . :d :knows :b . }
`,
              mediaType: 'application/trig',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect(arrayifyStream(await engine.queryBindings(`
PREFIX : <http://example.org/>
SELECT ?s ?b {
  GRAPH ?b { ?s :knows+ ?s. }
}
`, context))).resolves.toEqualBindingsArray([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://example.org/a') ],
            [ DF.variable('b'), DF.namedNode('http://example.org/g1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://example.org/b') ],
            [ DF.variable('b'), DF.namedNode('http://example.org/g1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://example.org/b') ],
            [ DF.variable('b'), DF.namedNode('http://example.org/g2') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://example.org/c') ],
            [ DF.variable('b'), DF.namedNode('http://example.org/g2') ],
          ]),
        ], true);
      });

      it('should handle zero-or-more paths with 1 variable for no data', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT * {
  ?s rdf:rest* rdf:nil.
}
`, context)))).resolves.toHaveLength(1);
      });

      it('should handle one-or-more paths with 1 variable for no data', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT * {
  ?s rdf:rest+ rdf:nil.
}
`, context)))).resolves.toHaveLength(0);
      });

      it('should handle one-or-more paths with 0 variables for no data', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT * {
  rdf:nil rdf:rest+ rdf:nil.
}
`, context)))).resolves.toHaveLength(0);
      });

      it('should handle zero-or-more paths with 0 variables for no data', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT * {
  rdf:nil rdf:rest* rdf:nil.
}
`, context)))).resolves.toHaveLength(1);
      });

      it('should handle one-or-more paths in EXISTS', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix ex: <http://example.org/>.
@prefix owl: <http://www.w3.org/2002/07/owl#>.
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>.
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.

ex:class1 a owl:Class; rdfs:label "asdf".
ex:qwer1 a owl:Class;
    rdfs:label "qwer1".
ex:qwer2 a owl:Class;
    rdfs:label "qwer2".
ex:class2 a owl:Class;
    rdfs:label "class2".
ex:qwer3 a owl:Class;
    rdfs:label "qwer3";
    a ex:qwer5.
ex:qwer12 a owl:ObjectProperty;
    rdfs:label "qwer12".
ex:qwer13 a owl:Class.
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect((arrayifyStream(await engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX ex: <http://example.org/>

SELECT
    ?class
    ?label
    ( EXISTS { ?class rdfs:subClassOf+ ex:class1 } AS ?class1 )
    ( EXISTS { ?class rdfs:subClassOf+ ex:class2 } AS ?class2 )
WHERE {
    ?class rdf:type owl:Class ;
           rdfs:label ?label .
    FILTER ( STRSTARTS( STR(?class), STR(ex:) ) )
    FILTER ( ?class NOT IN ( ex:class1, ex:class2 ) )
}
`, context)))).resolves.toHaveLength(3);
      });

      describe('should handle zero-or-more over links', () => {
        it('should correctly terminate for an n3.js store', async() => {
          const store = new Store();
          const A = DF.namedNode('http://example.org/a');
          const B = DF.namedNode('http://example.org/b');
          const C = DF.namedNode('http://example.org/c');
          const P = DF.namedNode('http://example.org/p');

          store.addQuad(A, P, B);
          store.addQuad(A, P, C);
          store.addQuad(B, P, A);
          store.addQuad(B, P, C);
          store.addQuad(C, P, A);
          store.addQuad(C, P, B);

          const result = <QueryBindings> await engine.query(`
        PREFIX : <http://example.org/>
        SELECT * WHERE {
            ?a (:p/:p)* :b .
        }`, { sources: [ store ]});

          await expect(result.execute()).resolves.toEqualBindingsStream([
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/b') ],
            ]),
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/c') ],
            ]),
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/a') ],
            ]),
          ]);
        });

        it('should correctly terminate for an rdf-stores store', async() => {
          const store = RdfStore.createDefault();
          const A = DF.namedNode('http://example.org/a');
          const B = DF.namedNode('http://example.org/b');
          const C = DF.namedNode('http://example.org/c');
          const P = DF.namedNode('http://example.org/p');

          store.addQuad(DF.quad(A, P, B));
          store.addQuad(DF.quad(A, P, C));
          store.addQuad(DF.quad(B, P, A));
          store.addQuad(DF.quad(B, P, C));
          store.addQuad(DF.quad(C, P, A));
          store.addQuad(DF.quad(C, P, B));

          const result = <QueryBindings> await engine.query(`
        PREFIX : <http://example.org/>
        SELECT * WHERE {
            ?a (:p/:p)* :b .
        }`, { sources: [ store ]});

          await expect(result.execute()).resolves.toEqualBindingsStream([
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/b') ],
            ]),
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/a') ],
            ]),
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/c') ],
            ]),
          ]);
        });

        it('should correctly terminate for an rdf-stores store with nodes index', async() => {
          const store = RdfStore.createDefault(true);
          const A = DF.namedNode('http://example.org/a');
          const B = DF.namedNode('http://example.org/b');
          const C = DF.namedNode('http://example.org/c');
          const P = DF.namedNode('http://example.org/p');

          store.addQuad(DF.quad(A, P, B));
          store.addQuad(DF.quad(A, P, C));
          store.addQuad(DF.quad(B, P, A));
          store.addQuad(DF.quad(B, P, C));
          store.addQuad(DF.quad(C, P, A));
          store.addQuad(DF.quad(C, P, B));

          const result = <QueryBindings> await engine.query(`
        PREFIX : <http://example.org/>
        SELECT * WHERE {
            ?a (:p/:p)* :b .
        }`, { sources: [ store ]});

          await expect(result.execute()).resolves.toEqualBindingsStream([
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/b') ],
            ]),
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/a') ],
            ]),
            BF.bindings([
              [ DF.variable('a'), DF.namedNode('http://example.org/c') ],
            ]),
          ]);
        });
      });

      describe('should handle zero-or-more paths with lists after a link', () => {
        it('for the built-in store and parser', async() => {
          const context: QueryStringContext = {
            sources: [
              {
                type: 'serialized',
                value: `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <https://example.org/> .
ex:devShape a sh:NodeShape ;
    sh:targetClass ex:Main ;
    sh:property [
        sh:path ex:foo ;
        sh:in ( ex:bar1 ex:bar2 ex:bar3 ex:bar4 ex:bar5 ex:bar6 ex:bar7 ex:bar8 ex:bar9 ex:bar10 ) ;
    ] .
`,
                mediaType: 'text/turtle',
                baseIRI: 'http://example.org/',
              },
            ],
          };

          await expect((arrayifyStream(await engine.queryBindings(`
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT ?option WHERE {
    ?nodeShape sh:property ?propertyShape .
    ?propertyShape sh:in/rdf:rest*/rdf:first ?option .
}
`, context)))).resolves.toHaveLength(10);
        });

        it('for an rdf-stores store', async() => {
          const store = RdfStore.createDefault();
          await new Promise(resolve => store.import(stringToStream(`@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <https://example.org/> .
ex:devShape a sh:NodeShape ;
    sh:targetClass ex:Main ;
    sh:property [
        sh:path ex:foo ;
        sh:in ( ex:bar1 ex:bar2 ex:bar3 ex:bar4 ex:bar5 ex:bar6 ex:bar7 ex:bar8 ex:bar9 ex:bar10 ) ;
    ] .`).pipe(new StreamParser())).on('end', resolve));

          await expect((arrayifyStream(await engine.queryBindings(`
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT ?option WHERE {
    ?nodeShape sh:property ?propertyShape .
    ?propertyShape sh:in/rdf:rest*/rdf:first ?option .
}
`, { sources: [ store ]})))).resolves.toHaveLength(10);
        });

        it('for an n3.js store', async() => {
          const store = new Store();
          await once(store.import(stringToStream(`@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <https://example.org/> .
ex:devShape a sh:NodeShape ;
    sh:targetClass ex:Main ;
    sh:property [
        sh:path ex:foo ;
        sh:in ( ex:bar1 ex:bar2 ex:bar3 ex:bar4 ex:bar5 ex:bar6 ex:bar7 ex:bar8 ex:bar9 ex:bar10 ) ;
    ] .`).pipe(new StreamParser())), 'end');

          await expect((arrayifyStream(await engine.queryBindings(`
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
SELECT ?option WHERE {
    ?nodeShape sh:property ?propertyShape .
    ?propertyShape sh:in/rdf:rest*/rdf:first ?option .
}
`, { sources: [ store ]})))).resolves.toHaveLength(10);
        });
      });

      it('should handle zero-or-one path with variable subject and object', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:name'), DF.literal('s1')),
          DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:knows'), DF.namedNode('ex:s2')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:name'), DF.literal('s2')),
        ]);
        const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT ?s ?o WHERE {
          ?s ex:knows? ?o .
        }`, { sources: [ store ]});
        await expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s1') ],
            [ DF.variable('o'), DF.namedNode('ex:s2') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s1') ],
            [ DF.variable('o'), DF.namedNode('ex:s1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.literal('s1') ],
            [ DF.variable('o'), DF.literal('s1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s2') ],
            [ DF.variable('o'), DF.namedNode('ex:s2') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.literal('s2') ],
            [ DF.variable('o'), DF.literal('s2') ],
          ]),
        ]);
      });

      it('should handle zero-or-one path with variable subject and object with nodes index', async() => {
        const store = RdfStore.createDefault(true);
        store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:name'), DF.literal('s1')));
        store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:knows'), DF.namedNode('ex:s2')));
        store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:name'), DF.literal('s2')));
        const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT ?s ?o WHERE {
          ?s ex:knows? ?o .
        }`, { sources: [ store ]});
        await expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s1') ],
            [ DF.variable('o'), DF.namedNode('ex:s1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s1') ],
            [ DF.variable('o'), DF.namedNode('ex:s2') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.literal('s1') ],
            [ DF.variable('o'), DF.literal('s1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s2') ],
            [ DF.variable('o'), DF.namedNode('ex:s2') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.literal('s2') ],
            [ DF.variable('o'), DF.literal('s2') ],
          ]),
        ]);
      });

      it('should handle zero-or-one and link path with variable subject and object', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:name'), DF.literal('s1')),
          DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:knows'), DF.namedNode('ex:s2')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:name'), DF.literal('s2')),
        ]);
        const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT ?s ?o WHERE {
          ?s ex:knows?/ex:name ?o .
        }`, { sources: [ store ]});
        await expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s1') ],
            [ DF.variable('o'), DF.literal('s1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s1') ],
            [ DF.variable('o'), DF.literal('s2') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:s2') ],
            [ DF.variable('o'), DF.literal('s2') ],
          ]),
        ], true);
      });

      it('should handle zero-or-more path with variable subject and object over multiple SPARQL endpoints', async() => {
        const endpoint1 = 'http://example.org/nodes1/sparql';
        const endpoint2 = 'http://example.org/nodes2/sparql';
        const store1 = RdfStore.createDefault();
        store1.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:b')));
        store1.addQuad(DF.quad(DF.namedNode('ex:d'), DF.namedNode('ex:p'), DF.namedNode('ex:e')));
        const store2 = RdfStore.createDefault();
        store2.addQuad(DF.quad(DF.namedNode('ex:b'), DF.namedNode('ex:p'), DF.namedNode('ex:c')));

        const bindingsStream = await engine.queryBindings(`
        SELECT ?s ?o WHERE {
          ?s <ex:p>* ?o .
        }`, {
          sources: [ endpoint1, endpoint2 ],
          fetch: createSparqlEndpointsFetch({ [endpoint1]: store1, [endpoint2]: store2 }),
        });

        await expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:a') ],
            [ DF.variable('o'), DF.namedNode('ex:a') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:a') ],
            [ DF.variable('o'), DF.namedNode('ex:b') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:a') ],
            [ DF.variable('o'), DF.namedNode('ex:c') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:b') ],
            [ DF.variable('o'), DF.namedNode('ex:b') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:b') ],
            [ DF.variable('o'), DF.namedNode('ex:c') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:c') ],
            [ DF.variable('o'), DF.namedNode('ex:c') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:d') ],
            [ DF.variable('o'), DF.namedNode('ex:d') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:d') ],
            [ DF.variable('o'), DF.namedNode('ex:e') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('ex:e') ],
            [ DF.variable('o'), DF.namedNode('ex:e') ],
          ]),
        ], true);
      });

      // https://github.com/comunica/comunica/issues/1896
      it('should settle for many zero-or-more paths with a bound subject over a Readable source', async() => {
        const store = new Store();
        store.addQuads(await arrayifyStream(stringToStream(`
@prefix bot: <https://w3id.org/bot#> .
@prefix ex: <http://ex/> .
ex:b bot:hasStorey ex:s1, ex:s2, ex:s3, ex:s4 .
ex:s1 bot:containsZone ex:z1, ex:z2 ; bot:hasSpace ex:r1, ex:r2 .
ex:s3 bot:containsZone ex:z3, ex:z4 ; bot:hasSpace ex:r3, ex:r4 .
ex:s4 bot:containsZone ex:z5 ; bot:hasSpace ex:r5 .
`).pipe(new StreamParser())));
        const source = {
          match: (s: RDF.Term, p: RDF.Term, o: RDF.Term, g: RDF.Term) =>
            Readable.from(store.getQuads(s, p, o, g)),
        };
        // The hang depended on the interleaving of many concurrent path evaluations
        const branches = Array.from({ length: 500 }, (_, i) =>
          `{ ?b (bot:hasStorey|bot:containsZone)*/bot:hasSpace ?x${i} }`);

        await expect(engine.queryBindings(`
PREFIX bot: <https://w3id.org/bot#>
SELECT ?b WHERE { ${branches.join(' UNION ')} }`, {
          sources: [ <any> source ],
          initialBindings: BF.bindings([[ DF.variable('b'), DF.namedNode('http://ex/b') ]]),
        }).then(result => result.toArray())).resolves.toHaveLength(2_500);
      });
    });

    describe('commutative count', () => {
      it('should count commutatively', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
              @prefix ex: <http://example.org/> .
            
              <http://foo.org/id/graph/foo> {
                <http://foo.org/id/object/foo>
                  ex:foo ex:Foo ;
                  ex:bar [] ;
                  ex:baz "baz1", "baz2", "baz3" .
              }
              `,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        const expectedResult = [
          [
            [ DF.variable('objects'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
            [ DF.variable('p'), DF.namedNode('http://example.org/foo') ],
            [ DF.variable('subjects'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
          ],
          [
            [ DF.variable('objects'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
            [ DF.variable('p'), DF.namedNode('http://example.org/bar') ],
            [ DF.variable('subjects'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
          ],
          [
            [ DF.variable('objects'), DF.literal('3', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
            [ DF.variable('p'), DF.namedNode('http://example.org/baz') ],
            [ DF.variable('subjects'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
          ],
        ];

        const bindings1 = (await arrayifyStream(await engine.queryBindings(`
        SELECT (COUNT(DISTINCT ?o) as ?objects) (COUNT(DISTINCT ?s) AS ?subjects) ?p
        FROM <http://foo.org/id/graph/foo>
        {
          ?s ?p ?o .
        }
        GROUP BY ?p
        `, context))).map(binding => [ ...binding ].sort(([ var1, _c1 ], [ var2, _c2 ]) => var1.value.localeCompare(var2.value)));

        const bindings2 = (await arrayifyStream(await engine.queryBindings(`
        SELECT (COUNT(DISTINCT ?s) AS ?subjects) (COUNT(DISTINCT ?o) as ?objects) ?p
        FROM <http://foo.org/id/graph/foo>
        {
          ?s ?p ?o .
        }
        GROUP BY ?p
        `, context))).map(binding => [ ...binding ].sort(([ var1, _c1 ], [ var2, _c2 ]) => var1.value.localeCompare(var2.value)));

        expect(bindings1).toMatchObject(expectedResult);
        expect(bindings2).toMatchObject(expectedResult);
      });
    });

    describe('non-lexical and full term comparison', () => {
      it('nonLexicalComparison set to true', async() => {
        const bool = DF.namedNode('http://www.w3.org/2001/XMLSchema#boolean');
        const expectedResult = [
          [
            [ DF.variable('l1'), DF.literal('true', bool) ],
            [ DF.variable('l2'), DF.literal('false', bool) ],
          ],
        ];

        const bindings = (await arrayifyStream(await engine.queryBindings(`
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT 
  (( "a"^^xsd:dateTime < "b"^^xsd:dateTime ) AS ?l1)
  (( "a"^^xsd:boolean < "a"^^xsd:boolean ) AS ?l2)
  (( "a"^^xsd:integer < <ex://b> ) AS ?l3)
WHERE { }
        `, {
          sources: [ 'http://example.org/' ],
          nonLexicalComparison: true,
        }))).map(binding => [ ...binding ]);

        expect(bindings).toMatchObject(expectedResult);
      });

      it('fullTermComparison set to true', async() => {
        const bool = DF.namedNode('http://www.w3.org/2001/XMLSchema#boolean');
        const expectedResult = [
          [
            [ DF.variable('l1'), DF.literal('true', bool) ],
            [ DF.variable('l2'), DF.literal('true', bool) ],
            [ DF.variable('l3'), DF.literal('false', bool) ],
            [ DF.variable('l4'), DF.literal('false', bool) ],
          ],
        ];

        const bindings = (await arrayifyStream(await engine.queryBindings(`
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX ex: <http://www.example.com/#>
SELECT 
  (( "1"^^xsd:integer < "hello"^^xsd:string ) AS ?l1)
  (( "a"@de < "a"@nl ) AS ?l2)
  (( "3"^^ex:integer < "2"^^ex:integer ) AS ?l3)
  (( <ex:b> < <ex:a> ) AS ?l4)
  (( "a"^^xsd:integer < <ex://b> ) AS ?l5)
WHERE { }
        `, {
          sources: [ 'http://example.org/' ],
          fullTermComparison: true,
        }))).map(binding => [ ...binding ]);

        expect(bindings).toMatchObject(expectedResult);
      });

      it('both set to true', async() => {
        const bool = DF.namedNode('http://www.w3.org/2001/XMLSchema#boolean');
        const expectedResult = [
          [
            [ DF.variable('l1'), DF.literal('false', bool) ],
            [ DF.variable('l2'), DF.literal('true', bool) ],
            [ DF.variable('l3'), DF.literal('false', bool) ],
          ],
        ];

        const bindings = (await arrayifyStream(await engine.queryBindings(`
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT 
  (( "a"^^xsd:dateTime < "b"^^xsd:boolean ) AS ?l1)
  (( "a"^^xsd:boolean < "a"^^xsd:dateType ) AS ?l2)
  (( "a"^^xsd:integer < <ex://b> ) AS ?l3)
WHERE { }
        `, {
          sources: [ 'http://example.org/' ],
          nonLexicalComparison: true,
          fullTermComparison: true,
        }))).map(binding => [ ...binding ]);

        expect(bindings).toMatchObject(expectedResult);
      });
    });

    describe('MINUS combined with a bind join', () => {
      const store = new Store([
        DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p0'), DF.namedNode('ex:o0')),
        DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o1')),
        DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p'), DF.namedNode('ex:o1')),
        DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')),
        DF.quad(DF.namedNode('ex:x1'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')),
      ]);

      it('does not leak bindings excluded by MINUS when the shared variable is bound externally', async() => {
        const bindingsStream = await engine.queryBindings(`
          SELECT * WHERE {
            ?a <ex:p0> <ex:o0> .
            { ?a <ex:p> ?o } MINUS { ?a <ex:p2> ?o2 }
          }
        `, { sources: [ store ]});
        const bindings = await bindingsStream.toArray();

        expect(bindings).toHaveLength(0);
      });

      it('still returns bindings when MINUS shares no variable with the bound side', async() => {
        const bindingsStream = await engine.queryBindings(`
          SELECT * WHERE {
            ?a <ex:p0> <ex:o0> .
            { ?a <ex:p> ?o } MINUS { ?x <ex:p2> ?o2 }
          }
        `, { sources: [ store ]});
        const bindings = await bindingsStream.toArray();

        expect(bindings).toHaveLength(1);
        expect(bindings[0].get('a')).toEqualRdfTerm(DF.namedNode('ex:s1'));
        expect(bindings[0].get('o')).toEqualRdfTerm(DF.namedNode('ex:o1'));
      });
    });

    it.each([
      [ 'EXISTS', [ 'ex:s0', 'ex:s150' ]],
      [ 'NOT EXISTS', [ 'ex:s1', 'ex:s2', 'ex:s299' ]],
    ])('should evaluate %s over many bindings', async(operator, expected) => {
      const store = RdfStore.createDefault();
      for (let i = 0; i < 300; i++) {
        store.addQuad(DF.quad(DF.namedNode(`ex:s${i}`), DF.namedNode('ex:p'), DF.literal(`${i}`)));
        if (i % 150 === 0) {
          store.addQuad(DF.quad(DF.namedNode(`ex:s${i}`), DF.namedNode('ex:q'), DF.namedNode('ex:o')));
          store.addQuad(DF.quad(DF.namedNode('ex:o'), DF.namedNode('ex:r'), DF.literal(`${i}`)));
        }
      }
      const bindings = await (await engine.queryBindings(`SELECT ?s {
        ?s <ex:p> ?o FILTER ${operator} { ?s <ex:q> ?x . ?x <ex:r> ?y }
      }`, { sources: [ store ]})).toArray();
      const subjects = bindings.map(entry => entry.get('s')!.value);
      expect(subjects).toHaveLength(operator === 'EXISTS' ? 2 : 298);
      expect(subjects).toEqual(expect.arrayContaining(expected));
    });

    it.each([
      [ 'EXISTS', '<ex:q>', 2 ],
      [ 'EXISTS', '<ex:r>', 0 ],
      [ 'NOT EXISTS', '<ex:q>', 0 ],
      [ 'NOT EXISTS', '<ex:r>', 2 ],
    ])('should evaluate %s without correlated variables over %s', async(operator, predicate, count) => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
      store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
      store.addQuad(DF.quad(DF.namedNode('ex:s3'), DF.namedNode('ex:q'), DF.namedNode('ex:o')));
      await expect((await engine.queryBindings(
        `SELECT ?s { ?s <ex:p> ?o FILTER ${operator} { ?x ${predicate} ?y } }`,
        { sources: [ store ]},
      )).toArray()).resolves.toHaveLength(count);
    });

    it('should end a UNION over a hash join without results', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:n3'), DF.namedNode('ex:q'), DF.namedNode('ex:n0')));
      store.addQuad(DF.quad(DF.namedNode('ex:n1'), DF.namedNode('ex:p'), DF.namedNode('ex:n0')));
      store.addQuad(DF.quad(DF.namedNode('ex:n2'), DF.namedNode('ex:p'), DF.namedNode('ex:n0')));

      const bindingsStream = await engine.queryBindings(`SELECT * {
        { ?d <ex:q> ?b } UNION { ?c <ex:p> ?c . ?d <ex:p> ?c }
      }`, { sources: [ store ]});
      await expect(bindingsStream.toArray()).resolves.toHaveLength(1);
    });

    describe('count distinct with UNION and partially unbound variables', () => {
      it('should correctly count distinct values when a variable is only bound in one UNION branch', async() => {
        // Regression test: COUNT(DISTINCT ?x) should ignore bindings where ?x is unbound
        // (from a UNION branch that doesn't bind ?x), rather than treating the unbound
        // case as an error that causes the aggregate to return undefined.
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
                @prefix ex: <https://example.org/> .
                @prefix sh: <http://www.w3.org/ns/shacl#> .
                @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

                ex:X a sh:NodeShape ;
                    sh:targetClass ex:A ;
                    sh:property [
                        sh:path ex:version ;
                        sh:datatype xsd:string ;
                        sh:minCount 1 ;
                        sh:maxCount 1
                    ] .

                ex:Y a sh:NodeShape ;
                    sh:targetClass ex:B ;
                    sh:property [
                        sh:path ex:hasRelation ;
                        sh:class ex:A ;
                        sh:minCount 1 ;
                        sh:maxCount 1
                    ] .

                ex:Z a sh:NodeShape ;
                    sh:targetClass ex:C ;
                    sh:property [
                        sh:path ex:hasStatus ;
                        sh:class ex:D ;
                        sh:minCount 1 ;
                        sh:maxCount 1
                    ] .
              `,
              mediaType: 'text/turtle',
              baseIRI: 'https://example.org/',
            },
          ],
        };

        const bindings = await arrayifyStream(await engine.queryBindings(`
          PREFIX sh: <http://www.w3.org/ns/shacl#>
          SELECT
            (COUNT(DISTINCT ?nodeShape) AS ?n)
            (COUNT(DISTINCT ?propertyShape) AS ?m)
          WHERE {
            { ?nodeShape a sh:NodeShape . }
            UNION
            { ?nodeShape sh:property ?propertyShape . }
          }
        `, context));

        expect(bindings).toHaveLength(1);
        const result = bindings[0];
        expect(result.get(DF.variable('n'))).toEqual(
          DF.literal('3', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')),
        );
        expect(result.get(DF.variable('m'))).toEqual(
          DF.literal('3', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')),
        );
      });
    });

    describe('count over an erroring expression', () => {
      it.each([
        [ '?x / 0', '0' ],
        [ 'STRLEN(<ex:a>)', '0' ],
        [ '?x / ?y', '1' ],
      ])('ignores the solutions where COUNT(%s) errors', async(expression, expected) => {
        const bindings = await (await engine.queryBindings(
          `SELECT (COUNT(${expression}) AS ?c) WHERE { VALUES (?x ?y) { (1 0) (1 1) } }`,
          { sources: [ new Store() ]},
        )).toArray();
        expect(bindings.map(binding => binding.get('c')!.value)).toEqual([ expected ]);
      });
    });

    it('should respect the variables of a solution in the BIND of an EXISTS', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:a')));
      store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:b')));
      const bindingsStream = await engine.queryBindings(
        'SELECT ?y WHERE { ?x <ex:p> ?y FILTER EXISTS { ?z <ex:p> ?z BIND(?z AS ?y) } }',
        { sources: [ store ]},
      );
      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('y'), DF.namedNode('ex:a') ]]),
      ]);
    });

    it('should keep the source of blank nodes that are copied with BIND', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.blankNode('b1')));
      // Enough quads for a bind join
      for (let i = 0; i < 1_000; i++) {
        store.addQuad(DF.quad(DF.blankNode(`b${i}`), DF.namedNode('ex:q'), DF.literal(`${i}`)));
      }
      const bindingsStream = await engine.queryBindings(
        'SELECT ?o WHERE { ?s <ex:p> ?b . BIND(?b AS ?copy) ?copy <ex:q> ?o }',
        { sources: [ store ]},
      );
      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('o'), DF.literal('1') ]]),
      ]);
    });

    describe('blank nodes created per solution', () => {
      it('should not merge CONSTRUCT template blank nodes whose labels end in digits', async() => {
        const quads = await arrayifyStream(await engine.queryQuads(`
          PREFIX : <http://example.org/>
          CONSTRUCT { _:a :p ?o . _:a1 :q ?o }
          WHERE { VALUES ?o { 0 1 2 3 4 5 6 7 8 9 10 11 } }
        `, { sources: [ new Store() ]}));

        expect(quads).toHaveLength(24);
        expect(new Set(quads.map(quad => quad.subject.value)).size).toBe(24);
      });

      it('should not merge BNODE() results of different subqueries', async() => {
        const bindings = await arrayifyStream(await engine.queryBindings(`
          SELECT ?b WHERE {
            { SELECT (BNODE("a") AS ?b) {} }
            UNION
            { SELECT (BNODE("a") AS ?b) {} }
          }
        `, { sources: [ new Store() ]}));

        expect(bindings).toHaveLength(2);
        expect(bindings[0].get(DF.variable('b'))).not.toEqual(bindings[1].get(DF.variable('b')));
      });
    });

    // Several of these cases mirror https://github.com/bergos/comunica-tests,
    // which checks the behaviour that shacl-engine (https://github.com/rdf-ext/shacl-engine)
    // relies on for SHACL pre-binding. Their names are referenced per test below.
    describe('initialBindings', () => {
      let initialBindings: Bindings;
      let sourcesValue1: string;

      beforeEach(() => {
        initialBindings = BF.bindings([
          [ DF.variable('a'), DF.namedNode('http://example.org/test#testBinding') ],
        ]);
        sourcesValue1 = `
          @prefix ex: <http://example.org/test#> .
          
          ex:testBinding
            ex:property "testProperty" .
          `;
      });

      // Mirrors the pre-binding-005 case.
      it('should consider the initialBindings in the bound function', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: sourcesValue1,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        const expectedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('http://example.org/test#testBinding') ],
          ]),
        ];

        const bindings = (await engine.queryBindings(`
        PREFIX ex: <http://example.org/test#>
        
        SELECT $a WHERE {
          {
            FILTER (bound($a))
          }
          $a ex:property "testProperty" .
          FILTER (bound($a)) .
        }
          `, context));

        await expect(bindings).toEqualBindingsStream(expectedResult);
      });

      // Mirrors the pre-binding-006 case, with SELECT * in the sub-query.
      it('should consider the initialBindings in the filter function', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: sourcesValue1,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        const expectedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('http://example.org/test#testBinding') ],
          ]),
        ];

        const bindings = (await engine.queryBindings(`
        PREFIX ex: <http://example.org/test#>
      
        SELECT $a WHERE {
          {
            SELECT * WHERE {
              FILTER ($a = ex:testBinding) .
            }
          }
        }
        `, context));

        await expect(bindings).toEqualBindingsStream(expectedResult);
      });

      // Mirrors the pre-binding-006 case, with an explicit projection in the sub-query.
      it('should consider the initialBindings in the filter function 2', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: sourcesValue1,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        const expectedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('http://example.org/test#testBinding') ],
          ]),
        ];

        const bindings = (await engine.queryBindings(`
        PREFIX ex: <http://example.org/test#>
      
        SELECT $a WHERE {
          {
            SELECT $a WHERE {
              FILTER ($a = ex:testBinding) .
            }
          }
        }
        `, context));

        await expect(bindings).toEqualBindingsStream(expectedResult);
      });

      // Mirrors the property-sparql-001 case.
      it('should consider initialBindings which are not projected', async() => {
        const initialBindings = BF.bindings([
          [ DF.variable('predicate'), DF.namedNode('http://example.org/test#predicateEx') ],
          [ DF.variable('subject'), DF.namedNode('http://example.org/test#subjectEx') ],
        ]);

        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
                @prefix ex: <http://example.org/test#> .
                @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
                        
                ex:subjectEx
                    rdf:type ex:Type ;
                    ex:predicateEx "Predicate"@de ;
                .`,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        const bindings = (await engine.queryBindings(`
        SELECT $subject ?value WHERE {
          $subject $predicate ?value .
          FILTER (!isLiteral(?value) || !langMatches(lang(?value), "de"))
        }`, context));

        await expect(bindings).toEqualBindingsStream([]);
      });

      // Mirrors the pre-binding-004 case.
      it('should consider initialBindings in the extend operation', async() => {
        const initialBindings = BF.bindings([
          [ DF.variable('initialBindingsVariable'), DF.namedNode('http://example.org/test#InitialBindingsValue') ],
        ]);

        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        const bindings = (await engine.queryBindings(`
        PREFIX ex: <http://example.org/test#>
        
        SELECT $initialBindingsVariable
        WHERE {
          BIND ($initialBindingsVariable AS ?b) .
          FILTER (?b = ex:InitialBindingsValue) .
        }`, context));

        const expectedResult: Bindings[] = [
          BF.bindings([
            [ DF.variable('initialBindingsVariable'), DF.namedNode('http://example.org/test#InitialBindingsValue') ],
          ]),
        ];

        await expect(bindings).toEqualBindingsStream(expectedResult);
      });

      it('should consider initialBindings in filters inside non-matching sub-operations', async() => {
        // https://github.com/comunica/comunica/issues/1759
        const initialBindings = BF.bindings([
          [ DF.variable('subject'), DF.namedNode('http://example.org/test#subjectEx') ],
        ]);

        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
                @prefix ex: <http://example.org/test#> .

                ex:subjectEx
                    ex:name "Subject" ;
                    ex:broader ex:broaderEx ;
                .
                ex:broaderEx
                    ex:officialName "Official"@en ;
                .`,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        // The filter inside the union branch does not refer to $subject,
        // so no values clause for it should be injected there.
        const bindings = (await engine.queryBindings(`
        PREFIX ex: <http://example.org/test#>

        SELECT $subject ?label WHERE {
          $subject ex:name ?name .
          OPTIONAL {
            $subject ex:broader ?broader .
            {
              ?broader ex:officialName ?label .
              FILTER(LANGMATCHES(LANG(?label), "en"))
            }
            UNION
            {
              ?broader ex:name ?label .
            }
          }
        }`, context));

        await expect(bindings).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('subject'), DF.namedNode('http://example.org/test#subjectEx') ],
            [ DF.variable('label'), DF.literal('Official', 'en') ],
          ]),
        ]);
      });

      // Mirrors the pre-binding-002 case.
      it('should consider initialBindings in a union of filter-only branches', async() => {
        const initialBindings = BF.bindings([
          [ DF.variable('this'), DF.namedNode('http://example.org/test#InvalidResource') ],
        ]);

        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
                @prefix ex: <http://example.org/test#> .
                @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

                ex:ValidResource1 a rdfs:Resource .`,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        // Neither branch matches a triple, so $this is only bound via the initial bindings.
        const bindings = (await engine.queryBindings(`
        PREFIX ex: <http://example.org/test#>

        SELECT $this WHERE {
          {
            FILTER (false) .
          } UNION {
            FILTER ($this = ex:InvalidResource) .
          }
        }`, context));

        await expect(bindings).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('this'), DF.namedNode('http://example.org/test#InvalidResource') ],
          ]),
        ]);
      });

      // Mirrors the unsupported-sparql-005 case.
      it('should not overwrite initialBindings', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: ``,
              mediaType: 'text/turtle',
            },
          ],
          initialBindings,
        };

        // Reject for existing graph
        await expect(engine.queryBindings(`
          SELECT $a
          WHERE {
            BIND (true AS $a) .
          }`, context)).rejects.toThrow('Tried to bind variable ?a in a BIND operator.');
      });
    });

    describe('unionDefaultGraph', () => {
      it('over an N3 Source', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1'), DF.namedNode('g1')),
          DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2'), DF.namedNode('g2')),
        ]);
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?o.
    }`, { sources: [ store ], unionDefaultGraph: true });
        await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(2);
      });

      it('over an rdf-stores Source', async() => {
        const store = RdfStore.createDefault();
        store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1'), DF.namedNode('g1')));
        store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2'), DF.namedNode('g2')));
        const result = <QueryBindings> await engine.query(`SELECT * WHERE {
      ?s ?p ?o.
    }`, { sources: [ store ], unionDefaultGraph: true });
        await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(2);
      });
    });

    describe('FROM (NAMED) as sources', () => {
      const datasetIri = 'http://example.org/my-dataset.ttl';
      const datasetTurtle = `
        @prefix ex: <http://example.org/> .
        ex:s1 ex:p1 ex:o1 .
        ex:s2 ex:p2 ex:o2 .
      `;
      const mockFetch = (body: string, contentType = 'text/turtle'): typeof globalThis.fetch =>
        <typeof globalThis.fetch> jest.fn(async(input: string, init?: RequestInit) => {
          if (input === datasetIri) {
            return <Response> {
              status: 200,
              ok: true,
              headers: new Headers({ 'content-type': contentType }),
              body: stringToStream(body),
              url: input,
            };
          }
          return fetch(input, init);
        });

      it('does not append FROM IRI as a real source when dereferenceFromNamed is false (default)', async() => {
        await expect(engine.queryBindings(
          `SELECT * FROM <${datasetIri}> WHERE { ?s ?p ?o }`,
          {
            sources: [],
          },
        )).rejects.toThrow('none of the configured actors were able to handle the operation type pattern');
      });

      it('appends the FROM IRI as a real source when dereferenceFromNamed is true', async() => {
        const mockedFetch = mockFetch(datasetTurtle);

        // No sources in context
        const bindingsStream = await engine.queryBindings(
          `SELECT * FROM <${datasetIri}> WHERE { ?s ?p ?o }`,
          {
            sources: [],
            dereferenceFromNamed: true,
            fetch: mockedFetch,
          },
        );
        const bindings = await bindingsStream.toArray();

        expect(bindings).toHaveLength(2);
        expect(bindings).toEqualBindingsArray([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://example.org/s1') ],
            [ DF.variable('p'), DF.namedNode('http://example.org/p1') ],
            [ DF.variable('o'), DF.namedNode('http://example.org/o1') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('http://example.org/s2') ],
            [ DF.variable('p'), DF.namedNode('http://example.org/p2') ],
            [ DF.variable('o'), DF.namedNode('http://example.org/o2') ],
          ]),
        ]);

        expect(mockedFetch).toHaveBeenCalledWith(
          datasetIri,
          expect.anything(),
        );
      });

      it('exposes the FROM NAMED IRI as a named graph when dereferenceFromNamed is true', async() => {
        const mockedFetch = mockFetch(datasetTurtle);

        const bindingsStream = await engine.queryBindings(
          `SELECT * FROM NAMED <${datasetIri}> WHERE { GRAPH ?g { ?s ?p ?o } }`,
          {
            sources: [],
            dereferenceFromNamed: true,
            fetch: mockedFetch,
          },
        );

        await expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('g'), DF.namedNode(datasetIri) ],
            [ DF.variable('s'), DF.namedNode('http://example.org/s1') ],
            [ DF.variable('p'), DF.namedNode('http://example.org/p1') ],
            [ DF.variable('o'), DF.namedNode('http://example.org/o1') ],
          ]),
          BF.bindings([
            [ DF.variable('g'), DF.namedNode(datasetIri) ],
            [ DF.variable('s'), DF.namedNode('http://example.org/s2') ],
            [ DF.variable('p'), DF.namedNode('http://example.org/p2') ],
            [ DF.variable('o'), DF.namedNode('http://example.org/o2') ],
          ]),
        ]);
      });

      it('does not expose FROM NAMED data in the default graph', async() => {
        const mockedFetch = mockFetch(datasetTurtle);

        const bindingsStream = await engine.queryBindings(
          `SELECT * FROM NAMED <${datasetIri}> WHERE { ?s ?p ?o }`,
          {
            sources: [],
            dereferenceFromNamed: true,
            fetch: mockedFetch,
          },
        );

        await expect(bindingsStream).toEqualBindingsStream([]);
      });

      it('errors on a FROM NAMED source that already contains named graphs', async() => {
        const mockedFetch = mockFetch(`
          @prefix ex: <http://example.org/> .
          ex:s1 ex:p1 ex:o1 .
          ex:g1 { ex:s2 ex:p2 ex:o2 . }
        `, 'application/trig');

        await expect(engine.queryBindings(
          `SELECT * FROM NAMED <${datasetIri}> WHERE { GRAPH ?g { ?s ?p ?o } }`,
          {
            sources: [],
            dereferenceFromNamed: true,
            fetch: mockedFetch,
          },
        )).rejects.toThrow(`Detected an existing named graph 'http://example.org/g1'`);
      });

      it('keeps the source\'s own named graphs when the conflict mode says so', async() => {
        const mockedFetch = mockFetch(`
          @prefix ex: <http://example.org/> .
          ex:s1 ex:p1 ex:o1 .
          ex:g1 { ex:s2 ex:p2 ex:o2 . }
        `, 'application/trig');

        const bindingsStream = await engine.queryBindings(
          `SELECT * FROM NAMED <${datasetIri}> WHERE { GRAPH ?g { ?s ?p ?o } }`,
          {
            sources: [],
            dereferenceFromNamed: true,
            dereferenceFromNamedConflictMode: () => 'keepSource',
            fetch: mockedFetch,
          },
        );

        await expect(bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('g'), DF.namedNode(datasetIri) ],
            [ DF.variable('s'), DF.namedNode('http://example.org/s1') ],
            [ DF.variable('p'), DF.namedNode('http://example.org/p1') ],
            [ DF.variable('o'), DF.namedNode('http://example.org/o1') ],
          ]),
          BF.bindings([
            [ DF.variable('g'), DF.namedNode('http://example.org/g1') ],
            [ DF.variable('s'), DF.namedNode('http://example.org/s2') ],
            [ DF.variable('p'), DF.namedNode('http://example.org/p2') ],
            [ DF.variable('o'), DF.namedNode('http://example.org/o2') ],
          ]),
        ], true);
      });
    });

    describe('RDF dataset construction with FROM and FROM NAMED', () => {
      // These cases are defined by https://www.w3.org/TR/sparql11-query/#specifyingDataset
      const G1 = 'http://example.org/g1';
      const G2 = 'http://example.org/g2';
      let store: RdfStore;

      beforeEach(() => {
        store = RdfStore.createDefault();
        store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o1'), DF.namedNode(G1)));
        store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p'), DF.namedNode('ex:o2'), DF.namedNode(G2)));
      });

      async function queryCount(query: string): Promise<number> {
        return (await (await engine.queryBindings(query, { sources: [ store ]})).toArray()).length;
      }

      it('should query the default graph over the graphs in FROM', async() => {
        await expect(queryCount(`SELECT * FROM <${G1}> { ?s ?p ?o }`)).resolves.toBe(1);
        await expect(queryCount(`SELECT * FROM <${G1}> FROM <${G2}> { ?s ?p ?o }`)).resolves.toBe(2);
      });

      it('should have an empty default graph if only FROM NAMED is used', async() => {
        await expect(queryCount(`SELECT * FROM NAMED <${G1}> { ?s ?p ?o }`)).resolves.toBe(0);
      });

      it('should query the graphs in FROM NAMED via GRAPH', async() => {
        await expect(queryCount(`SELECT * FROM NAMED <${G1}> { GRAPH ?g { ?s ?p ?o } }`)).resolves.toBe(1);
        await expect(queryCount(`SELECT * FROM NAMED <${G1}> FROM NAMED <${G2}> { GRAPH ?g { ?s ?p ?o } }`))
          .resolves.toBe(2);
        await expect(queryCount(`SELECT * FROM NAMED <${G1}> { GRAPH <${G1}> { ?s ?p ?o } }`)).resolves.toBe(1);
      });

      it('should have no named graphs if only FROM is used', async() => {
        await expect(queryCount(`SELECT * FROM <${G1}> { GRAPH ?g { ?s ?p ?o } }`)).resolves.toBe(0);
        // Graphs from FROM are merged into the default graph, they are not available as named graph
        await expect(queryCount(`SELECT * FROM <${G1}> { GRAPH <${G1}> { ?s ?p ?o } }`)).resolves.toBe(0);
      });

      it('should not make graphs from FROM available as named graphs', async() => {
        await expect(queryCount(`SELECT * FROM <${G1}> FROM NAMED <${G2}> { GRAPH ?g { ?s ?p ?o } }`)).resolves.toBe(1);
        await expect(queryCount(`SELECT * FROM <${G1}> FROM NAMED <${G2}> { GRAPH <${G1}> { ?s ?p ?o } }`))
          .resolves.toBe(0);
      });

      it('should combine the default graph and named graphs in a union', async() => {
        await expect(queryCount(`SELECT * FROM <${G1}> FROM NAMED <${G2}> {
          { ?s ?p ?o } UNION { GRAPH ?g { ?s ?p ?o } }
        }`)).resolves.toBe(2);
      });

      it('should query the graphs in FROM NAMED via GRAPH with property paths', async() => {
        await expect(queryCount(`SELECT * FROM NAMED <${G1}> { GRAPH ?g { ?s <ex:p>* ?o } }`)).resolves.toBe(3);
        await expect(queryCount(`SELECT * FROM <${G1}> { GRAPH ?g { ?s <ex:p>* ?o } }`)).resolves.toBe(0);
      });
    });

    describe('for a complex query', () => {
      it('with VALUES and OPTIONAL', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix wd: <http://www.wikidata.org/entity/> .

wd:Q726 rdfs:label "horse"@en .
wd:Q726 rdfs:label "Horse"@en-ca .
wd:Q726 rdfs:label "cheval"@fr .
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect(engine.queryBindings(`
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?term WHERE {
  VALUES ?term { wd:Q726 }
  OPTIONAL {
    ?term rdfs:label ?text
    # Purposely choosing a language that is not in the data
    FILTER(lang(?text) = "ab")
  }
}
`, context)).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('term'), DF.namedNode('http://www.wikidata.org/entity/Q726') ],
          ]),
        ]);
      });

      it('with VALUES and OPTIONAL with expression applying to both', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix wd: <http://www.wikidata.org/entity/> .

wd:Q726 rdfs:label "horse"@en .
wd:Q726 rdfs:label "Horse"@en-ca .
wd:Q726 rdfs:label "cheval"@fr .
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect(engine.queryBindings(`
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?term WHERE {
  VALUES ?term { wd:Q726 }
  OPTIONAL {
    ?term rdfs:label ?text
    # Purposely choosing a language that is not in the data
    FILTER(lang(?text) = "ab" && STR(?term) = "http://www.wikidata.org/entity/Q726" )
  }
}
`, context)).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('term'), DF.namedNode('http://www.wikidata.org/entity/Q726') ],
          ]),
        ]);
      });

      it('with OPTIONALs and BIND COALESCE', async() => {
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix wd: <http://www.wikidata.org/entity/> .

wd:Q726 rdfs:label "horse"@en .
wd:Q726 rdfs:label "Horse"@en-ca .
wd:Q726 rdfs:label "cheval"@fr .
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect(engine.queryBindings(`
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT DISTINCT ?term ?textEN ?textENX ?label
WHERE {
  {
    SELECT ?term (MIN(?text) AS ?textEN)
    WHERE {
      VALUES ?term { wd:Q726 }
      OPTIONAL {
        ?term rdfs:label ?text
        # Purposely choosing a language that is not in the data
        FILTER(lang(?text) = "ab")
      }
    }
    GROUP BY ?term
  }
  {
    SELECT ?term (MIN(?text) AS ?textENX)
    WHERE {
      VALUES ?term { wd:Q726 }
      OPTIONAL {
        ?term rdfs:label ?text
        FILTER(langMatches(lang(?text), "en"))
      }
    }
    GROUP BY ?term
  }
  BIND(
   COALESCE(
      ?textEN, ?textENX, STR(?term)
    )
  AS ?label)
}
`, context)).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('term'), DF.namedNode('http://www.wikidata.org/entity/Q726') ],
            [ DF.variable('textENX'), DF.literal('Horse', 'en-ca') ],
            [ DF.variable('label'), DF.literal('Horse', 'en-ca') ],
          ]),
        ]);
      });

      it('with nested FILTER NOT EXISTS', async() => {
        // Outer bindings must be substituted into FILTER NOT EXISTS subqueries to avoid matching unintended solutions.
        const context: QueryStringContext = {
          sources: [
            {
              type: 'serialized',
              value: `
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix : <urn:example:>.

:i1 :p1 :o1.
:i1 rdf:type :c1.
:i1 rdf:type :c2.

:c1 rdfs:subClassOf :c2.
:c1 rdfs:subClassOf :c1.
:c2 rdfs:subClassOf :c2.
`,
              mediaType: 'text/turtle',
              baseIRI: 'http://example.org/',
            },
          ],
        };

        await expect(engine.queryBindings(`
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX : <urn:example:>

SELECT ?i ?o ?c
WHERE {
    ?i :p1 ?o.
    ?i rdf:type ?c.
    FILTER NOT EXISTS {
        ?i rdf:type ?c_other.
        ?c_other rdfs:subClassOf ?c.
        FILTER NOT EXISTS {
            ?c rdfs:subClassOf ?c_other
        }
    }
}
`, context)).resolves.toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('i'), DF.namedNode('urn:example:i1') ],
            [ DF.variable('o'), DF.namedNode('urn:example:o1') ],
            [ DF.variable('c'), DF.namedNode('urn:example:c1') ],
          ]),
        ]);
      });
    });

    describe('logger warning grouping', () => {
      class TestLogger extends Logger {
        public readonly warnings: string[] = [];

        public warn(message: string, _data?: any): void {
          this.logGrouped(message, (count) => {
            const suffix = count > 1 ? ` (${count} times)` : '';
            this.warnings.push(`${message}${suffix}`);
          });
        }

        public trace(_message: string, _data?: any) {}
        public debug(_message: string, _data?: any) {}
        public info(_message: string, _data?: any) {}
        public error(_message: string, _data?: any) {}
        public fatal(_message: string, _data?: any) {}
      }

      it('should group repeated warnings', async() => {
        const logger = new TestLogger();
        const query = 'CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o FILTER(contains(?o, "Purpose")) }';
        const context: QueryStringContext = {
          sources: [ 'http://www.w3.org/ns/odrl/2/' ],
          log: logger,
        };

        await arrayifyStream(await engine.queryQuads(query, context));

        expect(logger.warnings[0]).toBe('Error occurred while filtering.');
        expect(logger.warnings[1]).toMatch(/Error occurred while filtering\. \(\d+ times\)/u);
      });
    });

    describe('HTTP retry body', () => {
      it('should retry when the response body stream breaks', async() => {
        const turtle = '<http://example.org/s> <http://example.org/p> <http://example.org/o> .\n';
        let getRequests = 0;
        const contentLength = String(Buffer.byteLength(turtle));
        const url = 'http://example.org/data.ttl';
        const fetch = async(_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
          getRequests++;
          if (getRequests === 1) {
            return new Response(new ReadableStream({
              start(controller) {
                controller.enqueue(Buffer.from(turtle.slice(0, 20)));
                setTimeout(() => controller.error(new Error('Body stream error')), 0);
              },
            }), {
              status: 200,
              headers: {
                'Content-Type': 'text/turtle',
                'Content-Length': contentLength,
              },
            });
          }

          return new Response(turtle, {
            status: 200,
            headers: {
              'Content-Type': 'text/turtle',
              'Content-Length': contentLength,
            },
          });
        };

        await expect(arrayifyStream(await engine.queryQuads('CONSTRUCT WHERE { ?s ?p ?o }', {
          sources: [ url ],
          fetch,
          httpRetryBodyCount: 1,
        }))).resolves.toBeRdfIsomorphic([
          DF.quad(
            DF.namedNode('http://example.org/s'),
            DF.namedNode('http://example.org/p'),
            DF.namedNode('http://example.org/o'),
          ),
        ]);
        expect(getRequests).toBe(2);
      });
    });

    describe('over a TPF interface with an invalid base URL', () => {
      // Some TPF servers are hosted over https, while their base URL is configured as http,
      // which causes all of their controls to be exposed under the http protocol.
      const sourceUrl = 'https://tpf.example.org/ds';
      const invalidBaseUrl = 'http://tpf.example.org/ds';

      class WarningLogger extends Logger {
        public readonly warnings: string[] = [];

        public warn(message: string, _data?: any): void {
          this.warnings.push(message);
        }

        public trace(_message: string, _data?: any) {}
        public debug(_message: string, _data?: any) {}
        public info(_message: string, _data?: any) {}
        public error(_message: string, _data?: any) {}
        public fatal(_message: string, _data?: any) {}
      }

      // Create a TPF fragment that exposes all of its controls under the invalid base URL
      const createFragment = (fragmentUrl: string, triples: string, next?: string): string => `
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix hydra: <http://www.w3.org/ns/hydra/core#>.
@prefix void: <http://rdfs.org/ns/void#>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.

<${fragmentUrl}#metadata> {
  <${fragmentUrl}#metadata> foaf:primaryTopic <${fragmentUrl}>.
  <${invalidBaseUrl}#dataset> a void:Dataset, hydra:Collection;
    void:subset <${fragmentUrl}>;
    hydra:search _:triplePattern.
  _:triplePattern hydra:template "${invalidBaseUrl}{?subject,predicate,object}";
    hydra:variableRepresentation hydra:ExplicitRepresentation;
    hydra:mapping _:subject, _:predicate, _:object.
  _:subject hydra:variable "subject"; hydra:property rdf:subject.
  _:predicate hydra:variable "predicate"; hydra:property rdf:predicate.
  _:object hydra:variable "object"; hydra:property rdf:object.
  <${fragmentUrl}> a hydra:PartialCollectionView;
    void:subset <${fragmentUrl}>;
    hydra:totalItems "2"^^xsd:integer;
    hydra:itemsPerPage "1"^^xsd:integer${next ? `;\n    hydra:next <${next}>` : ''}.
}
${triples}
`;

      let requestedUrls: string[];
      let logger: WarningLogger;
      let context: QueryStringContext;

      beforeEach(async() => {
        await engine.invalidateHttpCache();
        requestedUrls = [];
        logger = new WarningLogger();
        const tpfFetch = (input: RequestInfo | URL): Promise<Response> => {
          const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
          requestedUrls.push(url);
          let body: string | undefined;
          if (url === sourceUrl) {
            body = createFragment(
              invalidBaseUrl,
              '<http://example.org/s1> <http://example.org/p> "1".',
              `${invalidBaseUrl}?page=2`,
            );
          } else if (url === `${sourceUrl}?page=2`) {
            body = createFragment(
              `${invalidBaseUrl}?page=2`,
              '<http://example.org/s2> <http://example.org/p> "2".',
            );
          }
          if (body === undefined) {
            return Promise.reject(new Error(`Unexpected fetch call to ${url}`));
          }
          return Promise.resolve(new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/trig' },
          }));
        };
        context = { sources: [ sourceUrl ], fetch: <any> tpfFetch, log: logger };
      });

      it('should follow the corrected controls, and emit a warning', async() => {
        const bindings = await (await engine.queryBindings('SELECT * WHERE { ?s ?p ?o }', context)).toArray();

        // All pages must be traversed, without any metadata leaking into the results
        expect(bindings.map(binding => binding.get(DF.variable('s'))!.value).sort()).toEqual([
          'http://example.org/s1',
          'http://example.org/s2',
        ]);

        // All requests must have been done over the protocol of the source, instead of the invalid one
        expect(requestedUrls).toEqual([ sourceUrl, `${sourceUrl}?page=2` ]);

        // The user must be warned about the invalid metadata
        expect(logger.warnings).toContain(`Invalid metadata detected in ${sourceUrl}: controls are exposed under the http protocol instead of https. These have been corrected, but the server should be reconfigured with a valid base URL.`);
      });
    });
  });

  it('recursive triple term creation', async() => {
    const turtleValue = `
PREFIX : <http://example/>
:s :p :o1 .
GRAPH :g {
     <<:s :p :o1 >> :q1 :z1 .
}
GRAPH :g1 { << _:b :r :o3 >> :pb :z3 . }
`;
    const expectedResult: RDF.Quad[] = [
      DF.quad(
        DF.namedNode('http://example/g'),
        DF.namedNode('http://example/graphContains'),
        DF.quad(
          DF.blankNode(),
          DF.namedNode('http://example/q1'),
          DF.quad(
            DF.namedNode('http://example/z1'),
            DF.namedNode('http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies'),
            DF.quad(DF.namedNode('http://example/s'), DF.namedNode('http://example/p'), DF.namedNode('http://example/o1')),
          ),
        ),
      ),
      DF.quad(
        DF.namedNode('http://example/g1'),
        DF.namedNode('http://example/graphContains'),
        DF.quad(
          DF.blankNode(),
          DF.namedNode('http://example/pb'),
          DF.quad(
            DF.namedNode('http://example/z3'),
            DF.namedNode('http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies'),
            DF.quad(DF.blankNode(), DF.namedNode('http://example/r'), DF.namedNode('http://example/o3')),
          ),
        ),
      ),
    ];

    const context: QueryStringContext = { sources: [
      { type: 'serialized', value: turtleValue, mediaType: 'application/trig', baseIRI: 'http://example.org/' },
    ]};
    const query = `
PREFIX : <http://example/>
CONSTRUCT {
  ?g :graphContains ?t .
} WHERE {
  GRAPH ?g {
    ?s ?p1 ?o1 ;
       ?p2 ?o2 .
    FILTER (!isTriple(?o1) && !(?p1 = ?p2 && ?o1 = ?o2)) .
    BIND(<<( ?s ?p1  <<( ?o1 ?p2 ?o2 )>> )>> AS ?t) .
  }
}`;

    await expect(arrayifyStream(await engine.queryQuads(query, context))).resolves
      .toBeRdfIsomorphic(expectedResult);
  });

  describe('foaf ontology broken link', () => {
    it('returns results with link recovery on [using full key]', async() => {
      const result = <QueryBindings> await engine.query(`SELECT * WHERE {
    <http://xmlns.com/foaf/0.1/> a <http://www.w3.org/2002/07/owl#Ontology>.
  }`, {
        sources: [ 'http://xmlns.com/foaf/spec/20140114.rdf' ],
        [KeysHttpWayback.recoverBrokenLinks.name]: true,
      });
      await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(1);
    });

    it('returns results with link recovery on [using shortcut key]', async() => {
      const result = <QueryBindings> await engine.query(`SELECT * WHERE {
    <http://xmlns.com/foaf/0.1/> a <http://www.w3.org/2002/07/owl#Ontology>.
  }`, { sources: [ 'http://xmlns.com/foaf/spec/20140114.rdf' ], recoverBrokenLinks: true });
      await expect((arrayifyStream(await result.execute()))).resolves.toHaveLength(1);
    });
  });

  describe('update', () => {
    describe('without sources on destination RDFJS Store', () => {
      it('with direct insert', async() => {
        // Prepare store
        const store = new Store();

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`INSERT DATA {
          <ex:s> <ex:p> <ex:o>.
        }`, {
          sources: [ 'dummy' ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(1);
        expect(store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()))
          .toBe(1);
      });

      it('with direct insert on a single source', async() => {
        // Prepare store
        const store = new Store();

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`INSERT DATA {
          <ex:s> <ex:p> <ex:o>.
        }`, {
          sources: [ store ],
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(1);
        expect(store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()))
          .toBe(1);
      });

      it('with insert where on a single source', async() => {
        // Prepare store
        const store = new Store([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()),
          DF.quad(DF.blankNode('s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()),
          DF.quad(DF.blankNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()),
        ]);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`INSERT {
          ?s <ex:a> <ex:thing> .
          ?p <ex:a> <ex:thing> .
          ?o <ex:a> <ex:thing> .
        } WHERE { ?s ?p ?o }`, {
          sources: [ store ],
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(8);
        expect(store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()))
          .toBe(1);
        expect(store.countQuads(DF.blankNode('s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()))
          .toBe(1);
        expect(store.countQuads(DF.blankNode('s'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()))
          .toBe(1);
        expect(
          store.countQuads(DF.blankNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()),
        )
          .toBe(1);
        expect(
          store.countQuads(DF.blankNode('ex:s'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()),
        )
          .toBe(1);
        expect(
          store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()),
        )
          .toBe(1);
        expect(
          store.countQuads(DF.namedNode('ex:p'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()),
        )
          .toBe(1);
        expect(
          store.countQuads(DF.namedNode('ex:o'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()),
        )
          .toBe(1);
      });

      it('with insert where that matches the triples it inserts on a single source', async() => {
        // A store with live indexes, of which a lookup sees triples that are inserted while it runs
        const store = RdfStore.createDefault();
        for (let i = 0; i < 200; i++) {
          store.addQuad(DF.quad(DF.namedNode(`ex:s${i}`), DF.namedNode('ex:p'), DF.namedNode(`ex:o${i}`)));
        }

        // The WHERE clause is evaluated before the insertion, so it does not match the inserted triples again
        const result = <RDF.QueryVoid> await engine.query(`INSERT { ?o <ex:p> ?next }
          WHERE { ?s <ex:p> ?o BIND(IRI(CONCAT(STR(?o), "x")) AS ?next) }`, {
          sources: [ store ],
        });
        await result.execute();

        expect(store.size).toBe(400);
      });

      it('with insert where on two sources', async() => {
        // Prepare store
        const store = new Store([
          DF.quad(DF.blankNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()),
        ]);
        const store2 = new Store([
          DF.quad(DF.blankNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()),
        ]);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`INSERT {
          ?s <ex:a> <ex:thing> .
        } WHERE { ?s ?p ?o }`, {
          sources: [ store, store2 ],
          destination: store,
          [KeysQuerySourceIdentify.sourceIds.name]: new Map(),
        });
        await result.execute();

        // Check store contents
        // There should be 3 quads in this destination store
        // (1) The quad that was originally there
        // (2) The quad _:ex:s <ex:a> <ex:thing>, i.e. the insert applied to the bnode from the destination store
        // (3) The quad _:bc_1_ex:s <ex:a> <ex:thing>, i.e. insert applied the the *different* bnode from store2
        expect(store.size).toBe(3);
        expect(store.countQuads(DF.blankNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()))
          .toBe(1);
        expect(
          store.countQuads(
            DF.blankNode('bc_1_ex:s'),
            DF.namedNode('ex:a'),
            DF.namedNode('ex:thing'),
            DF.defaultGraph(),
          ),
        ).toBe(1);
        expect(
          store.countQuads(DF.blankNode('ex:s'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()),
        ).toBe(1);
      });

      it('with direct insert and delete', async() => {
        // Prepare store
        const store = new Store();
        store.addQuad(DF.quad(DF.namedNode('ex:s-pre'), DF.namedNode('ex:p-pre'), DF.namedNode('ex:o-pre')));

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`INSERT DATA {
      <ex:s> <ex:p> <ex:o>.
    };
    DELETE DATA {
      <ex:s-pre> <ex:p-pre> <ex:o-pre>.
    }`, {
          sources: [ 'dummy' ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(1);
        expect(store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()))
          .toBe(1);
        expect(store
          .countQuads(DF.namedNode('ex:s-pre'), DF.namedNode('ex:p-pre'), DF.namedNode('ex:o-pre'), DF.defaultGraph()))
          .toBe(0);
      });

      // https://github.com/comunica/comunica/issues/1057
      it('with delete insert where over blank nodes on a single source', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:field'), DF.namedNode('ex:option'), DF.blankNode('b1')),
          DF.quad(DF.blankNode('b1'), DF.namedNode('ex:first'), DF.namedNode('ex:One')),
          DF.quad(DF.blankNode('b1'), DF.namedNode('ex:rest'), DF.blankNode('b2')),
          DF.quad(DF.blankNode('b2'), DF.namedNode('ex:first'), DF.namedNode('ex:Two')),
        ]);
        expect(store.size).toBe(4);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`DELETE { ?s <ex:first> ?o }
        INSERT { ?s <ex:firstNew> ?o }
        WHERE { ?s <ex:first> ?o }`, {
          sources: [ store ],
        });
        await result.execute();

        // Check store contents: the skolemized blank nodes must have been deskolemized again,
        // so that the original quads are deleted, and the new quads reuse the original labels.
        expect(store.size).toBe(4);
        expect(store
          .countQuads(DF.blankNode('b1'), DF.namedNode('ex:first'), DF.namedNode('ex:One'), DF.defaultGraph()))
          .toBe(0);
        expect(store
          .countQuads(DF.blankNode('b2'), DF.namedNode('ex:first'), DF.namedNode('ex:Two'), DF.defaultGraph()))
          .toBe(0);
        expect(store
          .countQuads(DF.blankNode('b1'), DF.namedNode('ex:firstNew'), DF.namedNode('ex:One'), DF.defaultGraph()))
          .toBe(1);
        expect(store
          .countQuads(DF.blankNode('b2'), DF.namedNode('ex:firstNew'), DF.namedNode('ex:Two'), DF.defaultGraph()))
          .toBe(1);
        // The skolemized labels must not leak into the destination
        expect(store.countQuads(DF.blankNode('bc_0_b1'), null, null, null)).toBe(0);
        expect(store.countQuads(DF.blankNode('bc_0_b2'), null, null, null)).toBe(0);
      });

      // https://github.com/comunica/comunica/issues/985
      it('with insert where on a single source wrapped in a source object', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.blankNode('b1')),
          DF.quad(DF.blankNode('b1'), DF.namedNode('ex:p'), DF.namedNode('ex:o')),
        ]);
        expect(store.size).toBe(2);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`INSERT {
          ?s <ex:a> <ex:thing> .
        } WHERE { ?s <ex:p> <ex:o> }`, {
          sources: [{ type: 'rdfjs', value: store }],
        });
        await result.execute();

        // Check store contents: the destination is wrapped in a source object,
        // but must still be matched with its source id for deskolemization.
        expect(store.size).toBe(3);
        expect(store
          .countQuads(DF.blankNode('b1'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()))
          .toBe(1);
        expect(store.countQuads(DF.blankNode('bc_0_b1'), null, null, null)).toBe(0);
      });

      // https://github.com/comunica/comunica/issues/985
      it('with direct insert of a skolemized term obtained from an earlier query', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.blankNode('b1')),
        ]);
        const context: QueryStringContext = { sources: [{ type: 'rdfjs', value: store }]};

        // Obtain the skolemized IRI of the blank node via a first query
        const bindings = await (await engine.queryBindings('SELECT ?o WHERE { <ex:s> <ex:p> ?o }', context))
          .toArray();
        const skolemized = (<BlankNodeScoped> bindings[0].get('o')!).skolemized;
        expect(skolemized.value).toBe('urn:comunica_skolem:source_0:b1');

        // Use that IRI in a separate update query
        const result = <RDF.QueryVoid> await engine.query(`INSERT DATA {
          <${skolemized.value}> <ex:a> <ex:thing> .
        }`, context);
        await result.execute();

        // Check store contents: the skolemized IRI must be resolved back to the original blank node
        expect(store.size).toBe(2);
        expect(store
          .countQuads(DF.blankNode('b1'), DF.namedNode('ex:a'), DF.namedNode('ex:thing'), DF.defaultGraph()))
          .toBe(1);
        expect(store.countQuads(DF.namedNode(skolemized.value), null, null, null)).toBe(0);
      });

      it('with variable delete', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p3'), DF.namedNode('ex:o3')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4')),
        ]);
        expect(store.size).toBe(4);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`DELETE WHERE {
      <ex:s> ?p ?o.
    }`, {
          sources: [ store ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(1);
        expect(store.countQuads(DF.namedNode('ex:s2'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4'), DF.defaultGraph()))
          .toBe(1);
      });

      it('with load', async() => {
        // Prepare store
        const store = new Store();

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(
          `LOAD <https://www.rubensworks.net/> INTO GRAPH <ex:graph>`,
          {
            sources: [ 'dummy' ],
            destination: store,
          },
        );
        await result.execute();

        // Check store contents
        expect(store.size > 0).toBeTruthy();
      });

      it('with clear', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g1')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.namedNode('ex:g2')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p3'), DF.namedNode('ex:o3'), DF.namedNode('ex:g3')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4'), DF.defaultGraph()),
        ]);
        expect(store.size).toBe(4);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`CLEAR NAMED`, {
          sources: [ store ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(1);
        expect(store.countQuads(DF.namedNode('ex:s2'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4'), DF.defaultGraph()))
          .toBe(1);
      });

      it('with drop', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g1')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.namedNode('ex:g2')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p3'), DF.namedNode('ex:o3'), DF.namedNode('ex:g3')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4'), DF.defaultGraph()),
        ]);
        expect(store.size).toBe(4);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`DROP DEFAULT`, {
          sources: [ store ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(3);
        expect(store.countQuads(DF.namedNode('ex:s4'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4'), DF.defaultGraph()))
          .toBe(0);
      });

      it('with create', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g1')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p4'), DF.namedNode('ex:o4'), DF.defaultGraph()),
        ]);
        expect(store.size).toBe(2);

        // Resolve for non-existing graph
        await expect((<RDF.QueryVoid> await engine.query(`CREATE GRAPH <ex:g2>`, {
          sources: [ store ],
          destination: store,
        })).execute()).resolves.toBeUndefined();

        // Reject for existing graph
        await expect((<RDF.QueryVoid> await engine.query(`CREATE GRAPH <ex:g1>`, {
          sources: [ store ],
          destination: store,
        })).execute()).rejects.toThrow('Unable to create graph ex:g1 as it already exists');

        // Resolve for existing graph in silent mode
        await expect((<RDF.QueryVoid> await engine.query(`CREATE SILENT GRAPH <ex:g1>`, {
          sources: [ store ],
          destination: store,
        })).execute()).resolves.toBeUndefined();
      });

      it('with add', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g1')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.defaultGraph()),
        ]);
        expect(store.size).toBe(2);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`ADD DEFAULT TO <ex:g1>`, {
          sources: [ store ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(3);
        expect(store
          .countQuads(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.namedNode('ex:g1')))
          .toBe(1);
      });

      it('with move', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g1')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.defaultGraph()),
        ]);
        expect(store.size).toBe(2);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`MOVE DEFAULT TO <ex:g1>`, {
          sources: [ store ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(1);
        expect(store
          .countQuads(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.namedNode('ex:g1')))
          .toBe(1);
      });

      it('with copy', async() => {
        // Prepare store
        const store = new Store();
        store.addQuads([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1'), DF.namedNode('ex:g1')),
          DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.defaultGraph()),
        ]);
        expect(store.size).toBe(2);

        // Execute query
        const result = <RDF.QueryVoid> await engine.query(`COPY DEFAULT TO <ex:g1>`, {
          sources: [ store ],
          destination: store,
        });
        await result.execute();

        // Check store contents
        expect(store.size).toBe(2);
        expect(store
          .countQuads(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2'), DF.namedNode('ex:g1')))
          .toBe(1);
      });
    });

    describe('with updateQuads', () => {
      const quad = DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'));

      it('inserts and deletes quads in a destination RDFJS Store', async() => {
        const quadPre = DF.quad(DF.namedNode('ex:s-pre'), DF.namedNode('ex:p-pre'), DF.namedNode('ex:o-pre'));
        const store = new Store([ quadPre ]);

        await engine.updateQuads({
          quadStreamInsert: new ArrayIterator([ quad ], { autoStart: false }),
          quadStreamDelete: new ArrayIterator([ quadPre ], { autoStart: false }),
        }, { destination: store });

        expect(store.size).toBe(1);
        expect(store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.defaultGraph()))
          .toBe(1);
      });

      it('inserts a parsed stream of quads', async() => {
        const store = new Store();
        const turtle = stringToStream('<ex:s> <ex:p> <ex:o1>, <ex:o2> .');
        const quads = turtle.pipe(new StreamParser());

        await engine.updateQuads({ quadStreamInsert: wrap<RDF.Quad>(quads) }, { destination: store });

        expect(store.size).toBe(2);
        expect(store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o1'), DF.defaultGraph()))
          .toBe(1);
        expect(store.countQuads(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o2'), DF.defaultGraph()))
          .toBe(1);
      });

      it('inserts quads into a single source without destination', async() => {
        const store = new Store();

        await engine.updateQuads(
          { quadStreamInsert: new ArrayIterator([ quad ], { autoStart: false }) },
          { sources: [ store ]},
        );

        expect(store.size).toBe(1);
      });

      it('deletes graphs in a destination RDFJS Store', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.namedNode('ex:g1')),
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.namedNode('ex:g2')),
        ]);

        await engine.updateQuads({
          deleteGraphs: { graphs: [ DF.namedNode('ex:g1') ], requireExistence: false, dropGraphs: true },
        }, { destination: store });

        expect(store.size).toBe(1);
        expect(store.countQuads(null, null, null, DF.namedNode('ex:g2'))).toBe(1);
      });

      it('rejects creating a graph that already exists in a destination RDFJS Store', async() => {
        const store = new Store([
          DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.namedNode('ex:g1')),
        ]);

        await expect(engine.updateQuads({
          createGraphs: { graphs: [ DF.namedNode('ex:g1') ], requireNonExistence: true },
        }, { destination: store })).rejects.toThrow('Unable to create graph ex:g1 as it already exists');
      });

      it('streams the quads to insert into the body of a PATCH request', async() => {
        const insert = new Readable({ objectMode: true, read: () => {} });
        insert.push(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
        const patchBodies: string[] = [];
        const customFetch = async(_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          if (init?.method === 'PATCH') {
            insert.push(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
            insert.push(null);
            patchBodies.push(await new Response(init.body).text());
            return new Response(null, { status: 200 });
          }
          return new Response('', {
            status: 200,
            headers: { 'accept-patch': 'application/sparql-update', 'content-type': 'text/turtle' },
          });
        };

        await engine.updateQuads(
          { quadStreamInsert: wrap<RDF.Quad>(insert) },
          { destination: 'https://example.org/update-quads', fetch: customFetch },
        );

        expect(patchBodies).toEqual([ `INSERT DATA {
  <ex:s1> <ex:p> <ex:o> .
  <ex:s2> <ex:p> <ex:o> .
}` ]);
      });

      it('rejects in read-only mode', async() => {
        const store = new Store();

        await expect(engine.updateQuads(
          { quadStreamInsert: new ArrayIterator([ quad ], { autoStart: false }) },
          { destination: store, readOnly: true },
        )).rejects.toThrow('Attempted a write operation in read-only mode');

        expect(store.size).toBe(0);
      });

      it('rejects without destination', async() => {
        await expect(engine.updateQuads({ quadStreamInsert: new ArrayIterator([ quad ], { autoStart: false }) }))
          .rejects.toThrow('RDF updating failed: none of the configured actors were able to handle an update');
      });

      it('rejects if the stream of quads to insert emits an error', async() => {
        const insert = new Readable({
          objectMode: true,
          read() {
            this.destroy(new Error('Invalid quad'));
          },
        });

        await expect(engine.updateQuads({ quadStreamInsert: wrap<RDF.Quad>(insert) }, { destination: new Store() }))
          .rejects.toThrow('Invalid quad');
      });
    });
  });

  describe('warmup', () => {
    it('executes queries derived from the data, without modifying it', async() => {
      const store = new Store([
        DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p1'), DF.namedNode('ex:s2')),
        DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p2'), DF.literal('a')),
        DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p1'), DF.namedNode('ex:s3')),
      ]);

      await expect(engine.warmup({ sources: [ store ]}, { executions: 20 })).resolves.toEqual({ executions: 20 });
      expect(store.size).toBe(3);
    });

    it('stops at the time budget', async() => {
      const store = new Store([ DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')) ]);

      await expect(engine.warmup({ sources: [ store ]}, { budget: 0 })).resolves.toEqual({ executions: 0 });
    });

    it('requires a maximum number of executions, a budget, or a signal', async() => {
      await expect(engine.warmup({ sources: [ new Store() ]}, <any> {})).rejects
        .toThrow('Warming up requires a maximum number of executions, a budget, or a signal');
    });

    it('stops once the signal is aborted', async() => {
      const store = new Store([ DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')) ]);
      const controller = new AbortController();
      const warmup = engine.warmup({ sources: [ store ]}, { signal: controller.signal });
      controller.abort();

      await expect(warmup).resolves.toEqual({ executions: 0 });
    });
  });

  describe('parseRdf', () => {
    it('parses a stream against a base IRI', async() => {
      const quads = await engine.parseRdf(stringToStream('<s> <p> <o> .'), {
        contentType: 'text/turtle',
        baseIRI: 'http://example.org/',
      });

      await expect(arrayifyStream(quads)).resolves.toEqualRdfQuadArray([
        DF.quad(
          DF.namedNode('http://example.org/s'),
          DF.namedNode('http://example.org/p'),
          DF.namedNode('http://example.org/o'),
        ),
      ]);
    });

    it('fetches remote JSON-LD contexts with the fetch function in the options', async() => {
      const requestedUrls: string[] = [];
      const customFetch = async(input: RequestInfo | URL): Promise<Response> => {
        requestedUrls.push(input instanceof Request ? input.url : input.toString());
        return new Response(JSON.stringify({ '@context': { name: 'http://schema.org/name' }}), {
          status: 200,
          headers: { 'content-type': 'application/ld+json' },
        });
      };
      const document = {
        '@context': 'https://example.org/parse-rdf-context.jsonld',
        '@id': 'http://example.org/me',
        name: 'Me',
      };

      const quads = await engine.parseRdf(stringToStream(JSON.stringify(document)), {
        contentType: 'application/ld+json',
        fetch: customFetch,
      });

      await expect(arrayifyStream(quads)).resolves.toEqualRdfQuadArray([
        DF.quad(DF.namedNode('http://example.org/me'), DF.namedNode('http://schema.org/name'), DF.literal('Me')),
      ]);
      expect(requestedUrls).toEqual([ 'https://example.org/parse-rdf-context.jsonld' ]);
    });

    it('rejects for an unsupported content type', async() => {
      await expect(engine.parseRdf(stringToStream(''), { contentType: 'text/unknown' })).rejects
        .toThrow('none of the configured parsers were able to handle the media type text/unknown for a stream');
    });

    it('rejects without content type', async() => {
      await expect(engine.parseRdf(stringToStream(''), <any> {}))
        .rejects.toThrow(`Missing 'contentType' option while parsing.`);
    });

    it('produces quads that can be inserted with updateQuads', async() => {
      const store = new Store();
      const quads = await engine.parseRdf(
        stringToStream('<ex:s> <ex:p> <ex:o1>, <ex:o2> .'),
        { contentType: 'text/turtle' },
      );

      await engine.updateQuads({ quadStreamInsert: wrap<RDF.Quad>(quads) }, { destination: store });

      expect(store.size).toBe(2);
    });
  });

  describe('DistinctTerms optimization', () => {
    it('should apply FROM', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(
        DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o'), DF.namedNode('ex:g')),
      );
      const bindingsStream = await engine
        .queryBindings('SELECT DISTINCT ?s FROM <ex:g> WHERE { ?s <ex:p> ?o }', { sources: [ store ]});
      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('s'), DF.namedNode('ex:s') ]]),
      ]);
    });

    it('should only return matching solutions if bound by a join', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:x'), DF.namedNode('ex:p1'), DF.namedNode('ex:s1')));
      store.addQuad(DF.quad(DF.namedNode('ex:x'), DF.namedNode('ex:p1'), DF.blankNode('b1')));
      // Enough quads for a bind join
      for (let i = 0; i < 1_000; i++) {
        store.addQuad(DF.quad(DF.namedNode(`ex:s${i}`), DF.namedNode('ex:p2'), DF.namedNode('ex:o')));
        store.addQuad(DF.quad(DF.blankNode(`b${i}`), DF.namedNode('ex:p2'), DF.namedNode('ex:o')));
      }
      const bindingsStream = await engine.queryBindings(
        'SELECT ?s WHERE { ?x <ex:p1> ?s { SELECT DISTINCT ?s WHERE { ?s <ex:p2> ?o } } }',
        { sources: [ store ]},
      );
      await expect(bindingsStream.toArray()).resolves.toHaveLength(2);
    });

    it('should optimize SELECT DISTINCT with subject and graph variables', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(
        DF.namedNode('ex:s1'),
        DF.namedNode('ex:p1'),
        DF.namedNode('ex:o1'),
        DF.namedNode('ex:g1'),
      ));
      store.addQuad(DF.quad(
        DF.namedNode('ex:s1'),
        DF.namedNode('ex:p2'),
        DF.namedNode('ex:o2'),
        DF.namedNode('ex:g1'),
      ));
      store.addQuad(DF.quad(
        DF.namedNode('ex:s2'),
        DF.namedNode('ex:p1'),
        DF.namedNode('ex:o1'),
        DF.namedNode('ex:g1'),
      ));
      store.addQuad(DF.quad(
        DF.namedNode('ex:s1'),
        DF.namedNode('ex:p1'),
        DF.namedNode('ex:o1'),
        DF.namedNode('ex:g2'),
      ));

      const matchDistinctTermsSpy = jest.spyOn(store, 'matchDistinctTerms');

      const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT DISTINCT ?g ?s WHERE {
          GRAPH ?g { ?s ?p ?o }
        }
      `, { sources: [ store ]});

      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('g'), DF.namedNode('ex:g1') ],
          [ DF.variable('s'), DF.namedNode('ex:s1') ],
        ]),
        BF.bindings([
          [ DF.variable('g'), DF.namedNode('ex:g1') ],
          [ DF.variable('s'), DF.namedNode('ex:s2') ],
        ]),
        BF.bindings([
          [ DF.variable('g'), DF.namedNode('ex:g2') ],
          [ DF.variable('s'), DF.namedNode('ex:s1') ],
        ]),
      ]);

      expect(matchDistinctTermsSpy).toHaveBeenCalledTimes(1);
    });

    it('should optimize SELECT DISTINCT with subject variable only', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1')));
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')));
      store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1')));

      const matchDistinctTermsSpy = jest.spyOn(store, 'matchDistinctTerms');

      const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT DISTINCT ?s WHERE {
          ?s ?p ?o
        }
      `, { sources: [ store ]});

      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s1') ],
        ]),
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s2') ],
        ]),
      ]);

      expect(matchDistinctTermsSpy).toHaveBeenCalledTimes(1);
    });

    it('should optimize SELECT DISTINCT with predicate and object variables', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1')));
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p1'), DF.namedNode('ex:o2')));
      store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o1')));

      const matchDistinctTermsSpy = jest.spyOn(store, 'matchDistinctTerms');

      const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT DISTINCT ?p ?o WHERE {
          ?s ?p ?o
        }
      `, { sources: [ store ]});

      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('p'), DF.namedNode('ex:p1') ],
          [ DF.variable('o'), DF.namedNode('ex:o1') ],
        ]),
        BF.bindings([
          [ DF.variable('p'), DF.namedNode('ex:p1') ],
          [ DF.variable('o'), DF.namedNode('ex:o2') ],
        ]),
        BF.bindings([
          [ DF.variable('p'), DF.namedNode('ex:p2') ],
          [ DF.variable('o'), DF.namedNode('ex:o1') ],
        ]),
      ]);

      expect(matchDistinctTermsSpy).toHaveBeenCalledTimes(1);
    });

    it('should not ignore constant terms in SELECT DISTINCT over a single triple pattern', async() => {
      // ?person a ex:Person  -- predicate and object are constants, so DistinctTerms must NOT be used
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:alice'), DF.namedNode('ex:type'), DF.namedNode('ex:Person')));
      store.addQuad(DF.quad(DF.namedNode('ex:report'), DF.namedNode('ex:type'), DF.namedNode('ex:Document')));
      store.addQuad(DF.quad(DF.namedNode('ex:report'), DF.namedNode('ex:author'), DF.namedNode('ex:alice')));

      const matchDistinctTermsSpy = jest.spyOn(store, 'matchDistinctTerms');

      const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT DISTINCT ?person WHERE {
          ?person ex:type ex:Person
        }
      `, { sources: [ store ]});

      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('person'), DF.namedNode('ex:alice') ],
        ]),
      ]);

      expect(matchDistinctTermsSpy).toHaveBeenCalledTimes(1);
    });

    it.each([
      [ 'a repeated variable', '?s ?p ?s', [ 'ex:a' ]],
      [ 'a graph variable', 'GRAPH ?g { ?s ?p ?o }', [ 'ex:c' ]],
      [ 'a triple term with variables', '?s ?p <<( ?a ?b ?c )>>', [ 'ex:b' ]],
    ])('should not ignore %s in SELECT DISTINCT over a single triple pattern', async(_, pattern, expected) => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:a')));
      store.addQuad(DF.quad(
        DF.namedNode('ex:b'),
        DF.namedNode('ex:p'),
        DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:b')),
      ));
      store.addQuad(DF.quad(
        DF.namedNode('ex:c'),
        DF.namedNode('ex:p'),
        DF.namedNode('ex:a'),
        DF.namedNode('ex:g'),
      ));
      const bindings = await (await engine
        .queryBindings(`SELECT DISTINCT ?s { ${pattern} }`, { sources: [ store ]})).toArray();
      expect(bindings.map(entry => entry.get('s')!.value)).toEqual(expected);
    });

    it.each([
      [ 'COUNT(?s)', '?s ?p ?o', '4' ],
      [ 'COUNT(?o2)', '?s ?p ?o OPTIONAL { ?o <ex:p> ?o2 }', '1' ],
      [ 'COUNT(DISTINCT ?s)', '?s ?p ?o', '3' ],
      [ 'COUNT(DISTINCT ?s)', '?s <ex:p> ?o', '2' ],
      [ 'COUNT(DISTINCT ?s)', '?s ?p ?s', '1' ],
      [ 'COUNT(DISTINCT ?s)', 'GRAPH ?g { ?s ?p ?o }', '1' ],
      [ 'COUNT(DISTINCT ?g)', 'GRAPH ?g { ?s ?p ?o }', '1' ],
      [ 'COUNT(DISTINCT ?x)', '?s ?p ?o', '0' ],
    ])('should evaluate %s over { %s }', async(count, pattern, expected) => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:b')));
      store.addQuad(DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:c')));
      store.addQuad(DF.quad(DF.namedNode('ex:b'), DF.namedNode('ex:p'), DF.namedNode('ex:c')));
      store.addQuad(DF.quad(DF.namedNode('ex:d'), DF.namedNode('ex:q'), DF.namedNode('ex:d')));
      store.addQuad(DF.quad(
        DF.namedNode('ex:e'),
        DF.namedNode('ex:p'),
        DF.namedNode('ex:c'),
        DF.namedNode('ex:g'),
      ));
      const bindings = await (await engine
        .queryBindings(`SELECT (${count} AS ?count) { ${pattern} }`, { sources: [ store ]})).toArray();
      expect(bindings.map(entry => entry.get('count')!.value)).toEqual([ expected ]);
    });

    it('should not optimize SELECT DISTINCT with multiple sources', async() => {
      const store1 = RdfStore.createDefault();
      store1.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1')));

      const store2 = RdfStore.createDefault();
      store2.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')));

      const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT DISTINCT ?s WHERE {
          ?s ?p ?o
        }
      `, { sources: [ store1, store2 ]});

      // Should still work but won't use DistinctTerms optimization
      const bindings = await arrayifyStream(bindingsStream);
      expect(bindings).toHaveLength(2);
    });

    it('should handle SELECT DISTINCT with fixed graph', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(
        DF.namedNode('ex:s1'),
        DF.namedNode('ex:p1'),
        DF.namedNode('ex:o1'),
        DF.namedNode('ex:g1'),
      ));
      store.addQuad(DF.quad(
        DF.namedNode('ex:s1'),
        DF.namedNode('ex:p2'),
        DF.namedNode('ex:o2'),
        DF.namedNode('ex:g1'),
      ));
      store.addQuad(DF.quad(
        DF.namedNode('ex:s2'),
        DF.namedNode('ex:p1'),
        DF.namedNode('ex:o1'),
        DF.namedNode('ex:g1'),
      ));

      const matchDistinctTermsSpy = jest.spyOn(store, 'matchDistinctTerms');

      const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT DISTINCT ?s WHERE {
          GRAPH ex:g1 { ?s ?p ?o }
        }
      `, { sources: [ store ]});

      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s1') ],
        ]),
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s2') ],
        ]),
      ]);

      expect(matchDistinctTermsSpy).toHaveBeenCalledTimes(1);
    });

    it('should handle SELECT DISTINCT as inner query within another SELECT', async() => {
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p1'), DF.namedNode('ex:o1')));
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p2'), DF.namedNode('ex:o2')));
      store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p1'), DF.namedNode('ex:o3')));
      store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p2'), DF.namedNode('ex:o4')));

      const matchDistinctTermsSpy = jest.spyOn(store, 'matchDistinctTerms');

      const bindingsStream = await engine.queryBindings(`
        PREFIX ex: <ex:>
        SELECT ?s ?o WHERE {
          {
            SELECT DISTINCT ?s WHERE {
              ?s ?p ?o
            }
          }
          ?s ex:p1 ?o
        }
      `, { sources: [ store ]});

      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s1') ],
          [ DF.variable('o'), DF.namedNode('ex:o1') ],
        ]),
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s2') ],
          [ DF.variable('o'), DF.namedNode('ex:o3') ],
        ]),
      ]);

      // The inner SELECT DISTINCT should have been optimized
      expect(matchDistinctTermsSpy).toHaveBeenCalledTimes(1);
    });

    it('should not push DistinctTerms into a SPARQL endpoint', async() => {
      const endpoint = 'http://example.org/distinct/sparql';
      const store = RdfStore.createDefault();
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o1')));
      store.addQuad(DF.quad(DF.namedNode('ex:s1'), DF.namedNode('ex:p'), DF.namedNode('ex:o2')));
      store.addQuad(DF.quad(DF.namedNode('ex:s2'), DF.namedNode('ex:p'), DF.namedNode('ex:o1')));

      const bindingsStream = await engine.queryBindings(`
        SELECT ?s WHERE {
          SERVICE <${endpoint}> {
            SELECT DISTINCT ?s WHERE { ?s <ex:p> ?o }
          }
        }
      `, {
        sources: [ RdfStore.createDefault() ],
        fetch: createSparqlEndpointsFetch({ [endpoint]: store }),
      });

      await expect(bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s1') ],
        ]),
        BF.bindings([
          [ DF.variable('s'), DF.namedNode('ex:s2') ],
        ]),
      ], true);
    });
  });

  describe('Nodes operation', () => {
    /**
     * Query the nodes of a store where ex:a is the subject of two triples.
     * N3 stores do not index nodes, so the nodes actor evaluates the operation.
     * @return The result binding the nodes to ?n.
     */
    async function queryNodes(): Promise<QueryBindings> {
      const store = new Store([
        DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:p'), DF.namedNode('ex:b')),
        DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:q'), DF.namedNode('ex:c')),
      ]);
      const nodes = assignOperationSource(
        factory.createNodes(DF.defaultGraph(), DF.variable('n')),
        { source: new QuerySourceRdfJs(store, DF, BF) },
      );
      return <QueryBindings> await engine.query(nodes, { sources: [ store ]});
    }

    it('should return each node once', async() => {
      await expect((await queryNodes()).execute()).resolves.toEqualBindingsStream([
        BF.fromRecord({ n: DF.namedNode('ex:a') }),
        BF.fromRecord({ n: DF.namedNode('ex:b') }),
        BF.fromRecord({ n: DF.namedNode('ex:c') }),
      ], true);
    });

    it('should only have the node variable in its metadata', async() => {
      expect((await (await queryNodes()).metadata()).variables).toEqualRdfTermArray([ DF.variable('n') ]);
    });
  });

  describe('explain', () => {
    describe('unions created by optimizers', () => {
      // Order-useful unions are annotated after the optimizers that create or rebuild unions
      function unionMetadata(operation: any): any[] {
        const own = operation.type === 'union' ? [ operation.metadata ] : [];
        const inputs = Array.isArray(operation.input) ? operation.input : operation.input ? [ operation.input ] : [];
        return [ ...own, ...inputs.flatMap(unionMetadata) ];
      }

      function createStore(): RdfStore {
        const store = RdfStore.createDefault();
        store.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:a'), DF.namedNode('ex:o')));
        store.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:b'), DF.namedNode('ex:o')));
        store.addQuad(DF.quad(DF.namedNode('ex:o'), DF.namedNode('ex:c'), DF.namedNode('ex:x')));
        return store;
      }

      it('annotates unions of alternative paths', async() => {
        const result = await engine.explain(`SELECT * WHERE {
      ?s <ex:a>|<ex:b> ?o.
      ?o <ex:c> ?x.
    }`, { sources: [ createStore() ]}, 'logical');
        expect(unionMetadata(result.data)).toEqual([ expect.objectContaining({ orderUseful: [ 'o' ]}) ]);
      });

      it('annotates unions over multiple sources', async() => {
        const result = await engine.explain(`SELECT * WHERE {
      ?s <ex:a> ?o.
      ?o <ex:c> ?x.
    }`, { sources: [ createStore(), createStore() ]}, 'logical');
        expect(unionMetadata(result.data)).toEqual([
          expect.objectContaining({ orderUseful: [ 'o' ]}),
          expect.objectContaining({ orderUseful: [ 'o' ]}),
        ]);
      });
    });

    describe('a simple SPO on a raw RDF document', () => {
      it('explaining parsing', async() => {
        const result = await engine.explain(`SELECT * WHERE {
      ?s ?p ?o.
    }`, {
          sources: [ 'https://www.rubensworks.net/' ],
        }, 'parsed');
        expect(result).toEqual({
          explain: true,
          type: 'parsed',
          data: {
            input: {
              patterns: [
                factory.createPattern(
                  DF.variable('s'),
                  DF.variable('p'),
                  DF.variable('o'),
                ),
              ],
              type: 'bgp',
            },
            type: 'project',
            variables: [
              DF.variable('o'),
              DF.variable('p'),
              DF.variable('s'),
            ],
          },
        });
      });

      it('explaining logical plan', async() => {
        const result = await engine.explain(`SELECT * WHERE {
      ?s ?p ?o.
    }`, {
          sources: [ 'https://www.rubensworks.net/' ],
        }, 'logical');
        expect(result).toMatchObject({
          explain: true,
          type: 'logical',
          data: {
            input: Object.assign(
              factory.createPattern(
                DF.variable('s'),
                DF.variable('p'),
                DF.variable('o'),
              ),
              {
                metadata: {
                  scopedSource: {
                    source: expect.anything(),
                  },
                },
              },
            ),
            type: 'project',
            variables: [
              DF.variable('o'),
              DF.variable('p'),
              DF.variable('s'),
            ],
          },
        });
      });

      it('explaining physical plan', async() => {
        const result = await engine.explain(`SELECT * WHERE {
      ?s ?p ?o.
    }`, {
          sources: [ 'https://www.rubensworks.net/' ],
        }, 'physical');
        // Without statistics nothing of the live page itself is asserted
        expect(result.data).toBe(`project (o,p,s)
  pattern (?s ?p ?o) src:0

sources:
  0: QuerySourceHypermedia(https://www.rubensworks.net/)(SkolemID:0)`);
        expect(result).toMatchObject({ explain: true, type: 'physical' });
      });

      it('explaining physical-json plan', async() => {
        const result = await engine.explain(`SELECT * WHERE {
      ?s ?p ?o.
    }`, {
          sources: [ 'https://www.rubensworks.net/' ],
        }, 'physical-json');
        expect(result).toEqual({
          explain: true,
          type: 'physical-json',
          data: {
            logical: 'project',
            variables: [ 'o', 'p', 's' ],
            cardinality: { type: expect.stringMatching(/^(?:exact|estimate)$/u), value: expect.any(Number) },
            cardinalityReal: expect.any(Number),
            timeSelf: expect.any(Number),
            timeLife: expect.any(Number),
            children: [
              {
                logical: 'pattern',
                pattern: '?s ?p ?o',
                source: 'QuerySourceHypermedia(https://www.rubensworks.net/)(SkolemID:0)',
                cardinality: { type: expect.stringMatching(/^(?:exact|estimate)$/u), value: expect.any(Number) },
                cardinalityReal: expect.any(Number),
                timeSelf: expect.any(Number),
                timeLife: expect.any(Number),
              },
            ],
          },
        });
      });
    });
  });
});
