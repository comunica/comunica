import { QueryEngine } from '../lib/QueryEngine';
import { MockFederation } from './util-federation';

const A = 'http://a.example.org/sparql';
const B = 'http://b.example.org/sparql';

/**
 * Regression test for requests that fail after the stream of their results was destroyed,
 * such as after another request of the query failed.
 * Their errors were emitted without listeners, which crashed the process.
 */
describe('System test: QuerySparql federation with endpoints that fail every query', () => {
  it('rejects the query without emitting errors of later failures', async() => {
    const federation = new MockFederation({
      [A]: `@prefix ex: <http://example.org/> . ex:s1 ex:p ex:o1 .`,
      [B]: `@prefix ex: <http://example.org/> . ex:o1 ex:q "one" .`,
    }, (request) => {
      if (request.query) {
        return new Response('Not found', { status: 404 });
      }
    });
    await expect(new QueryEngine().queryBindings('PREFIX ex: <http://example.org/> SELECT * WHERE { ?s ex:p ?o . ?o ex:q ?v }', {
      sources: federation.sources,
      fetch: federation.fetch,
    }).then(stream => stream.toArray())).rejects.toThrow('HTTP status 404');
    // Let the later failures happen within the test
    await new Promise(resolve => setTimeout(resolve, 200));
    await federation.idle();
  });
});
