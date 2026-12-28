import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QuerySourceRdfJs } from '@comunica/actor-query-source-identify-rdfjs';
import { ActorQuerySourceIdentify } from '@comunica/bus-query-source-identify';
import { KeysHttp, KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, ActionContextKey, Bus } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { HdtDocument } from 'hdt-js';
import { DataFactory } from 'rdf-data-factory';
import { ActorQuerySourceIdentifyHdt } from '../lib/ActorQuerySourceIdentifyHdt';
import '@comunica/utils-jest';

const DF = new DataFactory();
const mediatorMergeBindingsContext: any = {
  mediate: () => ({}),
};
const path = join(__dirname, 'assets', 'test.hdt');
const bytes = readFileSync(path);
const keySource = new ActionContextKey<string>('source');
const pattern = new AlgebraFactory(DF)
  .createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.defaultGraph());
const failure = 'actor requires a single query source with hdt type, or without type and ending in .hdt.';

describe('ActorQuerySourceIdentifyHdt', () => {
  let bus: any;
  let mediatorHttp: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    // Serves the test file with range requests, and nothing else
    mediatorHttp = {
      mediate: jest.fn(async({ input, init }: { input: string; init: RequestInit }) => {
        if (input !== 'http://example.org/test.hdt') {
          return new Response(null, { status: 404 });
        }
        const [ , start, end ] = /^bytes=(\d+)-(\d+)$/u.exec((<Record<string, string>> init.headers).range)!;
        return new Response(bytes.subarray(Number(start), Number(end) + 1), {
          status: 206,
          headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}` },
        });
      }),
    };
  });

  describe('The ActorQuerySourceIdentifyHdt module', () => {
    it('should be a ActorQuerySourceIdentifyHdt constructor', () => {
      expect(new ActorQuerySourceIdentifyHdt({ name: 'actor', bus, mediatorHttp, mediatorMergeBindingsContext }))
        .toBeInstanceOf(ActorQuerySourceIdentify);
    });
  });

  describe('An ActorQuerySourceIdentifyHdt instance', () => {
    let actor: ActorQuerySourceIdentifyHdt;
    let context: IActionContext;

    beforeEach(() => {
      actor = new ActorQuerySourceIdentifyHdt({ name: 'actor', bus, mediatorHttp, mediatorMergeBindingsContext });
      context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    });

    describe('test', () => {
      it('should test on an hdt source', async() => {
        await expect(actor.test({ querySourceUnidentified: { type: 'hdt', value: path }, context }))
          .resolves.toPassTestVoid();
      });

      it('should test on paths ending in .hdt without type', async() => {
        await expect(actor.test({ querySourceUnidentified: { value: path }, context }))
          .resolves.toPassTestVoid();
      });

      it('should test on URLs of which the path ends in .hdt without type', async() => {
        await expect(actor.test({ querySourceUnidentified: { value: 'https://example.org/data.HDT?a=b#c' }, context }))
          .resolves.toPassTestVoid();
      });

      it('should not test on sources without type not ending in .hdt', async() => {
        await expect(actor.test({ querySourceUnidentified: { value: 'data.ttl' }, context }))
          .resolves.toFailTest(failure);
      });

      it('should not test on URLs of which only the query ends in .hdt without type', async() => {
        await expect(actor.test({ querySourceUnidentified: { value: 'http://example.org/data?file=a.hdt' }, context }))
          .resolves.toFailTest(failure);
      });

      it('should not test on invalid URLs without type', async() => {
        await expect(actor.test({ querySourceUnidentified: { value: 'http://[a.hdt' }, context }))
          .resolves.toFailTest(failure);
      });

      it('should not test on sources without type and without string value', async() => {
        await expect(actor.test({ querySourceUnidentified: { value: <any> {}}, context }))
          .resolves.toFailTest(failure);
      });

      it('should not test on sources with another type ending in .hdt', async() => {
        await expect(actor.test({ querySourceUnidentified: { type: 'file', value: path }, context }))
          .resolves.toFailTest(failure);
      });

      it('should not test on hdt sources without string value', async() => {
        await expect(actor.test({ querySourceUnidentified: { type: 'hdt', value: <any> {}}, context }))
          .resolves.toFailTest('actor received an invalid hdt query source.');
      });
    });

    describe('run', () => {
      it('should open a local file as an RDF/JS source', async() => {
        const { querySource } = await actor.run({ querySourceUnidentified: { type: 'hdt', value: path }, context });
        expect(querySource.source).toBeInstanceOf(QuerySourceRdfJs);
        expect((<QuerySourceRdfJs> querySource.source).referenceValue).toBeInstanceOf(HdtDocument);
        expect(querySource.context).toEqual(new ActionContext());
        await expect((<QuerySourceRdfJs> querySource.source).queryBindings(
          pattern,
          context,
        ).toArray()).resolves.toHaveLength(5);
        expect(mediatorHttp.mediate).not.toHaveBeenCalled();
      });

      it('should keep the context of the source', async() => {
        const sourceContext = new ActionContext({ [keySource.name]: 'a' });
        const { querySource } = await actor.run({
          querySourceUnidentified: { type: 'hdt', value: path, context: sourceContext },
          context,
        });
        expect(querySource.context).toBe(sourceContext);
      });

      it('should open a remote file through the HTTP mediator', async() => {
        const signal = new AbortController().signal;
        const { querySource } = await actor.run({
          querySourceUnidentified: {
            type: 'hdt',
            value: 'http://example.org/test.hdt',
            context: new ActionContext({ [keySource.name]: 'a' }),
          },
          context: context.set(KeysHttp.httpAbortSignal, signal),
        });
        await expect((<QuerySourceRdfJs> querySource.source).queryBindings(
          pattern,
          context,
        ).toArray()).resolves.toHaveLength(5);
        expect(mediatorHttp.mediate).toHaveBeenCalledWith(expect.objectContaining({
          input: 'http://example.org/test.hdt',
          init: { headers: { range: expect.stringMatching(/^bytes=/u) }},
        }));
        // Requests use the context of the source, without the abort signal of the query that opened it
        for (const [{ context: requestContext }] of mediatorHttp.mediate.mock.calls) {
          expect(requestContext.get(keySource)).toBe('a');
          expect(requestContext.get(KeysInitQuery.dataFactory)).toBe(DF);
          expect(requestContext.has(KeysHttp.httpAbortSignal)).toBe(false);
        }
      });

      it('should open HTTPS URLs regardless of case through the HTTP mediator', async() => {
        await expect(actor.run({ querySourceUnidentified: { type: 'hdt', value: 'HTTPS://example.org/x.hdt' }, context }))
          .rejects.toThrow('HTTPS://example.org/x.hdt');
        expect(mediatorHttp.mediate).toHaveBeenCalledWith(expect.objectContaining({
          input: 'HTTPS://example.org/x.hdt',
        }));
      });
    });
  });

  describe('An ActorQuerySourceIdentifyHdt instance with the arguments of earlier versions', () => {
    let actor: ActorQuerySourceIdentifyHdt;
    let context: IActionContext;

    beforeEach(() => {
      actor = new ActorQuerySourceIdentifyHdt({
        name: 'actor',
        bus,
        mediatorMergeBindingsContext,
        httpInvalidator: <any> {},
        maxBufferSize: 128,
        pageSize: 8192,
      });
      context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
    });

    it('should open a local file', async() => {
      const { querySource } = await actor.run({ querySourceUnidentified: { type: 'hdt', value: path }, context });
      await expect((<QuerySourceRdfJs> querySource.source).queryBindings(pattern, context).toArray())
        .resolves.toHaveLength(5);
    });

    it('should open a remote file with the global fetch function', async() => {
      const fetch = jest.spyOn(globalThis, 'fetch')
        .mockImplementation((input, init) => mediatorHttp.mediate({ input, init }));
      try {
        const { querySource } = await actor.run({
          querySourceUnidentified: { type: 'hdt', value: 'http://example.org/test.hdt' },
          context,
        });
        await expect((<QuerySourceRdfJs> querySource.source).queryBindings(pattern, context).toArray())
          .resolves.toHaveLength(5);
        expect(fetch).toHaveBeenCalledWith('http://example.org/test.hdt', expect.anything());
      } finally {
        fetch.mockRestore();
      }
    });
  });
});
