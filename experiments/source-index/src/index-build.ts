// Turns raw crawl results into per-source index layers, and measures the size of each index variant.
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Outcome } from './client.ts';
import type { CrawlResult } from './crawl.ts';

const MAX_PREFIXES = 16;
const MAX_AUTHORITIES = 64;

export interface Source {
  key: string;
  url: string;
  // Keys of other endpoint URLs that serve the same data.
  aliases?: string[];
  // A layer is absent when its extraction was incomplete, which means "may match anything".
  pred?: Record<string, number>;
  cls?: Record<string, number>;
  // Subject and object IRI prefixes per predicate.
  fs?: Record<string, string[]>;
  fo?: Record<string, string[]>;
  // Subject and object IRI prefixes of the whole source.
  es?: string[];
  eo?: string[];
  // "class predicate" pairs.
  pairs?: string[];
  // Common prefix of all subject and object IRIs per predicate, from their lexical minimum and maximum.
  rs?: Record<string, string>;
  ro?: Record<string, string>;
}

export function namespaceOf(iri: string): string {
  return iri.replace(/[^/#]+$/u, '');
}

export function authorityOf(prefix: string): string {
  return /^[a-z][\d+.a-z-]*:\/\/[^/]+\//iu.exec(prefix)?.[0] ?? '';
}

function firstSegmentOf(prefix: string): string {
  return /^[a-z][\d+.a-z-]*:\/\/[^/]+\/(?:[^/#]+[/#])?/iu.exec(prefix)?.[0] ?? '';
}

/**
 * Caps a set of namespaces by shortening them: full namespace, then first path segment, then authority.
 * The empty prefix matches every IRI.
 */
export function collapse(namespaces: Iterable<string>): string[] {
  let current = [ ...new Set(namespaces) ];
  if (current.length <= MAX_PREFIXES) {
    return current.includes('') ? [ '' ] : current;
  }
  current = [ ...new Set(current.map(firstSegmentOf)) ];
  if (current.length <= MAX_PREFIXES && !current.includes('')) {
    return current;
  }
  current = [ ...new Set(current.map(authorityOf)) ];
  return current.length <= MAX_AUTHORITIES && !current.includes('') ? current : [ '' ];
}

const complete = (res?: Outcome): res is Outcome => res?.status === 'ok' && !res.truncated;

export function commonPrefix(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) {
    i++;
  }
  return a.slice(0, i);
}

const rangePrefixes = (res: Outcome): Record<string, string> => Object.fromEntries(
  (res.rows as [string, string, string][]).map(([ p, low, high ]) => [ p, commonPrefix(low, high) ]),
);

function prefixesByPredicate(res: Outcome): { perPredicate: Record<string, string[]>; all: string[] } {
  const grouped: Record<string, string[]> = {};
  for (const [ p, ns ] of res.rows as [string, string, number][]) {
    (grouped[p] ??= []).push(ns);
  }
  const perPredicate: Record<string, string[]> = {};
  for (const [ p, list ] of Object.entries(grouped)) {
    perPredicate[p] = collapse(list);
  }
  return { perPredicate, all: collapse(Object.values(grouped).flat()) };
}

export function toSource(crawl: CrawlResult): Source {
  const q = crawl.queries;
  const source: Source = { key: crawl.key, url: crawl.url };
  const counted = (res: Outcome): Record<string, number> =>
    Object.fromEntries(res.rows!.map(row => [ row[0] as string, (row[1] as number | undefined) ?? 0 ]));
  if (complete(q.P1) || complete(q.P2)) {
    source.pred = counted(complete(q.P1) ? q.P1 : q.P2);
  }
  if (complete(q.C1) || complete(q.C2)) {
    source.cls = counted(complete(q.C1) ? q.C1 : q.C2);
  }
  if (complete(q.FS)) {
    ({ perPredicate: source.fs, all: source.es } = prefixesByPredicate(q.FS));
  } else if (complete(q.ES)) {
    source.es = collapse(q.ES.rows!.map(row => row[0] as string));
  }
  if (complete(q.FO)) {
    ({ perPredicate: source.fo, all: source.eo } = prefixesByPredicate(q.FO));
  } else if (complete(q.EO)) {
    source.eo = collapse(q.EO.rows!.map(row => row[0] as string));
  }
  if (complete(q.G)) {
    source.pairs = q.G.rows!.map(row => `${row[0]} ${row[1]}`);
  }
  if (complete(q.RS)) {
    source.rs = rangePrefixes(q.RS);
  }
  if (complete(q.RO)) {
    source.ro = rangePrefixes(q.RO);
  }
  return source;
}

export function loadCrawl(): CrawlResult[] {
  return globSync('data/crawl/*.json.gz').sort()
    .map(file => JSON.parse(gunzipSync(readFileSync(file)).toString()) as CrawlResult);
}

// Endpoints with identical predicate and class lists are one dataset behind several URLs.
export function mergeAliases(sources: Source[]): Source[] {
  const groups = new Map<string, Source[]>();
  const out: Source[] = [];
  for (const source of sources) {
    if (!source.pred || !source.cls || Object.keys(source.pred).length < 10) {
      out.push(source);
      continue;
    }
    const signature = JSON.stringify([ Object.keys(source.pred).sort(), Object.keys(source.cls).sort() ]);
    groups.set(signature, [ ...groups.get(signature) ?? [], source ]);
  }
  const layers = (source: Source): number => Object.keys(source).length;
  for (const group of groups.values()) {
    group.sort((a, b) => layers(b) - layers(a) || Number(b.key.endsWith('/sparql')) - Number(a.key.endsWith('/sparql')) ||
      a.key.length - b.key.length);
    const [ kept, ...rest ] = group;
    out.push(rest.length === 0 ? kept : { ...Object.assign({}, ...rest.toReversed(), kept), aliases: rest.map(other => other.key) });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

// Maps every key and alias key to the position of its source.
export function keyIndex(sources: Source[]): Map<string, number> {
  return new Map(sources.flatMap((source, i) => [ source.key, ...source.aliases ?? [] ].map(key => [ key, i ])));
}

function invert<T>(sources: Source[], entries: (source: Source) => [string, T][] | undefined): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const source of sources) {
    for (const [ name, value ] of entries(source) ?? []) {
      (out[name] ??= []).push(value);
    }
  }
  return out;
}

if (import.meta.main) {
  const crawled = loadCrawl().map(toSource);
  const sources = mergeAliases(crawled);
  console.log(crawled.length - sources.length, 'aliases merged:', sources.filter(s => s.aliases).map(s => `${s.key} = ${s.aliases}`));
  writeFileSync('data/index.json.gz', gzipSync(JSON.stringify(sources)));
  const id = new Map(sources.map((source, i) => [ source, i ]));
  const layers: Record<string, unknown> = {
    vocabulary: invert(sources, s => [ ...new Set([ ...Object.keys(s.pred ?? {}), ...Object.keys(s.cls ?? {}) ]
      .map(namespaceOf)) ].map(ns => [ ns, id.get(s)! ])),
    predicate: invert(sources, s => s.pred && Object.entries(s.pred).map(([ p, n ]) => [ p, [ id.get(s)!, n ]])),
    class: invert(sources, s => s.cls && Object.entries(s.cls).map(([ c, n ]) => [ c, [ id.get(s)!, n ]])),
    sourcePrefixes: Object.fromEntries(sources.filter(s => s.es && s.eo).map(s => [ id.get(s)!, [ s.es, s.eo ]])),
    predicatePrefixes: invert(sources, s => s.fs && s.fo && Object.keys({ ...s.fs, ...s.fo })
      .map(p => [ p, [ id.get(s)!, s.fs![p] ?? [], s.fo![p] ?? [] ]])),
    predicateRanges: invert(sources, s => s.rs && s.ro && Object.keys({ ...s.rs, ...s.ro })
      .map(p => [ p, [ id.get(s)!, s.rs![p] ?? null, s.ro![p] ?? null ]])),
    classPredicatePairs: invert(sources, s => s.pairs?.map(pair => [ pair, id.get(s)! ])),
  };
  const sizes = Object.fromEntries(Object.entries(layers).map(([ name, layer ]) => {
    const json = JSON.stringify(layer);
    return [ name, { entries: Object.keys(layer as object).length, bytes: json.length, gzipBytes: gzipSync(json).length }];
  }));
  writeFileSync('data/index-sizes.json', JSON.stringify(sizes, null, 1));
  console.log(sources.length, 'sources');
  console.table(sizes);
  const has = (pick: (s: Source) => unknown): number => sources.filter(s => pick(s) !== undefined).length;
  console.log('complete layers:', { pred: has(s => s.pred), cls: has(s => s.cls), fs: has(s => s.fs), fo: has(s => s.fo),
    es: has(s => s.es), eo: has(s => s.eo), pairs: has(s => s.pairs), rs: has(s => s.rs), ro: has(s => s.ro) });
}
