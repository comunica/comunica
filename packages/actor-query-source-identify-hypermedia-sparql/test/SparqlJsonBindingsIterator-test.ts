import { PassThrough, Readable } from 'node:stream';
import type { SparqlJsonSolution } from '../lib/SparqlJsonBindingsIterator';
import { SparqlJsonBindingsIterator } from '../lib/SparqlJsonBindingsIterator';

describe('SparqlJsonBindingsIterator', () => {
  let onAbort: jest.Mock;

  function iterate(stream: NodeJS.ReadableStream): SparqlJsonBindingsIterator<SparqlJsonSolution> {
    return new SparqlJsonBindingsIterator(stream, {
      map: solution => solution,
      isValidVersion: version => version === '1.2',
      onAbort,
    });
  }

  function parse(...chunks: (string | Uint8Array)[]): Promise<SparqlJsonSolution[]> {
    return iterate(Readable.from(chunks)).toArray();
  }

  function document(bindings: SparqlJsonSolution[], version?: string): string {
    return JSON.stringify({ head: { vars: [ 'a' ], version }, results: { bindings }});
  }

  function literal(value: string): any {
    return { type: 'literal', value };
  }

  const triple = { type: 'triple', value: { subject: literal('s'), predicate: literal('p'), object: literal('o') }};
  const solutions = [
    { a: literal('1'), b: literal('2') },
    {},
    { a: literal('}},{"a"'), b: literal('\\') },
    { a: literal('\\"}}'), b: literal('é漢😀\uFEFF') },
    { a: triple, b: literal(']}}') },
    {},
  ];

  beforeEach(() => {
    onAbort = jest.fn();
  });

  it('parses a document without solutions', async() => {
    await expect(parse(document([]))).resolves.toEqual([]);
    expect(onAbort).not.toHaveBeenCalled();
  });

  it('parses an empty response', async() => {
    await expect(parse()).resolves.toEqual([]);
    await expect(parse(' \n')).resolves.toEqual([]);
  });

  it('parses a document without results', async() => {
    await expect(parse('{ "head": {}, "boolean": true }')).resolves.toEqual([]);
    await expect(parse('null')).resolves.toEqual([]);
  });

  it.each([ undefined, 2 ])('parses solutions in a single chunk with indentation %s', async(indent) => {
    await expect(parse(JSON.stringify(JSON.parse(document(solutions)), null, indent))).resolves.toEqual(solutions);
    expect(onAbort).not.toHaveBeenCalled();
  });

  it.each([ 1, 2, 3, 7, 50 ])('parses solutions in chunks of %s bytes', async(size) => {
    const bytes = Buffer.from(document(solutions));
    const chunks = Array.from(
      { length: Math.ceil(bytes.length / size) },
      (_, index) => bytes.subarray(index * size, (index + 1) * size),
    );
    await expect(parse(...chunks)).resolves.toEqual(solutions);
  });

  it('parses solutions followed by other fields', async() => {
    await expect(parse(`{"results":{"bindings":[{"a":{"value":"1"}},{}],"x":{"y":{}}},"head":{},"z":[{"a":{}}]}`))
      .resolves.toEqual([{ a: { value: '1' }}, {}]);
  });

  it('ignores bindings outside of the results', async() => {
    await expect(parse('{"head":{"bindings":[1],"x":{"bindings":[2]}},"results":{"bindings":[{}]}}'))
      .resolves.toEqual([{}]);
  });

  it('emits solutions before the response has ended', async() => {
    const stream = new PassThrough();
    const iterator = iterate(stream);
    const first = new Promise(resolve => iterator.once('data', resolve));
    stream.write('{"head":{},"results":{"bindings":[{"a":{"value":"1"}},{"a":');
    await expect(first).resolves.toEqual({ a: { value: '1' }});
    stream.end('{"value":"2"}}]}}');
    await expect(iterator.toArray()).resolves.toEqual([{ a: { value: '2' }}]);
  });

  it('ends once the response ends after all solutions were read', async() => {
    const stream = new PassThrough();
    const iterator = iterate(stream);
    const read = new Promise(resolve => iterator.once('data', resolve));
    const ended = new Promise<void>(resolve => iterator.once('end', resolve));
    stream.write('{"results":{"bindings":[{}]}}');
    await read;
    stream.end();
    await ended;
    expect(iterator.read()).toBeNull();
    expect(onAbort).not.toHaveBeenCalled();
  });

  it.each([
    [ 'before the solutions', '{"head":{"vars":["a"' ],
    [ 'within a solution', '{"head":{},"results":{"bindings":[{},{"a":{"value":"' ],
    [ 'after a solution', '{"head":{},"results":{"bindings":[{}' ],
    [ 'after the solutions', '{"head":{},"results":{"bindings":[{}]' ],
  ])('errors if the response ends %s', async(_, text) => {
    await expect(parse(text)).rejects.toThrow(SyntaxError);
    await expect(parse(`${text}An internal server error occurred.\n`)).rejects.toThrow(SyntaxError);
  });

  it('errors on invalid solutions', async() => {
    await expect(parse('{"results":{"bindings":[{"a":}},{}]}}')).rejects.toThrow(SyntaxError);
  });

  it('errors on responses that are not JSON', async() => {
    await expect(parse('<html></html>')).rejects.toThrow(SyntaxError);
  });

  it('forwards errors of the response', async() => {
    const stream = new PassThrough();
    const result = iterate(stream).toArray();
    stream.destroy(new Error('connection lost'));
    await expect(result).rejects.toThrow('connection lost');
  });

  it('forwards errors of the mapping', async() => {
    await expect(new SparqlJsonBindingsIterator(Readable.from([ document([{}]) ]), {
      map() {
        throw new Error('invalid solution');
      },
      isValidVersion: () => true,
      onAbort,
    }).toArray()).rejects.toThrow('invalid solution');
  });

  it('accepts supported versions', async() => {
    await expect(parse(document([{}], '1.2'))).resolves.toEqual([{}]);
  });

  it('errors on unsupported versions', async() => {
    const error = 'Detected unsupported version: 9';
    await expect(parse(document([{}], '9'))).rejects.toThrow(error);
    await expect(parse('{"results":{"bindings":[{}]},"head":{"version":"9"}}')).rejects.toThrow(error);
    await expect(parse('{"head":{"version":"9"}}')).rejects.toThrow(error);
  });

  it('aborts if it is destroyed before the response has ended, and ignores the remaining response', async() => {
    const stream = new PassThrough();
    const iterator = iterate(stream);
    const errors = jest.fn();
    iterator.on('error', errors);
    stream.write('{"results":{"bindings":[{},');
    await new Promise(resolve => setImmediate(resolve));
    expect(iterator.read()).toEqual({});
    iterator.destroy();
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(iterator.read()).toBeNull();

    stream.write('{}');
    await new Promise(resolve => setImmediate(resolve));
    expect(iterator.readable).toBe(false);
    stream.destroy(new Error('aborted'));
    await new Promise(resolve => setImmediate(resolve));
    expect(errors).not.toHaveBeenCalled();
  });

  it('does not abort if it is destroyed after the response has ended', async() => {
    const iterator = iterate(Readable.from([ document([{}, {}]) ]));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(iterator.read()).toEqual({});
    iterator.destroy();
    expect(onAbort).not.toHaveBeenCalled();
  });
});
