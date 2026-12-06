import { QueryEngine } from '../lib/QueryEngine';
import { MockFederation } from './util-federation';

const ITEMS = 'http://items.example.org/sparql';
const LABELS = Array.from({ length: 10 }, (_, i) => `http://labels${i}.example.org/sparql`);
const ITEM_COUNT = 100;
const LABELS_PER_ENDPOINT = 700;

/**
 * Labels for some of the items, and for many other things.
 */
function labels(endpoint: number): string {
  const lines = [ '@prefix ex: <http://example.org/> .' ];
  for (let i = endpoint; i < ITEM_COUNT; i += LABELS.length) {
    lines.push(`ex:item${i} ex:label "Item ${i}" .`);
  }
  for (let i = 0; i < LABELS_PER_ENDPOINT; i++) {
    lines.push(`ex:other${endpoint}-${i} ex:label "Other ${i}" .`);
  }
  return lines.join('\n');
}

const QUERY = `PREFIX ex: <http://example.org/>
SELECT ?item ?label WHERE {
  ?item ex:type ex:Thing .
  ?item ex:label ?label .
}`;

/**
 * Bind joins send a request per block of bindings to each source they bind into,
 * which must be part of their cost, as requests to endpoints are not free.
 */
describe('System test: QuerySparql federation with request costs', () => {
  let engine: QueryEngine;

  beforeEach(() => {
    engine = new QueryEngine();
  });

  function createFederation(delay: number): MockFederation {
    return new MockFederation({
      [ITEMS]: `@prefix ex: <http://example.org/> .
        ${Array.from({ length: ITEM_COUNT }, (_, i) => `ex:item${i} ex:type ex:Thing .`).join('\n')}`,
      ...Object.fromEntries(LABELS.map((endpoint, i) => [ endpoint, labels(i) ])),
    }, async() => {
      await new Promise(resolve => setTimeout(resolve, delay));
      return undefined;
    });
  }

  async function labelQueries(federation: MockFederation): Promise<number[]> {
    const bindings = await (await engine.queryBindings(QUERY, {
      sources: federation.sources,
      fetch: federation.fetch,
    })).toArray();
    expect(bindings).toHaveLength(ITEM_COUNT);
    await federation.idle();
    return LABELS.map(endpoint => federation.queriesTo(endpoint)
      .filter(query => query.startsWith('SELECT ?item ?label')).length);
  }

  it('binds blocks of items into fast endpoints', async() => {
    // Four blocks of 25 items, to each endpoint
    await expect(labelQueries(createFederation(0))).resolves.toEqual(LABELS.map(() => 4));
  });

  it('does not bind blocks of items into slow endpoints', async() => {
    await expect(labelQueries(createFederation(500))).resolves.toEqual(LABELS.map(() => 1));
  }, 30_000);
});
