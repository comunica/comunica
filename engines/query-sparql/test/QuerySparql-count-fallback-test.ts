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
// Ten people living in five cities, of which two lie in ex:country1.
const PEOPLE = `${PREFIXES}${Array.from({ length: 10 }, (_, i) =>
  `ex:person${i} rdfs:label "Person ${i}" ; ex:livesIn ex:city${i % 5} .`).join('\n')}`;
const PLACES = `${PREFIXES}${Array.from({ length: 5 }, (_, i) =>
  `ex:city${i} rdfs:label "City ${i}" ; ex:country ex:country${i % 2} .`).join('\n')}`;

// The patterns are in the worst order: the first one is the least selective, and both endpoints have results for it.
const QUERY = `PREFIX ex: <http://example.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT * WHERE {
  ?person rdfs:label ?label .
  ?person ex:livesIn ?city .
  ?city ex:country ex:country1 .
}`;

type RequestType = 'count' | 'count-batch' | 'ask' | 'select';
type CountFailure = 'error' | 'timeout';

interface IRequest {
  endpoint: string;
  type: RequestType;
  query: string;
}

function createStore(turtle: string): RdfStore {
  const store = RdfStore.createDefault();
  for (const quad of new Parser().parse(turtle)) {
    store.addQuad(quad);
  }
  return store;
}

function getRequestType(query: string): RequestType {
  // Batched COUNT queries are sent as a single SELECT query with a COUNT per COUNT query
  const counts = query.split('COUNT(').length - 1;
  if (counts > 1) {
    return 'count-batch';
  }
  if (counts === 1) {
    return 'count';
  }
  // Batched ASK queries are sent as a SELECT query with an EXISTS per ASK query
  if (query.startsWith('ASK') || query.includes('EXISTS')) {
    return 'ask';
  }
  return 'select';
}

/**
 * Federated queries over SPARQL endpoints that fail COUNT queries, for instance as these time out on large datasets.
 * Sources must then be selected using ASK queries, and joins must be ordered without cardinalities.
 */
describe('System test: QuerySparql over SPARQL endpoints that fail COUNT queries', () => {
  const stores: Record<string, RdfStore> = {
    [PEOPLE_ENDPOINT]: createStore(PEOPLE),
    [PLACES_ENDPOINT]: createStore(PLACES),
  };
  let endpointEngine: QueryEngine;
  let expectedBindings: RDF.Bindings[];

  beforeAll(async() => {
    endpointEngine = new QueryEngine();
    // The results over the data of both endpoints, without involving any endpoints
    expectedBindings = await (await endpointEngine.queryBindings(QUERY, { sources: Object.values(stores) })).toArray();
  });

  /**
   * Create a fetch function that exposes each store as a SPARQL endpoint.
   * @param failingEndpoints The endpoints that fail COUNT queries.
   * @param failure How these endpoints fail COUNT queries.
   * @param requests The array to which each query request is appended.
   */
  function createEndpointsFetch(
    failingEndpoints: string[],
    failure: CountFailure,
    requests: IRequest[],
  ): typeof fetch {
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
      requests.push({ endpoint, type, query });
      if ((type === 'count' || type === 'count-batch') && failingEndpoints.includes(endpoint)) {
        if (failure === 'error') {
          return new Response('Query timed out', { status: 500 });
        }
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

  describe.each(<[string, string[], CountFailure][]> [
    [ 'all endpoints fail COUNT queries with an error', ENDPOINTS, 'error' ],
    [ 'all endpoints time out on COUNT queries', ENDPOINTS, 'timeout' ],
    // The other endpoint has cardinalities, but not for the most selective pattern
    [ 'only the endpoint of the most selective pattern fails COUNT queries', [ PLACES_ENDPOINT ], 'error' ],
  ])('when %s', (_, failingEndpoints, failure) => {
    let engine: QueryEngine;
    let requests: IRequest[];
    let context: QueryStringContext;

    beforeEach(() => {
      // Endpoints that failed COUNT queries are remembered by the engine, so each test needs a new one
      engine = new QueryEngine();
      requests = [];
      context = {
        sources: ENDPOINTS,
        fetch: createEndpointsFetch(failingEndpoints, failure, requests),
        // COUNT queries time out after the HTTP timeout at the latest
        ...failure === 'timeout' ? { httpTimeout: 1_000 } : {},
      };
    });

    function getQueries(endpoint: string, type: RequestType): string[] {
      return requests
        .filter(request => request.endpoint === endpoint && request.type === type)
        .map(request => request.query);
    }

    function countQueries(type: RequestType): Record<string, number> {
      return Object.fromEntries(ENDPOINTS.map(endpoint => [ endpoint, getQueries(endpoint, type).length ]));
    }

    // ASK queries are only needed where COUNT queries failed, and are sent in a single batch
    function expectedAskQueries(): Record<string, number> {
      return Object.fromEntries(ENDPOINTS.map(endpoint => [ endpoint, failingEndpoints.includes(endpoint) ? 1 : 0 ]));
    }

    async function queryBindings(): Promise<RDF.Bindings[]> {
      return (await engine.queryBindings(QUERY, context)).toArray();
    }

    it('falls back to ASK queries to select sources', async() => {
      // The reference results must not be trivially empty
      expect(expectedBindings).toHaveLength(4);
      await expect(queryBindings()).resolves.toEqualBindingsArray([ ...expectedBindings ], true);

      // The COUNT queries of all patterns are sent in a batch, and on their own where the batch failed
      expect(countQueries('count-batch')).toEqual({ [PEOPLE_ENDPOINT]: 1, [PLACES_ENDPOINT]: 1 });
      expect(countQueries('count')).toEqual(Object.fromEntries(ENDPOINTS
        .map(endpoint => [ endpoint, failingEndpoints.includes(endpoint) ? 3 : 0 ])));
      expect(countQueries('ask')).toEqual(expectedAskQueries());

      // Patterns are only sent to endpoints that have results for them
      expect(getQueries(PEOPLE_ENDPOINT, 'select').filter(query => query.includes('<http://example.org/country>')))
        .toEqual([]);
      expect(getQueries(PLACES_ENDPOINT, 'select').filter(query => query.includes('<http://example.org/livesIn>')))
        .toEqual([]);
    });

    it('stops sending COUNT queries to the endpoints that failed them', async() => {
      await queryBindings();
      requests.splice(0);

      await expect(queryBindings()).resolves.toEqualBindingsArray([ ...expectedBindings ], true);
      expect(ENDPOINTS.filter(endpoint =>
        getQueries(endpoint, 'count').length + getQueries(endpoint, 'count-batch').length > 0))
        .toEqual(ENDPOINTS.filter(endpoint => !failingEndpoints.includes(endpoint)));
      expect(countQueries('ask')).toEqual(expectedAskQueries());
    });

    // Only the pattern with a bound object is sent without bindings.
    // The other patterns are bound to the results of the patterns before them, so nothing is scanned in full.
    it('orders joins by the selectivity of their patterns', async() => {
      const { data } = await engine.explain(QUERY, context, 'physical');
      expect(data).toBe(`project (city,label,person)
  join
    join-inner(bind-source) bindIndex:2 srcQuery:0
      pattern (?person http://example.org/livesIn ?city) src:0
      pattern (?city http://example.org/country http://example.org/country1) src:1 srcQuery:1
      join-inner(bind-source) bindIndex:0 srcQuery:2
        union
          pattern (?person http://www.w3.org/2000/01/rdf-schema#label ?label) src:0
          pattern (?person http://www.w3.org/2000/01/rdf-schema#label ?label) src:1

sources:
  0: QuerySourceHypermedia(http://people.example.org/sparql)(SkolemID:0)
  1: QuerySourceHypermedia(http://places.example.org/sparql)(SkolemID:1)

source queries:
  0: SELECT ?city ?person WHERE { VALUES ?city { <http://example.org/city1> <http://example.org/city3> } ?person <http://example.org/livesIn> ?city . }
  1: SELECT ?city WHERE { ?city <http://example.org/country> <http://example.org/country1> . }
  2: SELECT ?person ?label WHERE { VALUES ?person { <http://example.org/person1> <http://example.org/person6> <http://example.org/person3> <http://example.org/person8> } ?person <http://www.w3.org/2000/01/rdf-schema#label> ?label . }`);
    });
  });
});
