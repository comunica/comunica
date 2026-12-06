import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { Agent as HttpAgent, createServer } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import type { AddressInfo } from 'node:net';
import * as zlib from 'node:zlib';
import type { ActorHttpInvalidateListenable, IInvalidateListener } from '@comunica/bus-http-invalidate';
import { KeysHttp } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import CacheHandler from 'undici/types/cache-interceptor';
import { FetchInitPreprocessor } from '../lib/FetchInitPreprocessor';
import type { IFetchInitPreprocessor } from '../lib/IFetchInitPreprocessor';

import CacheStore = CacheHandler.CacheStore;

describe('FetchInitPreprocessor', () => {
  let httpInvalidator: ActorHttpInvalidateListenable;
  let httpInvalidatorListener: IInvalidateListener;
  let preprocessor: IFetchInitPreprocessor;
  let originalController: any;
  let defaultHeaders: Headers;
  let context: IActionContext;

  beforeEach(() => {
    httpInvalidator = <any>{
      addInvalidateListener: (listener: IInvalidateListener) => httpInvalidatorListener = listener,
    };
    preprocessor = new FetchInitPreprocessor({
      name: 'abc',
      bus: <any> undefined,
      cacheMaxSize: 104857600,
      cacheMaxCount: 1000,
      cacheMaxEntrySize: 5242880,
      agentOptions: {},
      httpInvalidator,
    });
    originalController = globalThis.AbortController;
    defaultHeaders = new Headers({ 'accept-encoding': 'br,gzip,deflate' });
    context = new ActionContext();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    jest.resetAllMocks();
    globalThis.AbortController = originalController;
  });

  describe('handle', () => {
    it('should handle init without body', async() => {
      await expect(preprocessor.handle({}, context)).resolves.toStrictEqual({
        agent: expect.any(Function),
        dispatcher: undefined,
        headers: defaultHeaders,
        keepalive: true,
      });
    });

    it('should handle init with body', async() => {
      const body = new ReadableStream({
        async pull(controller) {
          controller.enqueue('abc');
          controller.close();
        },
      });
      await expect(preprocessor.handle({ body }, context)).resolves.toStrictEqual({
        agent: expect.any(Function),
        dispatcher: undefined,
        body: expect.any(ReadableStream),
        duplex: 'half',
        headers: defaultHeaders,
        keepalive: false,
      });
    });

    it('should not modify existing Accept-Encoding header', async() => {
      const customHeaders = new Headers({ 'accept-encoding': 'br' });
      await expect(preprocessor.handle({ headers: customHeaders }, context)).resolves.toStrictEqual({
        agent: expect.any(Function),
        dispatcher: undefined,
        headers: customHeaders,
        keepalive: true,
      });
    });

    it('should provide agents for http and https', async() => {
      expect((<any>preprocessor).agent(new URL('http://example.org/'))).toBeInstanceOf(HttpAgent);
      expect((<any>preprocessor).agent(new URL('https://example.org/'))).toBeInstanceOf(HttpsAgent);
    });

    it('should include a dispatcher when caching is enabled', async() => {
      await expect(preprocessor.handle({}, context.set(KeysHttp.httpCache, true))).resolves.toEqual({
        agent: expect.any(Function),
        dispatcher: expect.anything(),
        headers: defaultHeaders,
        keepalive: true,
      });
    });

    it('allows cache invalidation by URL', async() => {
      const cache = <CacheStore> (<any> preprocessor).cache;
      const ws = cache.createWriteStream(
        {
          origin: 'http://localhost:8080',
          path: '/a.html',
          method: 'GET',
        },
        {
          statusCode: 200,
          statusMessage: 'MSG',
          headers: {},
          cachedAt: 0,
          staleAt: 1000,
          deleteAt: 1000,
        },
      )!;
      ws.write('abc');
      ws.end();
      expect((<any> cache).size).toBe(3);
      httpInvalidatorListener({ url: 'http://otherhost:8080/a.html', context });
      expect((<any> cache).size).toBe(3);
      httpInvalidatorListener({ url: '/path/to/file.hdt', context });
      expect((<any> cache).size).toBe(3);
      httpInvalidatorListener({ url: 'http://localhost:8080/a.html', context });
      expect((<any> cache).size).toBe(0);
    });

    it('allows full cache invalidation', async() => {
      const cache = <CacheStore> (<any> preprocessor).cache;
      const ws = cache.createWriteStream(
        {
          origin: 'http://localhost:8080',
          path: '/a.html',
          method: 'GET',
        },
        {
          statusCode: 200,
          statusMessage: 'MSG',
          headers: {},
          cachedAt: 0,
          staleAt: 1000,
          deleteAt: 1000,
        },
      )!;
      ws.write('abc');
      ws.end();
      expect((<any> cache).size).toBe(3);
      httpInvalidatorListener({ context });
      expect((<any> preprocessor).cache.size).toBe(0);
    });
  });

  describe('fetch', () => {
    let server: Server;
    let base: string;
    let requests: { method: string; url: string; headers: Record<string, any>; body: string }[];
    let fetcher: FetchInitPreprocessor;

    function respond(req: IncomingMessage, res: ServerResponse): void {
      const path = req.url!;
      if (path === '/redirect') {
        res.writeHead(302, { location: '/plain' }).end('moved');
      } else if (path === '/see-other') {
        res.writeHead(303, { location: '/echo' }).end();
      } else if (path === '/no-content') {
        res.writeHead(204).end();
      } else if (path.startsWith('/encoded/')) {
        const codings = decodeURIComponent(path.slice('/encoded/'.length));
        let body = Buffer.from('abc');
        for (const coding of codings.toLowerCase().split(',').map(value => value.trim())) {
          body = coding === 'gzip' ?
            zlib.gzipSync(body) :
            coding === 'deflate' ?
              zlib.deflateSync(body) :
              coding === 'br' ?
                zlib.brotliCompressSync(body) :
                body;
        }
        res.writeHead(200, { 'content-encoding': codings }).end(body);
      } else if (path === '/cached') {
        res.writeHead(200, { 'cache-control': 'max-age=60' }).end(`${requests.length}`);
      } else if (path === '/echo') {
        res.writeHead(201, 'Echoed', { 'set-cookie': [ 'a=1', 'b=2' ], 'content-type': 'text/plain' })
          .end(`${req.method} ${requests.at(-1)!.body}`);
      } else {
        res.writeHead(200, { 'content-type': 'text/plain' }).end('plain');
      }
    }

    beforeAll(async() => {
      server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => {
          requests.push({
            method: req.method!,
            url: req.url!,
            headers: req.headers,
            body: Buffer.concat(chunks).toString(),
          });
          respond(req, res);
        });
      });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      base = `http://127.0.0.1:${(<AddressInfo> server.address()).port}`;
    });

    beforeEach(() => {
      requests = [];
      fetcher = <FetchInitPreprocessor> preprocessor;
    });

    afterAll(async() => {
      await new Promise(resolve => server.close(resolve));
    });

    it('should return a response', async() => {
      const response = await fetcher.fetch(`${base}/plain`);
      expect(response.status).toBe(200);
      expect(response.url).toBe(`${base}/plain`);
      expect(response.redirected).toBe(false);
      expect(response.headers.get('content-type')).toBe('text/plain');
      await expect(response.text()).resolves.toBe('plain');
      expect(requests).toMatchObject([{ method: 'GET', url: '/plain' }]);
    });

    it('should accept a URL object', async() => {
      const response = await fetcher.fetch(new URL(`${base}/plain`));
      expect(response.url).toBe(`${base}/plain`);
      await expect(response.text()).resolves.toBe('plain');
    });

    it('should send headers and a string body', async() => {
      const response = await fetcher.fetch(`${base}/echo`, {
        method: 'post',
        headers: new Headers({ accept: 'text/plain' }),
        body: 'abc',
      });
      expect(response.status).toBe(201);
      expect(response.statusText).toBe('Echoed');
      expect(response.headers.getSetCookie()).toEqual([ 'a=1', 'b=2' ]);
      await expect(response.text()).resolves.toBe('POST abc');
      expect(requests[0].headers).toMatchObject({ accept: 'text/plain', 'content-type': 'text/plain;charset=UTF-8' });
    });

    it('should send a form body', async() => {
      const response = await fetcher.fetch(`${base}/echo`, {
        method: 'POST',
        body: new URLSearchParams({ query: 'a b' }),
      });
      await expect(response.text()).resolves.toBe('POST query=a+b');
      expect(requests[0].headers['content-type']).toBe('application/x-www-form-urlencoded;charset=UTF-8');
    });

    it('should keep a given content type', async() => {
      await (await fetcher.fetch(`${base}/echo`, {
        method: 'POST',
        headers: { 'content-type': 'application/sparql-query' },
        body: 'ASK {}',
      })).text();
      expect(requests[0].headers['content-type']).toBe('application/sparql-query');
    });

    it('should follow redirects', async() => {
      const response = await fetcher.fetch(`${base}/redirect`);
      expect(response.url).toBe(`${base}/plain`);
      expect(response.redirected).toBe(true);
      await expect(response.text()).resolves.toBe('plain');
    });

    it('should follow a see other redirect with GET', async() => {
      const response = await fetcher.fetch(`${base}/see-other`, { method: 'POST', body: 'abc' });
      await expect(response.text()).resolves.toBe('GET ');
    });

    it('should not return a body for responses without content', async() => {
      const response = await fetcher.fetch(`${base}/no-content`);
      expect(response.status).toBe(204);
      expect(response.body).toBeNull();
    });

    it('should not return a body for HEAD requests', async() => {
      const response = await fetcher.fetch(`${base}/plain`, { method: 'HEAD' });
      expect(response.status).toBe(200);
      expect(response.body).toBeNull();
    });

    it('should ignore errors of discarded bodies', async() => {
      const { Readable: BodyReadable } = require('undici/lib/api/readable');
      jest.spyOn(BodyReadable.prototype, 'dump').mockRejectedValueOnce(new Error('dump error'));
      const response = await fetcher.fetch(`${base}/no-content`);
      expect(response.body).toBeNull();
    });

    it.each([
      'gzip',
      'x-gzip',
      'deflate',
      'br',
      'gzip, br',
      'GZIP',
    ])('should decode a body with content encoding %s', async(codings) => {
      const response = await fetcher.fetch(`${base}/encoded/${encodeURIComponent(codings.replace('x-', ''))}`);
      await expect(response.text()).resolves.toBe('abc');
    });

    it('should pass bodies with an unknown content encoding as-is', async() => {
      const response = await fetcher.fetch(`${base}/encoded/unknown`);
      await expect(response.text()).resolves.toBe('abc');
    });

    it('should emit errors of invalid encoded bodies', async() => {
      jest.spyOn(FetchInitPreprocessor, 'createDecoders').mockReturnValueOnce([ zlib.createGunzip() ]);
      const response = await fetcher.fetch(`${base}/plain`);
      await expect(response.text()).rejects.toMatchObject({ code: 'Z_DATA_ERROR' });
    });

    it('should not decode too many content encodings', () => {
      expect(() => FetchInitPreprocessor.createDecoders('gzip,gzip,gzip,gzip,gzip,gzip'))
        .toThrow('too many content-encodings in response: 6, maximum allowed is 5');
      expect(FetchInitPreprocessor.createDecoders(null)).toEqual([]);
    });

    it('should throw a fetch error if the request fails', async() => {
      await expect(fetcher.fetch('http://127.0.0.1:1/')).rejects.toThrow(new TypeError('fetch failed'));
    });

    it('should throw the abort reason if the request is aborted', async() => {
      const controller = new AbortController();
      const reason = new Error('aborted');
      controller.abort(reason);
      await expect(fetcher.fetch(`${base}/plain`, { signal: controller.signal })).rejects.toBe(reason);
    });

    it('should use the cache dispatcher', async() => {
      const init = await preprocessor.handle({}, context.set(KeysHttp.httpCache, true));
      await expect((await fetcher.fetch(`${base}/cached`, init)).text()).resolves.toBe('1');
      const response = await fetcher.fetch(`${base}/cached`, init);
      expect(response.headers.get('x-comunica-cache')).toBe('HIT');
      await expect(response.text()).resolves.toBe('1');
    });

    it('should use another dispatcher', async() => {
      const dispatcher = new Agent();
      const dispatch = jest.spyOn(dispatcher, 'dispatch');
      await (await fetcher.fetch(`${base}/redirect`, <any> { dispatcher })).text();
      expect(dispatch).toHaveBeenCalledTimes(2);
      await dispatcher.close();
    });

    it('should use the current global dispatcher', async() => {
      const original = getGlobalDispatcher();
      const dispatcher = new Agent();
      const dispatch = jest.spyOn(dispatcher, 'dispatch');
      try {
        await (await fetcher.fetch(`${base}/plain`)).text();
        await (await fetcher.fetch(`${base}/plain`)).text();
        setGlobalDispatcher(dispatcher);
        await (await fetcher.fetch(`${base}/plain`)).text();
        expect(dispatch).toHaveBeenCalledTimes(1);
      } finally {
        setGlobalDispatcher(original);
        await dispatcher.close();
      }
    });

    it('should use a replaced global fetch', async() => {
      const response = new Response('mocked');
      const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response);
      await expect(fetcher.fetch(`${base}/plain`)).resolves.toBe(response);
      expect(spy).toHaveBeenCalledWith(`${base}/plain`, {});
      expect(requests).toHaveLength(0);
    });

    it.each([
      [ 'a request object', () => [ new Request(`${base}/plain`) ] ],
      [ 'a manual redirect', () => [ `${base}/redirect`, { redirect: 'manual' }] ],
      [ 'a stream body', () => [ `${base}/echo`, {
        method: 'POST',
        body: new ReadableStream({ start: controller => controller.close() }),
        duplex: 'half',
      }] ],
    ])('should use fetch for %s', async(_, args) => {
      const spy = jest.spyOn(require('undici'), 'request');
      const [ input, init ] = <[any, any]> args();
      const response = await fetcher.fetch(input, init);
      await response.text();
      expect(spy).not.toHaveBeenCalled();
      expect(requests).toHaveLength(1);
      expect(response.redirected).toBe(false);
    });
  });
});
