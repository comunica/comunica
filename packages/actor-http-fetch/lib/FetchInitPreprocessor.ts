/* eslint-disable import/no-nodejs-modules */
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream';
import * as zlib from 'node:zlib';
import type { IActionHttpInvalidate } from '@comunica/bus-http-invalidate';
import { KeysHttp } from '@comunica/context-entries';
import type { IActionContext } from '@comunica/types';
import type { Dispatcher } from 'undici';
import { Agent, getGlobalDispatcher, interceptors, request } from 'undici';

/* eslint-enable import/no-nodejs-modules */
import CacheHandler from 'undici/types/cache-interceptor';
import type { IActorHttpFetchArgs } from './ActorHttpFetch';
import type { IFetchInitPreprocessor } from './IFetchInitPreprocessor';
import { MetadataWrappingCacheStore } from './MetadataWrappingCacheStore';
import CacheStore = CacheHandler.CacheStore;

// eslint-disable-next-line ts/no-require-imports,ts/no-var-requires
const cacheStores = require('undici').cacheStores;
// TODO: the require above can be replaced with import when undici updates.

// A replaced global fetch, such as a mock, must still receive all requests.
const originalFetch = globalThis.fetch;

/**
 * Overrides the HTTP agent to perform better in Node.js.
 */
export class FetchInitPreprocessor implements IFetchInitPreprocessor {
  /**
   * The maximum number of redirects that are followed, as in fetch.
   */
  public static readonly MAX_REDIRECTIONS = 20;
  /**
   * Status codes of responses that have no body.
   */
  public static readonly NULL_BODY_STATUSES = new Set([ 101, 103, 204, 205, 304 ]);

  private readonly agent: (url: URL) => HttpAgent;
  private dispatcher!: Dispatcher;
  private redirectingDispatcher!: Dispatcher;
  private globalDispatcher?: Dispatcher;
  private redirectingGlobalDispatcher?: Dispatcher;
  private cache!: CacheStore;

  public constructor(args: IActorHttpFetchArgs) {
    const httpAgent = new HttpAgent(args.agentOptions);
    const httpsAgent = new HttpsAgent(args.agentOptions);
    this.agent = (_parsedURL: URL): HttpAgent => _parsedURL.protocol === 'http:' ? httpAgent : httpsAgent;
    this.createCache(args);
    args.httpInvalidator.addInvalidateListener(
      ({ url }: IActionHttpInvalidate) => {
        if (url) {
          if (!URL.canParse(url)) {
            return;
          }
          const parsedUrl = new URL(url);
          // eslint-disable-next-line ts/no-floating-promises
          this.cache.delete({ origin: parsedUrl.origin, path: parsedUrl.pathname + parsedUrl.search, method: 'GET' });
        } else {
          this.createCache(args);
        }
      },
    );
  }

  protected createCache(args: IActorHttpFetchArgs): void {
    this.cache = new cacheStores.MemoryCacheStore({
      maxSize: args.cacheMaxSize,
      maxCount: args.cacheMaxCount,
      maxEntrySize: args.cacheMaxEntrySize,
    });
    this.dispatcher = new Agent().compose(interceptors.cache({
      store: new MetadataWrappingCacheStore(this.cache),
      methods: [ 'GET', 'HEAD' ],
    }));
    this.redirectingDispatcher = FetchInitPreprocessor.withRedirects(this.dispatcher);
  }

  /**
   * Make a dispatcher follow redirects.
   * @param dispatcher A dispatcher.
   */
  public static withRedirects(dispatcher: Dispatcher): Dispatcher {
    return dispatcher.compose(interceptors.redirect({ maxRedirections: FetchInitPreprocessor.MAX_REDIRECTIONS }));
  }

  /**
   * Send a request with undici's request API, which takes much less CPU time than fetch.
   * Requests that this does not support are sent with fetch.
   * @param input The URL to request.
   * @param init The request options.
   * @return The response.
   */
  public readonly fetch = async(input: RequestInfo | URL, init: RequestInit & { dispatcher?: Dispatcher } = {}):
  Promise<Response> => {
    const body = init.body;
    if (globalThis.fetch !== originalFetch || (typeof input !== 'string' && !(input instanceof URL))) {
      return fetch(input, init);
    }
    if ((init.redirect ?? 'follow') !== 'follow' ||
      (body !== undefined && body !== null && typeof body !== 'string' && !(body instanceof URLSearchParams))) {
      return fetch(input, init);
    }

    // Headers and bodies as in fetch
    const headers: Record<string, string> = {};
    for (const [ key, value ] of new Headers(init.headers)) {
      headers[key] = value;
    }
    if (body !== undefined && body !== null && !('content-type' in headers)) {
      headers['content-type'] = typeof body === 'string' ?
        'text/plain;charset=UTF-8' :
        'application/x-www-form-urlencoded;charset=UTF-8';
    }

    const method = init.method?.toUpperCase() ?? 'GET';
    let response: Dispatcher.ResponseData;
    try {
      response = await request(input, {
        method: <Dispatcher.HttpMethod> method,
        headers,
        body: body === undefined || body === null ? undefined : body.toString(),
        signal: init.signal ?? undefined,
        dispatcher: init.dispatcher === this.dispatcher ?
          this.redirectingDispatcher :
          this.getRedirectingDispatcher(init.dispatcher),
      });
    } catch (error: unknown) {
      if (init.signal?.aborted) {
        throw init.signal.reason;
      }
      throw new TypeError('fetch failed', { cause: error });
    }

    const responseHeaders = new Headers();
    for (const [ key, value ] of Object.entries(response.headers)) {
      for (const entry of Array.isArray(value) ? value : [ value! ]) {
        responseHeaders.append(key, entry);
      }
    }

    let responseBody: Readable | null = response.body;
    if (method === 'HEAD' || FetchInitPreprocessor.NULL_BODY_STATUSES.has(response.statusCode)) {
      response.body.dump().catch(() => {
        // Ignore errors of discarded bodies
      });
      responseBody = null;
    } else {
      const decoders = FetchInitPreprocessor.createDecoders(responseHeaders.get('content-encoding'));
      if (decoders.length > 0) {
        responseBody = <Readable> <unknown> pipeline([ response.body, ...decoders ], () => {
          // Errors are emitted by the last stream
        });
      }
    }

    // Readable.toWeb resumes the parser for every chunk read, which copies all data buffered on the socket each time.
    // Reading the Node stream as an async iterable drains its buffer at once.
    const fetchResponse = new Response(<BodyInit | null> <unknown> responseBody, {
      status: response.statusCode,
      statusText: response.statusText,
      headers: responseHeaders,
    });
    // The redirect interceptor tracks the requested URLs
    const history = (<{ history: URL[] }> response.context).history;
    Object.defineProperty(fetchResponse, 'url', { value: history.at(-1)!.toString() });
    Object.defineProperty(fetchResponse, 'redirected', { value: history.length > 1 });
    return fetchResponse;
  };

  /**
   * Obtain a dispatcher that follows redirects.
   * @param dispatcher The dispatcher to wrap, or undefined for the global dispatcher.
   */
  protected getRedirectingDispatcher(dispatcher: Dispatcher | undefined): Dispatcher {
    if (dispatcher) {
      return FetchInitPreprocessor.withRedirects(dispatcher);
    }
    const globalDispatcher = getGlobalDispatcher();
    if (this.globalDispatcher !== globalDispatcher) {
      this.globalDispatcher = globalDispatcher;
      this.redirectingGlobalDispatcher = FetchInitPreprocessor.withRedirects(globalDispatcher);
    }
    return this.redirectingGlobalDispatcher!;
  }

  /**
   * Create the streams that decode a response body, as in fetch.
   * @param contentEncoding The content encoding header.
   * @return The decoders in order, or an empty array if the body must be passed as-is.
   */
  public static createDecoders(contentEncoding: string | null): NodeJS.ReadWriteStream[] {
    const codings = contentEncoding ? contentEncoding.toLowerCase().split(',') : [];
    if (codings.length > 5) {
      throw new Error(`too many content-encodings in response: ${codings.length}, maximum allowed is 5`);
    }
    const decoders: NodeJS.ReadWriteStream[] = [];
    for (const coding of codings.map(value => value.trim()).reverse()) {
      if (coding === 'gzip' || coding === 'x-gzip') {
        decoders.push(zlib.createGunzip({
          flush: zlib.constants.Z_SYNC_FLUSH,
          finishFlush: zlib.constants.Z_SYNC_FLUSH,
        }));
      } else if (coding === 'deflate') {
        decoders.push(zlib.createInflate({
          flush: zlib.constants.Z_SYNC_FLUSH,
          finishFlush: zlib.constants.Z_SYNC_FLUSH,
        }));
      } else if (coding === 'br') {
        decoders.push(zlib.createBrotliDecompress({
          flush: zlib.constants.BROTLI_OPERATION_FLUSH,
          finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH,
        }));
      } else {
        return [];
      }
    }
    return decoders;
  }

  public async handle(
    init: RequestInit,
    context: IActionContext,
  ): Promise<RequestInit & { agent: (url: URL) => HttpAgent; dispatcher?: Dispatcher }> {
    // Add 'Accept-Encoding' headers
    const headers = new Headers(init.headers);
    if (!headers.has('Accept-Encoding')) {
      headers.set('Accept-Encoding', 'br,gzip,deflate');
      init = { ...init, headers };
    }

    // The Fetch API requires specific options to be set when sending body streams:
    // - 'keepalive' can not be true
    // - 'duplex' must be set to 'half'
    return {
      ...init,
      ...init.body ? { keepalive: false, duplex: 'half' } : { keepalive: true },
      agent: this.agent,
      dispatcher: context.get(KeysHttp.httpCache) ? this.dispatcher : undefined,
    };
  }
}
