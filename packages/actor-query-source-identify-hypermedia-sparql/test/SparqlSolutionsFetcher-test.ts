import { PassThrough, Readable } from 'node:stream';
import { DataFactory } from 'rdf-data-factory';
import { SparqlSolutionsFetcher } from '../lib/SparqlSolutionsFetcher';
import 'jest-rdf';

const DF = new DataFactory();

describe('SparqlSolutionsFetcher', () => {
  const xmlHead = '<?xml version="1.0"?><sparql xmlns="http://www.w3.org/2005/sparql-results#">' +
    '<head><variable name="a"/><variable name="b"/></head><results>';
  let fetcher: SparqlSolutionsFetcher;
  let onAbort: jest.Mock;

  function fetchSolutions(contentType: string, body: NodeJS.ReadableStream): any {
    return fetcher.fetchSolutions(
      'http://example.org/sparql',
      'SELECT * WHERE { ?s ?p ?o }',
      { fetch: async() => <any> { ok: true, status: 200, headers: new Headers({ 'Content-Type': contentType }), body }},
      getTerm => [ getTerm('a'), getTerm('b') ],
      onAbort,
    );
  }

  beforeEach(() => {
    fetcher = new SparqlSolutionsFetcher({ prefixVariableQuestionMark: true, dataFactory: DF });
    onAbort = jest.fn();
  });

  it('converts solutions of JSON responses', async() => {
    const solutions = await fetchSolutions('application/sparql-results+json', Readable.from([
      '{"head":{},"results":{"bindings":[{"a":{"type":"uri","value":"ex:a"}},{"b":{"type":"literal","value":"b"}}]}}',
    ]));
    await expect(solutions.toArray()).resolves.toEqual([
      [ DF.namedNode('ex:a'), undefined ],
      [ undefined, DF.literal('b') ],
    ]);
    expect(onAbort).not.toHaveBeenCalled();
  });

  it('rejects on JSON responses with an unsupported version as media type parameter', async() => {
    const body = new PassThrough();
    await expect(fetchSolutions('application/sparql-results+json; version=9', body))
      .rejects.toThrow('Detected unsupported version as media type parameter: 9');
    expect(body.destroyed).toBe(true);
  });

  it('converts solutions of XML responses', async() => {
    const solutions = await fetchSolutions('application/sparql-results+xml', Readable.from([
      `${xmlHead}<result><binding name="a"><uri>ex:a</uri></binding></result>` +
      `<result><binding name="b"><literal>b</literal></binding></result></results></sparql>`,
    ]));
    await expect(solutions.toArray()).resolves.toEqual([
      [ DF.namedNode('ex:a'), undefined ],
      [ undefined, DF.literal('b') ],
    ]);
    expect(onAbort).not.toHaveBeenCalled();
  });

  it('aborts XML responses that are not read until the end', async() => {
    const body = new PassThrough();
    const solutions = await fetchSolutions('application/sparql-results+xml', body);
    const errors = jest.fn();
    solutions.on('error', errors);
    const first = new Promise(resolve => solutions.once('data', resolve));
    body.write(`${xmlHead}<result><binding name="a"><uri>ex:a</uri></binding></result>`);
    await expect(first).resolves.toEqual([ DF.namedNode('ex:a'), undefined ]);
    solutions.destroy();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(onAbort).toHaveBeenCalledTimes(1);
    body.destroy(new Error('aborted'));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(errors).not.toHaveBeenCalled();
  });

  it('rejects on unknown content types', async() => {
    const body = new PassThrough();
    await expect(fetchSolutions('text/html', body))
      .rejects.toThrow('Unknown SPARQL results content type: text/html');
    expect(body.destroyed).toBe(true);
  });
});
