import { Parser, Store } from 'n3';
import { QueryEngine } from '../lib/QueryEngine';

const DATA = `
@prefix ex: <http://example.org/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
ex:alice foaf:name "Alice" ; foaf:mbox <mailto:alice@example.org> .
ex:bob foaf:name "Bob" .
ex:carol foaf:name "Carol" ; foaf:mbox <mailto:carol@example.org> .
ex:list ex:contact <mailto:alice@example.org>, <mailto:dave@example.org> .
`;

const PREFIXES = `PREFIX ex: <http://example.org/> PREFIX foaf: <http://xmlns.com/foaf/0.1/> `;

function createStore(): any {
  const store = new Store();
  store.addQuads(new Parser().parse(DATA));
  return store;
}

/**
 * The physical inner join a query is evaluated with, and the mailboxes of its solutions.
 */
async function evaluate(query: string): Promise<{ join: string | undefined; mailboxes: string[] }> {
  const engine = new QueryEngine();
  const { data } = await engine.explain(query, { sources: [ createStore() ]}, 'physical');
  const bindings = await (await engine.queryBindings(query, { sources: [ createStore() ]})).toArray();
  return {
    join: /join-inner\(([^)]+)\)/u.exec(<string> data)?.[1],
    mailboxes: bindings.map(binding => binding.get('m')!.value).sort(),
  };
}

describe('System test: QuerySparql with variables tightened statically', () => {
  it('joins on a variable an OPTIONAL leaves possibly unbound with a join handling unbound values', async() => {
    await expect(evaluate(`${PREFIXES}SELECT * WHERE {
      { ?p foaf:name ?n OPTIONAL { ?p foaf:mbox ?m } }
      ex:list ex:contact ?m
    }`)).resolves.toEqual({
      join: 'hash-undef',
      mailboxes: [
        'mailto:alice@example.org',
        'mailto:alice@example.org',
        'mailto:dave@example.org',
      ],
    });
  });

  it('joins on a variable a filter requires bound with a join for bound values only', async() => {
    await expect(evaluate(`${PREFIXES}SELECT * WHERE {
      { ?p foaf:name ?n OPTIONAL { ?p foaf:mbox ?m } FILTER(BOUND(?m)) }
      ex:list ex:contact ?m
    }`)).resolves.toEqual({ join: 'hash-def', mailboxes: [ 'mailto:alice@example.org' ]});
  });

  it('joins on a variable a filter requires to be an IRI with a join for bound values only', async() => {
    await expect(evaluate(`${PREFIXES}SELECT * WHERE {
      { ?p foaf:name ?n OPTIONAL { ?p foaf:mbox ?m } FILTER(isIRI(?m)) }
      ex:list ex:contact ?m
    }`)).resolves.toEqual({ join: 'hash-def', mailboxes: [ 'mailto:alice@example.org' ]});
  });
});
