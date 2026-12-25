import { QueryEngine } from '@comunica/query-sparql';

export const USER_AGENT = 'sparql-source-index-experiment/0.1 (Comunica; low-rate research crawler)';
const SUSPECT_ROW_COUNTS = new Set([ 1_000, 2_000, 5_000, 10_000, 20_000, 40_000, 50_000, 100_000, 200_000, 500_000,
  1_000_000, 1_048_576 ]);
const TRACKED_HEADERS = [ 'x-sparql-maxrows', 'x-sql-state', 'x-sql-message', 'server' ];

export type Status = 'ok' | 'timeout' | 'http_error' | 'too_large' | 'error';
export type Kind = 'uri' | 'int' | 'str';
export type Row = (string | number)[];

export interface Outcome {
  status: Status | 'skipped_after_scan_timeout';
  http?: number;
  elapsed: number;
  bytes: number;
  truncated: boolean;
  headers: Record<string, string>;
  finalUrl?: string;
  error?: string;
  rows?: Row[];
  rawRows?: number;
  boolean?: boolean;
}

interface Meta {
  controller: AbortController;
  maxBytes: number;
  http?: number;
  finalUrl?: string;
  bytes: number;
  headers: Record<string, string>;
  tooLarge: boolean;
  timedOut: boolean;
}

export interface QueryOptions {
  timeoutMs?: number;
  maxBytes?: number;
}

function endpointKey(url: string): string {
  const u = new URL(url);
  return u.origin + u.pathname;
}

/**
 * Identifies an endpoint regardless of scheme and trailing slashes.
 */
export function keyOf(url: string): string {
  const u = new URL(url.trim());
  return u.host.toLowerCase() + u.pathname.replace(/\/+$/u, '') + u.search;
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Queries SPARQL endpoints through Comunica, one full query per HTTP request,
 * while recording HTTP status, response size and truncation signals.
 */
export class EndpointClient {
  private readonly engine = new QueryEngine();
  // Requests in flight, by endpoint URL. Callers must not query the same endpoint concurrently.
  private readonly active = new Map<string, Meta>();

  private readonly trackedFetch = async(input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
    const meta = this.active.get(endpointKey(url));
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('user-agent', USER_AGENT);
    if (!meta) {
      return fetch(input, { ...init, headers });
    }
    const signal = init?.signal ? AbortSignal.any([ init.signal, meta.controller.signal ]) : meta.controller.signal;
    const response = await fetch(input, { ...init, headers, signal });
    meta.http = response.status;
    meta.finalUrl = response.url.split('?')[0];
    for (const name of TRACKED_HEADERS) {
      const value = response.headers.get(name);
      if (value) {
        meta.headers[name] = value.slice(0, 200);
      }
    }
    if (!response.body) {
      return response;
    }
    const counted = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        meta.bytes += chunk.byteLength;
        if (meta.bytes > meta.maxBytes) {
          meta.tooLarge = true;
          meta.controller.abort();
          controller.error(new Error('Response exceeds size cap'));
        } else {
          controller.enqueue(chunk);
        }
      },
    }));
    const wrapped = new Response(counted, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
    Object.defineProperty(wrapped, 'url', { value: response.url });
    return wrapped;
  };

  public async select(url: string, query: string, spec: [string, Kind][], options: QueryOptions = {}): Promise<Outcome> {
    return this.run(url, options, async(context) => {
      const stream = await this.engine.queryBindings(query, context);
      const rows: Row[] = [];
      let rawRows = 0;
      await new Promise<void>((resolve, reject) => {
        stream.on('data', (bindings) => {
          rawRows++;
          const row: Row = [];
          for (const [ name, kind ] of spec) {
            const term = bindings.get(name);
            if (!term || (kind === 'uri' && term.termType !== 'NamedNode')) {
              return;
            }
            row.push(kind === 'int' ? Math.trunc(Number(term.value)) || 0 : term.value);
          }
          rows.push(row);
        });
        stream.on('end', resolve);
        stream.on('error', reject);
      });
      return { rows, rawRows };
    });
  }

  public async ask(url: string, query: string, options: QueryOptions = {}): Promise<Outcome> {
    return this.run(url, options, async context => ({ boolean: await this.engine.queryBoolean(query, context) }));
  }

  private async run(
    url: string,
    options: QueryOptions,
    execute: (context: any) => Promise<Partial<Outcome>>,
  ): Promise<Outcome> {
    const timeoutMs = options.timeoutMs ?? 60_000;
    const meta: Meta = {
      controller: new AbortController(),
      maxBytes: options.maxBytes ?? 80_000_000,
      bytes: 0,
      headers: {},
      tooLarge: false,
      timedOut: false,
    };
    const key = endpointKey(url);
    this.active.set(key, meta);
    const start = Date.now();
    const timer = setTimeout(() => {
      meta.timedOut = true;
      meta.controller.abort();
    }, timeoutMs);
    let result: Partial<Outcome> = {};
    let error: string | undefined;
    try {
      const context = { sources: [{ type: 'sparql', value: url }], fetch: this.trackedFetch, httpRetryCount: 0 };
      // The grace period guards against a query that never settles after its request was aborted.
      result = await Promise.race([
        execute(context),
        sleep(timeoutMs + 10_000).then(() => {
          meta.timedOut = true;
          throw new Error('No settlement after abort');
        }),
      ]);
    } catch (caught: unknown) {
      error = String((caught as Error).message ?? caught).replaceAll(/\s+/gu, ' ').slice(0, 300);
    } finally {
      clearTimeout(timer);
      this.active.delete(key);
    }
    const outcome: Outcome = {
      status: 'ok',
      http: meta.http,
      elapsed: (Date.now() - start) / 1_000,
      bytes: meta.bytes,
      truncated: false,
      headers: meta.headers,
      finalUrl: meta.finalUrl,
      ...result,
    };
    if (error !== undefined) {
      outcome.error = error;
      outcome.status = meta.timedOut ?
        'timeout' :
        (meta.tooLarge ? 'too_large' : (meta.http !== undefined && meta.http !== 200 ? 'http_error' : 'error'));
    } else if (outcome.rawRows !== undefined) {
      outcome.truncated = 'x-sql-state' in meta.headers || String(outcome.rawRows) === meta.headers['x-sparql-maxrows'] ||
        SUSPECT_ROW_COUNTS.has(outcome.rawRows);
    }
    return outcome;
  }
}

/**
 * Runs a task per item with bounded concurrency.
 */
export async function pool<T>(items: T[], concurrency: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async() => {
    while (next < items.length) {
      await task(items[next++]);
    }
  }));
}
