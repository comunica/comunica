import type { IAction, IActorArgs, IActorOutput, IActorTest, Mediate } from '@comunica/core';
import { Actor } from '@comunica/core';
import type { ICachePolicy } from '@comunica/types';
import { readableFromWeb } from 'readable-from-web';

const isStream = require('is-stream');
const toWebReadableStream = require('readable-stream-node-to-web');

/**
 * A base actor for listening to HTTP events.
 *
 * Actor types:
 * * Input:  IActionHttp:      The HTTP request.
 * * Test:   IActorHttpTest:   An estimate for the response time.
 * * Output: IActorHttpOutput: The HTTP response.
 *
 * @see IActionHttp
 * @see IActorHttpTest
 * @see IActorHttpOutput
 */
export abstract class ActorHttp<TS = undefined> extends Actor<IActionHttp, IActorTest, IActorHttpOutput, TS> {
  /* eslint-disable max-len */
  /**
   * @param args -
   *   \ @defaultNested {<default_bus> a <cc:components/Bus.jsonld#Bus>} bus
   *   \ @defaultNested {HTTP request failed: none of the configured actors were able to handle ${action.input}} busFailMessage
   */
  /* eslint-enable max-len */
  public constructor(args: IActorHttpArgs<TS>) {
    super(args);
  }

  /**
   * Converts WhatWG streams to Node streams if required.
   * Returns the input in case the stream already is a Node stream.
   * @param {ReadableStream} body
   * @returns {NodeJS.ReadableStream} A node stream.
   */
  public static toNodeReadable(body: ReadableStream | null): NodeJS.ReadableStream {
    return isStream(body) || body === null ?
      <NodeJS.ReadableStream> <any> body :
      <NodeJS.ReadableStream> <any> readableFromWeb(body);
  }

  /**
   * Converts Node streams to WhatWG streams.
   * @param {NodeJS.ReadableStream} body
   * @returns {ReadableStream} A web stream.
   */
  public static toWebReadableStream(body: NodeJS.ReadableStream | null): ReadableStream {
    return toWebReadableStream(body);
  }

  /**
   * Convert the given headers object into a raw hash.
   * @param headers A headers object.
   */
  public static headersToHash(headers: Headers): Record<string, string> {
    const hash: Record<string, string> = {};
    // eslint-disable-next-line unicorn/no-array-for-each
    headers.forEach((value, key) => {
      hash[key] = value;
    });
    return hash;
  }

  /**
   * Extract the requested URL from the action input.
   * @param {RequestInfo | URL} input The request input.
   * @returns {URL} The extracted URL.
   */
  public static getInputUrl(input: RequestInfo | URL): URL {
    return new URL(input instanceof Request ? input.url : input);
  }

  /**
   * Creates an appropriate User-Agent header string for Node.js or other environments.
   * Within browsers, returns undefined, because the value should not be overridden due to potential CORS issues.
   */
  public static createUserAgent(actorName: string, actorVersion: string): string | undefined {
    if (!ActorHttp.isBrowser()) {
      const versions = [
        `Comunica/${actorVersion.split('.')[0]}.0`,
        `${actorName}/${actorVersion}`,
      ];

      if (typeof globalThis.navigator === 'object' && typeof globalThis.navigator.userAgent === 'string') {
        // Most runtimes like Node.js 21+, Deno and Bun implement navigator.userAgent
        versions.push(globalThis.navigator.userAgent);
      } else if (
        typeof globalThis.process === 'object' &&
        typeof globalThis.process.versions === 'object' &&
        typeof globalThis.process.versions.node === 'string'
      ) {
        // TODO: remove this entire 'else if' when support for Node.js 20 is dropped, this only exists for that one
        versions.push(`Node.js/${globalThis.process.versions.node.split('.')[0]}`);
      }

      if (
        typeof globalThis.process === 'object' &&
        typeof globalThis.process.platform === 'string' &&
        typeof globalThis.process.arch === 'string'
      ) {
        versions.splice(1, 0, `(${globalThis.process.platform}; ${globalThis.process.arch})`);
      }

      return versions.join(' ');
    }
  }

  /**
   * Determine the HTTP method for the given action.
   * Falls back to `GET` if no method can be derived.
   * @param {IActionHttp} action HTTP action.
   */
  public static getRequestMethod(action: IActionHttp): string {
    if (action.init?.method !== undefined) {
      return action.init.method;
    }
    if (action.input instanceof Request) {
      return action.input.method;
    }
    return 'GET';
  }

  /**
   * Check if the given method is idempotent.
   * @param {string} method HTTP method.
   */
  public static isIdempotentMethod(method: string): boolean {
    switch (method.toUpperCase()) {
      case 'GET':
      case 'HEAD':
      case 'PUT':
      case 'DELETE':
      case 'OPTIONS':
      case 'TRACE':
      case 'QUERY':
        return true;
      default:
        return false;
    }
  }

  /**
   * Check if the request body can be replayed across retries.
   * @param {IActionHttp} action HTTP action.
   */
  public static isReplayableRequestBody(action: IActionHttp): boolean {
    if (action.init?.body !== undefined) {
      return ActorHttp.isReplayableBody(action.init.body);
    }
    if (action.input instanceof Request && action.input.body) {
      return ActorHttp.isReplayableBody(action.input.body);
    }
    return true;
  }

  /**
   * Check if a body value is replayable, i.e., it can be sent again without re-reading a stream.
   * @param {unknown} body A request body value.
   */
  public static isReplayableBody(body: unknown): boolean {
    if (
      body === null ||
      body === undefined ||
      typeof body === 'string' ||
      body instanceof URLSearchParams ||
      (typeof FormData !== 'undefined' && body instanceof FormData) ||
      body instanceof ArrayBuffer ||
      ArrayBuffer.isView(body) ||
      (typeof Blob !== 'undefined' && body instanceof Blob)
    ) {
      return true;
    }
    return false;
  }

  /**
   * Check if the given error was caused by losing the connection to the server while a request was in flight,
   * such as a reset connection, a closed socket, or an HTTP/2 GOAWAY frame.
   * @param {unknown} error An error, of which the cause may be the actual error.
   */
  public static isConnectionLostError(error: unknown): boolean {
    for (let current: any = error; current; current = current.cause) {
      if (ActorHttp.connectionLostCodes.has(current.code) || /GOAWAY/u.test(current.message)) {
        return true;
      }
    }
    return false;
  }

  // Error codes of Node.js and undici for connections that were closed while a request was in flight
  private static readonly connectionLostCodes = new Set([ 'ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED' ]);

  /**
   * Attempts to determine whether the current environment is a browser or not.
   * @returns {boolean} True for browsers and web workers, false for other runtimes.
   */
  public static isBrowser(): boolean {
    return (
      // The window global and the document are available in browsers, but not in web workers
      // https://developer.mozilla.org/en-US/docs/Glossary/Global_object
      (typeof globalThis.window === 'object' && typeof globalThis.window.document === 'object') ||
      // The importScripts function is only available in Web Workers
      // https://developer.mozilla.org/en-US/docs/Web/API/WorkerGlobalScope/importScripts
      (typeof (<any>globalThis).importScripts === 'function')
    );
  }
}

/**
 * The HTTP input, which contains the HTTP request.
 */
export interface IActionHttp extends IAction {
  input: RequestInfo;
  init?: RequestInit;
}

/**
 * The HTTP output, which contains the HTTP response.
 */
export interface IActorHttpOutput extends IActorOutput, Response {
  /**
   * The cache policy of the request's response.
   * This can be used to check if the given response is still valid for another request later on.
   */
  cachePolicy?: ICachePolicy<IActionHttp>;
  /**
   * If the response was served from cache.
   */
  fromCache?: boolean;
}

export type IActorHttpArgs<TS = undefined> = IActorArgs<IActionHttp, IActorTest, IActorHttpOutput, TS>;

export type MediatorHttp = Mediate<IActionHttp, IActorHttpOutput>;
