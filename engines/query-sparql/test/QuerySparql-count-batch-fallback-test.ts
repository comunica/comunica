import type { QueryStringContext } from '@comunica/types';
import { stringify as stringifyStream } from '@jeswr/stream-to-string';
import type * as RDF from '@rdfjs/types';
import '@comunica/utils-jest';
import { Parser } from 'n3';
import { RdfStore } from 'rdf-stores';
import { QueryEngine } from '../lib/QueryEngine';

const PEOPLE_ENDPOINT = 'http://people.example.org/sparql';
const PLACES_ENDPOINT = 'http://places.example.org/sparql';
const ENDPOINTS = [ PEOPLE_ENDPOINT, PLACES_ENDPOINT ];

const PREFIXES = `
@prefix ex: <http://example.org/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
`;
const PEOPLE = `${PREFIXES}${Array.from({ length: 10 }, (_, i) =>
  `ex:person${i} rdfs:label "Person ${i}" ; ex:livesIn ex:city${i % 5} .`).join('\n')}`;
const PLACES = `${PREFIXES}${Array.from({ length: 5 }, (_, i) =>
  `ex:city${i} rdfs:label "City ${i}" ; ex:country ex:country${i % 2} .`).join('\n')}`;

const QUERY = `PREFIX ex: <http://example.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT * WHERE {
  ?person rdfs:label ?label .
  ?person ex:livesIn ?city .
  ?city ex:country ex:country1 .
}`;

type RequestType = 'count' | 'count-batch' | 'ask' | 'select';
type BatchFailure = 'none' | 'error' | 'timeout';

interface IRequest {
  endpoint: string;
  type: RequestType;
}

function createStore(turtle: string): RdfStore {
  const store = RdfStore.createDefault();
  for (const quad of new Parser().parse(turtle)) {
    store.addQuad(quad);
  }
  return store;
}

function getRequestType(query: string): RequestType {
  const counts = query.match(/COUNT\(/gu)?.length ?? 0;
  if (counts > 0) {
    return counts > 1 ? 'count-batch' : 'count';
  }
  if (query.startsWith('ASK') || query.includes('EXISTS')) {
    return 'ask';
  }
  return 'select';
}

/**
 * Federated queries over SPARQL endpoints that fail batches of COUNT queries, but not single COUNT queries,
 * such as endpoints that evaluate the subqueries of a batch one after another, so that the batch times out.
 */
describe('System test: QuerySparql over SPARQL endpoints that fail batched COUNT queries', () => {
  const stores: Record<string, RdfStore> = {
    [PEOPLE_ENDPOINT]: createStore(PEOPLE),
    [PLACES_ENDPOINT]: createStore(PLACES),
  };
  let endpointEngine: QueryEngine;
  let expectedBindings: RDF.Bindings[];
  let expectedPlan: string;

  /**
   * Create a fetch function that exposes each store as a SPARQL endpoint.
   * @param failure How the endpoints fail batches of COUNT queries.
   * @param requests The array to which each query request is appended.
   */
  function createEndpointsFetch(failure: BatchFailure, requests: IRequest[]): typeof fetch {
    return async(input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : input);
      const endpoint = `${url.origin}${url.pathname}`;
      const query = url.searchParams.get('query') ??
        (init?.body ? new URLSearchParams(String(init.body)).get('query') : null);
      // Requests without a query are service description lookups
      if (!query) {
        return new Response('', { status: 200, headers: { 'content-type': 'text/turtle' }});
      }

      const type = getRequestType(query);
      requests.push({ endpoint, type });
      if (type === 'count-batch' && failure === 'error') {
        return new Response('Query timed out', { status: 500 });
      }
      if (type === 'count-batch' && failure === 'timeout') {
        // Never answer, until the request is aborted
        return new Promise((_, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        });
      }

      const { data } = await endpointEngine.resultToString(
        await endpointEngine.query(query, { sources: [ stores[endpoint] ]}),
        'application/sparql-results+json',
      );
      return new Response(
        await stringifyStream(data),
        { status: 200, headers: { 'content-type': 'application/sparql-results+json' }},
      );
    };
  }

  function createContext(failure: BatchFailure, requests: IRequest[]): QueryStringContext {
    return {
      sources: ENDPOINTS,
      fetch: createEndpointsFetch(failure, requests),
      // COUNT queries time out after the HTTP timeout at the latest
      httpTimeout: 1_000,
    };
  }

  beforeAll(async() => {
    endpointEngine = new QueryEngine();
    expectedBindings = await (await endpointEngine.queryBindings(QUERY, { sources: Object.values(stores) })).toArray();
    // The plan over endpoints that answer batches
    const { data } = await new QueryEngine().explain(QUERY, createContext('none', []), 'physical');
    expectedPlan = <string> data;
  });

  describe.each(<BatchFailure[]> [ 'error', 'timeout' ])('when batches fail with %s', (failure) => {
    let engine: QueryEngine;
    let requests: IRequest[];

    beforeEach(() => {
      // Each test needs a new engine, as sources are cached
      engine = new QueryEngine();
      requests = [];
    });

    function countRequests(type: RequestType): Record<string, number> {
      return Object.fromEntries(ENDPOINTS.map(endpoint => [
        endpoint,
        requests.filter(request => request.endpoint === endpoint && request.type === type).length,
      ]));
    }

    it('sends the COUNT queries of the batches on their own', async() => {
      expect(expectedBindings).toHaveLength(4);
      await expect((await engine.queryBindings(QUERY, createContext(failure, requests))).toArray())
        .resolves.toEqualBindingsArray([ ...expectedBindings ], true);

      expect(countRequests('count-batch')).toEqual({ [PEOPLE_ENDPOINT]: 1, [PLACES_ENDPOINT]: 1 });
      expect(countRequests('count')).toEqual({ [PEOPLE_ENDPOINT]: 3, [PLACES_ENDPOINT]: 3 });
      // As the single COUNT queries succeed, no ASK queries are needed
      expect(countRequests('ask')).toEqual({ [PEOPLE_ENDPOINT]: 0, [PLACES_ENDPOINT]: 0 });
    });

    it('orders joins as with endpoints that answer batches', async() => {
      const { data } = await engine.explain(QUERY, createContext(failure, requests), 'physical');
      expect(data).toBe(expectedPlan);
    });
  });
});
