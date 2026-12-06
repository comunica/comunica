import { QueryEngine } from '../lib/QueryEngine';
import { MockFederation } from './util-federation';

const B = 'http://b.example.org/sparql';
const C = 'http://c.example.org/sparql';

/**
 * Regression test for blank nodes that are bound into queries to SPARQL endpoints.
 * A blank node in a SPARQL query is a variable, so such a query matched any value instead of the bound blank node.
 */
describe('System test: QuerySparql federation with bound blank nodes', () => {
  let engine: QueryEngine;
  let federation: MockFederation;

  beforeEach(() => {
    engine = new QueryEngine();
    federation = new MockFederation({
      // The role of person 1 has no item, but the role of person 2 has one.
      [B]: `@prefix ex: <http://example.org/> .
        _:role0 ex:person ex:person1 .
        _:role1 ex:person ex:person2 .
        ex:item1 ex:role _:role1 .`,
      [C]: `@prefix ex: <http://example.org/> .
        ex:role10 ex:person ex:person1 .
        ex:item10 ex:role ex:role10 .`,
    });
  });

  afterEach(async() => {
    await federation.idle();
  });

  it('does not match a bound blank node as a variable', async() => {
    const bindings = await (await engine.queryBindings(`
      PREFIX ex: <http://example.org/>
      SELECT ?role WHERE {
        ?role ex:person ex:person1 .
        FILTER EXISTS { ?item ex:role ?role }
      }`, { sources: federation.sources, fetch: federation.fetch })).toArray();

    expect(bindings.map(binding => binding.get('role')!.value)).toEqual([ 'http://example.org/role10' ]);
    for (const query of federation.queriesTo(B)) {
      expect(query).not.toMatch(/_:/u);
    }
  });
});
