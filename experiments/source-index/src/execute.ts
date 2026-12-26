// Runs sampled workload queries through Comunica, without SERVICE clauses, on sources chosen by the index.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContextKey } from '@comunica/core';
import { QueryEngine } from '@comunica/query-sparql';
import { Algebra, AlgebraFactory, algebraUtils } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { keyOf, pool, USER_AGENT } from './client.ts';
import type { Fixes, VoidFix } from './fixes.ts';
import { KEY_FIXES, newReport, setVoidFix } from './fixes.ts';
import { keyIndex } from './index-build.ts';
import type { Variant } from './simulate.ts';
import { loadSources, matches, prepare, select, truthKey, VARIANTS } from './simulate.ts';
import type { Example, Pattern, Query, Term } from './workload.ts';
import { examples, extract, parse } from './workload.ts';

const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 60_000);
const MAX_ROWS = 200_000;
const PER_HOST = Number(process.env.PER_HOST ?? 2);
const OUT = process.env.OUT ?? 'data/execution.json';
// A run that needs more requests than this is stopped, to spare the endpoints.
const REQUEST_CAP = Number(process.env.REQUEST_CAP ?? Infinity);

export type Picker = (operation: any, sourceUrl: string) => boolean;
type Prepared = ReturnType<typeof prepare>[number];
const KEY_PICK = new ActionContextKey<Picker>('@source-index:pick');

export interface Run {
  status: 'ok' | 'timeout' | 'error' | 'skipped';
  ms: number;
  firstMs?: number;
  rows: number;
  requests: number;
  hosts: number;
  // Endpoints that failed and were treated as empty.
  failedHosts?: number;
  error?: string;
  note?: string;
  // What the fix prototypes did, when enabled.
  fixes?: Fixes['report'];
  // Comparison with the reference run.
  exact?: boolean;
  recall?: number;
  extra?: number;
  // Same comparison on distinct rows, which ignores duplicates from overlapping sources.
  distinctExact?: boolean;
  distinctRecall?: number;
  distinctExtra?: number;
}

export interface Executed {
  id: string;
  group: string;
  kind: string;
  federated: boolean;
  limited: boolean;
  patterns: number;
  truth: string[];
  selected: number;
  maxPerPattern: number;
  truthSelected: boolean;
  runs: Record<string, Run>;
}

export const engine = new QueryEngine();

export interface RunOptions {
  engine?: QueryEngine;
  voidFix?: VoidFix;
  fixes?: Fixes;
  httpTimeout?: number;
  // Simulated failures per host: an HTTP status, 0 for a network error, -1 for no answer.
  inject?: Record<string, number>;
}

// Replaces Comunica's exhaustive source assignment by a per-pattern choice when the context carries a picker.
export function patchAssignment(target: QueryEngine = engine): void {
  const sequential = (target as any).actorInitQuery.mediatorQueryProcess.bus.actors
    .find((actor: any) => actor.mediatorOptimizeQueryOperation);
  const actor = sequential.mediatorOptimizeQueryOperation.bus.actors
    .find((candidate: any) => candidate.constructor.name === 'ActorOptimizeQueryOperationAssignSourcesExhaustive');
  const original = actor.run.bind(actor);
  actor.run = async(action: any) => {
    const pick: Picker | undefined = action.context.get(KEY_PICK);
    const sources: any[] = action.context.get(KeysQueryOperation.querySources) ?? [];
    if (!pick || sources.length < 2) {
      return original(action);
    }
    const factory = new AlgebraFactory(action.context.getSafe(KeysInitQuery.dataFactory));
    const leaf = (combine: (inputs: any[]) => any) => ({
      preVisitor: () => ({ continue: false }),
      transform: (operation: any) => {
        const chosen = sources.filter(source => pick(operation, String(source.source.referenceValue)));
        if (chosen.length === 0 && operation.type === Algebra.Types.PATTERN) {
          return factory.createValues([], []);
        }
        const assigned = (chosen.length === 0 ? sources : chosen)
          .map(source => assignOperationSource(operation, source));
        return assigned.length === 1 ? assigned[0] : combine(assigned);
      },
    });
    const operation = algebraUtils.mapOperation(action.operation, {
      [Algebra.Types.PATTERN]: leaf(inputs => factory.createUnion(inputs)),
      [Algebra.Types.LINK]: leaf(inputs => factory.createAlt(inputs)),
      [Algebra.Types.NPS]: leaf(inputs => factory.createAlt(inputs)),
      [Algebra.Types.CONSTRUCT]: { preVisitor: () => ({ ignoreKeys: new Set([ 'template', 'metadata' ]) }) },
    } as any);
    return { operation, context: action.context.delete(KeysInitQuery.queryString) };
  };
}

export function termOf(term: RDF.Term): Term {
  if (term.termType === 'NamedNode') {
    return { t: 'iri', v: term.value };
  }
  return { t: term.termType === 'Variable' || term.termType === 'BlankNode' ? 'var' : 'lit', v: term.value };
}

const termKey = (term: Term): string => `${term.t}:${String(term.v)}`;
const patternKey = (pattern: Pick<Pattern, 's' | 'p' | 'o'>): string =>
  `${termKey(pattern.s)} ${termKey(pattern.p)} ${termKey(pattern.o)}`;

// Lets Comunica ask, per pattern, which of the given sources the index keeps.
export function makePicker(
  query: Query,
  chosen: Set<number>[],
  sources: Prepared[],
  byKey: Map<string, number>,
  fallback: Variant,
): Picker {
  const allowed = new Map<string, Set<number>>();
  for (const [ i, pattern ] of query.patterns.entries()) {
    const set = allowed.get(patternKey(pattern)) ?? new Set();
    allowed.set(patternKey(pattern), set);
    chosen[i].forEach(source => set.add(source));
  }
  const anyVar = (v: string): Term => ({ t: 'var', v });
  return (operation, url) => {
    const pattern = operation.type === Algebra.Types.PATTERN ?
      { s: termOf(operation.subject), p: termOf(operation.predicate), o: termOf(operation.object) } :
      { s: anyVar('s'), p: operation.iri ? termOf(operation.iri) : anyVar('p'), o: anyVar('o') };
    const source = byKey.get(keyOf(url));
    if (source === undefined) {
      return false;
    }
    // Patterns that Comunica derived itself, such as path steps, fall back to a lookup without join context.
    return allowed.get(patternKey(pattern))?.has(source) ??
      matches(sources[source], { id: -1, truth: null, ctx: [], ...pattern }, fallback);
  };
}

export function withPrefixes(example: Example): string {
  const declared = new Set([ ...example.text.matchAll(/prefix\s+([\w-]*):/giu) ].map(match => match[1]));
  const header = Object.entries(example.prefixes)
    .filter(([ prefix ]) => !declared.has(prefix) && example.text.includes(`${prefix}:`))
    .map(([ prefix, namespace ]) => `PREFIX ${prefix}: <${namespace}>`);
  return `${header.join('\n')}\n${example.text}`;
}

function serialize(bindings: RDF.Bindings): string {
  const parts: string[] = [];
  for (const [ variable, term ] of bindings) {
    const value = term.termType === 'BlankNode' ?
      '_:b' :
      `${term.termType[0]}${term.value}${term.termType === 'Literal' ? `^${term.datatype.value}@${term.language}` : ''}`;
    parts.push(`${variable.value}=${value}`);
  }
  return createHash('sha1').update(parts.sort().join('\u0001')).digest('base64');
}

export async function run(
  query: string | Algebra.Operation,
  kind: string,
  sources: string[],
  pick?: Picker,
  tolerant = false,
  options: RunOptions = {},
): Promise<{ run: Run; rows: Map<string, number> }> {
  const queryEngine = options.engine ?? engine;
  const fixes: Fixes | undefined = options.fixes && { ...options.fixes, report: newReport() };
  setVoidFix(options.voidFix ?? false);
  const controller = new AbortController();
  const started = Date.now();
  const hosts = new Map<string, { active: number; queue: (() => void)[] }>();
  let requests = 0;
  let flood: (error: Error) => void = () => {};
  const failed = new Set<string>();
  const rejected = new Set<string>();
  // Comunica has no way to drop a failing SPARQL source, so a failing endpoint is answered as an empty one.
  const empty = (text: string): Response => new Response(
    /^(?:\s*(?:prefix|base)[^\n]*\n)*\s*ask\b/iu.test(text) ? '{"head":{},"boolean":false}' : '{"head":{"vars":[]},"results":{"bindings":[]}}',
    { status: 200, headers: { 'content-type': 'application/sparql-results+json' }},
  );
  // Counts requests and allows a few concurrent requests per host.
  const trackedFetch = async(input: any, init?: any): Promise<Response> => {
    const host = new URL(typeof input === 'string' ? input : input.url).host;
    const state = hosts.get(host) ?? { active: 0, queue: []};
    hosts.set(host, state);
    if (state.active >= PER_HOST) {
      await new Promise<void>(resolve => state.queue.push(resolve));
    }
    const url = typeof input === 'string' ? input : input.url;
    const text = decodeURIComponent(String(init?.body ?? url.split('query=')[1] ?? '').replace(/^query=/u, '').replaceAll('+', ' '));
    if (failed.has(host)) {
      return empty(text);
    }
    // Optionally hides endpoint self-descriptions, which Comunica uses to prune sources.
    if (process.env.NO_SD && !/[?&]query=/u.test(url) && !init?.body) {
      return new Response('', { status: 404 });
    }
    const injected = options.inject?.[host];
    if (injected !== undefined && (init?.body || /[?&]query=/u.test(url))) {
      requests++;
      if (injected === -1) {
        await new Promise(resolve => init?.signal?.addEventListener('abort', resolve));
      }
      if (injected <= 0) {
        throw new TypeError('fetch failed');
      }
      return new Response('Simulated failure', { status: injected });
    }
    state.active++;
    if (++requests > REQUEST_CAP) {
      flood(new Error(`More than ${REQUEST_CAP} requests`));
      controller.abort();
    }
    if (process.env.DEBUG) {
      console.error(`[${Math.round((Date.now() - started) / 1000)}s] ${host} ${init?.method ?? 'GET'} ${text.replaceAll(/\s+/gu, ' ').slice(0, 260)}`);
    }
    try {
      const headers = new Headers(init?.headers ?? (typeof input === 'string' ? undefined : input.headers));
      headers.set('user-agent', USER_AGENT);
      const response = await fetch(input, { ...init, headers, signal: controller.signal });
      if (process.env.DEBUG) {
        console.error(`[${Math.round((Date.now() - started) / 1000)}s] ${host} -> ${response.status}`);
      }
      if (tolerant && (!response.ok || !/sparql-results|json|xml/u.test(response.headers.get('content-type') ?? ''))) {
        // Client errors can be specific to one query form, so only server errors disable the endpoint.
        (response.status >= 500 ? failed : rejected).add(host);
        return empty(text);
      }
      return response;
    } catch (error: unknown) {
      if (!tolerant || controller.signal.aborted) {
        throw error;
      }
      failed.add(host);
      return empty(text);
    } finally {
      state.active--;
      state.queue.shift()?.();
    }
  };
  const context: Record<string, unknown> = {
    sources: sources.map(value => ({ type: 'sparql', value })),
    fetch: trackedFetch,
    [KEY_PICK.name]: pick,
    [KEY_FIXES.name]: fixes,
    ...options.httpTimeout ? { httpTimeout: options.httpTimeout } : {},
  };
  const rows = new Map<string, number>();
  const out: Run = { status: 'ok', ms: 0, rows: 0, requests: 0, hosts: 0 };
  let stream: any;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      (async() => {
        if (kind === 'ask') {
          const answer = await queryEngine.queryBoolean(query as any, context as any);
          out.firstMs = Date.now() - started;
          rows.set(String(answer), 1);
          out.rows = 1;
          return;
        }
        stream = await queryEngine.queryBindings(query as any, context as any);
        await new Promise<void>((resolve, reject) => {
          stream.on('data', (bindings: RDF.Bindings) => {
            out.firstMs ??= Date.now() - started;
            const key = serialize(bindings);
            rows.set(key, (rows.get(key) ?? 0) + 1);
            if (++out.rows >= MAX_ROWS) {
              out.note = 'row cap reached';
              stream.destroy();
              resolve();
            }
          });
          stream.on('end', resolve);
          stream.on('error', reject);
        });
      })(),
      new Promise((_, reject) => {
        flood = reject;
        timer = setTimeout(() => reject(new Error('TIMEOUT')), TIMEOUT_MS);
      }),
    ]);
  } catch (error: unknown) {
    const message = String((error as Error)?.message ?? error).split('\n')[0].slice(0, 200);
    out.status = message === 'TIMEOUT' ? 'timeout' : 'error';
    out.error = message === 'TIMEOUT' ? undefined : message;
  } finally {
    clearTimeout(timer);
    stream?.destroy();
    controller.abort();
  }
  out.ms = Date.now() - started;
  out.requests = requests;
  out.hosts = hosts.size;
  out.failedHosts = tolerant ? new Set([ ...failed, ...rejected ]).size : undefined;
  out.fixes = fixes?.report;
  return { run: out, rows };
}

export function compare(target: Run, rows: Map<string, number>, reference: Map<string, number>): void {
  let shared = 0;
  let total = 0;
  for (const [ key, count ] of reference) {
    total += count;
    shared += Math.min(count, rows.get(key) ?? 0);
  }
  target.recall = total === 0 ? (target.rows === 0 ? 1 : 0) : shared / total;
  target.extra = target.rows - shared;
  target.exact = shared === total && target.extra === 0;
  const found = [ ...reference.keys() ].filter(key => rows.has(key)).length;
  target.distinctRecall = reference.size === 0 ? (rows.size === 0 ? 1 : 0) : found / reference.size;
  target.distinctExtra = rows.size - found;
  target.distinctExact = found === reference.size && target.distinctExtra === 0;
}

// Deterministic pseudo-random order.
const rank = (id: string): string => createHash('sha1').update(`seed-1:${id}`).digest('hex');

export interface Job { example: Example; query: Query; record: Executed; candidates: Set<number>[] }

// Answerable select and ask queries, with the sources that the variant selects per pattern.
export function loadJobs(sources: Prepared[], byKey: Map<string, number>, variant: Variant): Job[] {
  const jobs: Job[] = [];
  for (const example of examples()) {
    if (!example.target || (example.kind !== 'select' && example.kind !== 'ask')) {
      continue;
    }
    const { patterns, services } = extract(parse(example.text, example.prefixes));
    const query: Query = { id: example.id, group: example.group, target: example.target, services, patterns };
    if (patterns.length === 0 || patterns.some(pattern => !byKey.has(truthKey(query, pattern)!))) {
      continue;
    }
    const truths = [ ...new Set(patterns.map(pattern => sources[byKey.get(truthKey(query, pattern)!)!].key)) ];
    const candidates = select(query, sources, variant);
    const selected = new Set(candidates.flatMap(set => [ ...set ]));
    jobs.push({ example, query, candidates, record: {
      id: example.id,
      group: example.group,
      kind: example.kind,
      federated: services.length > 0,
      limited: /\blimit\s+\d+/iu.test(example.text),
      patterns: patterns.length,
      truth: truths,
      selected: selected.size,
      maxPerPattern: Math.max(...candidates.map(set => set.size)),
      truthSelected: patterns.every((pattern, i) => candidates[i].has(byKey.get(truthKey(query, pattern)!)!)),
      runs: {},
    }});
  }
  return jobs;
}

export const stripServices = (example: Example): Algebra.Operation =>
  algebraUtils.mapOperation(parse(example.text, example.prefixes, true), {
    [Algebra.Types.SERVICE]: { transform: (service: any) => service.input },
  } as any);

if (import.meta.main) {
  process.on('unhandledRejection', () => {});
  process.on('uncaughtException', error => console.error('uncaught:', String(error).slice(0, 120)));
  patchAssignment();
  const sampleSize = Number(process.argv[2] ?? 60);
  const variant = VARIANTS.find(candidate => candidate.name === 'H')!;
  const localVariant = VARIANTS.find(candidate => candidate.name === 'HL')!;
  const sources = prepare(loadSources()).filter(source => source.pred && source.cls);
  const byKey = keyIndex(sources);

  const jobs = loadJobs(sources, byKey, variant);
  const single = jobs.filter(job => !job.record.federated).sort((a, b) => rank(a.record.id).localeCompare(rank(b.record.id)));
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, 'u') : undefined;
  const chosen = [ ...jobs.filter(job => job.record.federated), ...single.slice(0, sampleSize) ]
    .filter(job => !only || only.test(job.record.id));
  const done: Record<string, Executed> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
  console.log(`${jobs.length} answerable select/ask queries; running ${chosen.length} ` +
    `(${chosen.filter(job => job.record.federated).length} federated); ${Object.keys(done).length} already done`);

  await pool(chosen.filter(job => !done[job.record.id]), 4, async({ example, query, record, candidates }) => {
    const stripped = stripServices(example);
    const urlOf = (key: string): string => sources[byKey.get(key)!].url;
    const reference = await run(withPrefixes(example), example.kind, [ example.target! ]);
    record.runs.reference = reference.run;
    const finish = (name: string, result: { run: Run; rows: Map<string, number> }): void => {
      if (reference.run.status === 'ok' && result.run.status === 'ok' && !reference.run.note && !result.run.note) {
        compare(result.run, result.rows, reference.rows);
      }
      record.runs[name] = result.run;
    };

    // What a user gets today when listing the right endpoints by hand.
    if (record.federated && reference.run.status === 'ok') {
      finish('oracle', await run(stripped, example.kind, record.truth.map(urlOf)));
    }

    const skipped = (note: string): Run => ({ status: 'skipped', ms: 0, rows: 0, requests: 0, hosts: 0, note });
    const selected = [ ...new Set(candidates.flatMap(set => [ ...set ])) ].map(i => sources[i].url);
    const picker = (chosen: Set<number>[]): Picker => makePicker(query, chosen, sources, byKey, variant);
    if (process.env.ORACLE_ONLY) {
      // Sensitivity check on the ground-truth endpoints only.
    } else if (reference.run.status !== 'ok') {
      record.runs.list = record.runs.pattern = record.runs.local = skipped('no reference result');
    } else if (selected.length === 0) {
      record.runs.list = record.runs.pattern = record.runs.local = skipped('no source selected');
    } else if (selected.length === 1) {
      // One source: Comunica sends it the whole query, so all modes coincide.
      finish('list', await run(stripped, example.kind, selected, undefined, true));
      record.runs.pattern = record.runs.local = record.runs.list;
    } else {
      finish('pattern', await run(stripped, example.kind, selected, picker(candidates), true));
      finish('local', await run(stripped, example.kind, selected, picker(select(query, sources, localVariant)), true));
      finish('list', await run(stripped, example.kind, selected, undefined, true));
    }
    done[record.id] = record;
    writeFileSync(OUT, JSON.stringify(done));
    const brief = (name: string): string => {
      const result = record.runs[name];
      return result ? `${name}=${result.status}/${result.rows}r/${Math.round(result.ms / 1000)}s/${result.requests}q` +
        `${result.distinctExact === undefined ? '' : result.exact ? '/exact' : result.distinctExact ? '/distinct-exact' : `/recall ${result.distinctRecall?.toFixed(2)}`}` : '';
    };
    console.log(`${record.id} sel=${record.selected} max=${record.maxPerPattern} ` +
      [ 'reference', 'oracle', 'pattern', 'local', 'list' ].map(brief).filter(Boolean).join(' '));
  });
  process.exit(0);
}
