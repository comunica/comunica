// Simulates source selection offline: which sources would each index variant keep for each triple pattern?
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { keyOf } from './client.ts';
import type { Source } from './index-build.ts';
import { authorityOf, commonPrefix, namespaceOf } from './index-build.ts';
import type { Pattern, Query, Term } from './workload.ts';

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
type PrefixMode = 'source' | 'pred' | 'predAuth' | 'range' | 'best';
type Position = 's' | 'o';

export interface Variant {
  name: string;
  label: string;
  vocab?: boolean;
  pred?: boolean;
  cls?: boolean;
  prefix?: PrefixMode;
  pairs?: boolean;
  local?: boolean;
}

export const VARIANTS: Variant[] = [
  { name: 'A', label: 'Baseline (no index)' },
  { name: 'B', label: 'Vocabulary namespaces', vocab: true },
  { name: 'C', label: 'Predicates', pred: true },
  { name: 'D', label: 'Predicates + classes', pred: true, cls: true },
  { name: 'E', label: 'D + IRI prefixes per source', pred: true, cls: true, prefix: 'source' },
  { name: 'Fa', label: 'D + IRI authorities per predicate', pred: true, cls: true, prefix: 'predAuth' },
  { name: 'F', label: 'D + IRI prefixes per predicate', pred: true, cls: true, prefix: 'pred' },
  { name: 'R', label: 'D + IRI range per predicate', pred: true, cls: true, prefix: 'range' },
  { name: 'H', label: 'D + prefixes where available, else range', pred: true, cls: true, prefix: 'best' },
  { name: 'G', label: 'D + class-predicate pairs', pred: true, cls: true, pairs: true },
  { name: 'L', label: 'D + locality heuristic', pred: true, cls: true, local: true },
  { name: 'HL', label: 'H + locality heuristic', pred: true, cls: true, prefix: 'best', local: true },
];

interface Prepared extends Source {
  predNs?: Set<string>;
  clsNs?: Set<string>;
  pairSet?: Set<string>;
  rsAll?: string;
  roAll?: string;
}

export function predicatesOf(p: Term): string[] | undefined {
  if (p.t === 'iri') {
    return [ p.v as string ];
  }
  return p.t === 'alt' ? p.v as string[] : undefined;
}

export function isTyped(pattern: Pattern): boolean {
  const predicates = predicatesOf(pattern.p);
  return predicates?.length === 1 && predicates[0] === RDF_TYPE && pattern.o.t === 'iri';
}

// IRI prefixes that a source can bind at one position of a pattern. The empty prefix means "anything".
function prefixesAt(source: Prepared, pattern: Pattern, position: Position, mode: PrefixMode): string[] {
  const subject = position === 's';
  const exact = subject ? source.fs : source.fo;
  const range = subject ? source.rs : source.ro;
  const rangeAll = subject ? source.rsAll : source.roAll;
  const exactAll = subject ? source.es : source.eo;
  const predicates = predicatesOf(pattern.p);
  if (mode === 'source') {
    return exactAll ?? [ '' ];
  }
  if (mode === 'range' || (mode === 'best' && !exact)) {
    if (!range) {
      return mode === 'best' && exactAll ? exactAll : [ '' ];
    }
    return predicates ?
        [ ...new Set(predicates.flatMap(p => Object.hasOwn(range, p) ? [ range[p] ] : [])) ] :
        [ rangeAll! ];
  }
  if (!predicates || !exact) {
    return exactAll ?? [ '' ];
  }
  const prefixes = [ ...new Set(predicates.flatMap(p => exact[p] ?? [])) ];
  return mode === 'predAuth' ? [ ...new Set(prefixes.map(authorityOf)) ] : prefixes;
}

function overlaps(a: string[], b: string[]): boolean {
  return a.some(x => b.some(y => x.startsWith(y) || y.startsWith(x)));
}

export function matches(source: Prepared, pattern: Pattern, variant: Variant): boolean {
  const predicates = predicatesOf(pattern.p);
  const typed = isTyped(pattern);
  if (variant.vocab) {
    if (predicates && source.predNs && !predicates.some(p => source.predNs!.has(namespaceOf(p)))) {
      return false;
    }
    if (typed && source.clsNs && !source.clsNs.has(namespaceOf(pattern.o.v as string))) {
      return false;
    }
  }
  if (variant.pred && predicates && source.pred && !predicates.some(p => Object.hasOwn(source.pred!, p))) {
    return false;
  }
  if (variant.cls && typed && source.cls && !Object.hasOwn(source.cls, pattern.o.v as string)) {
    return false;
  }
  if (variant.prefix) {
    for (const position of [ 's', 'o' ] as const) {
      const term = pattern[position];
      if (term.t === 'iri' && !(position === 'o' && typed) &&
        !prefixesAt(source, pattern, position, variant.prefix).some(prefix => (term.v as string).startsWith(prefix))) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Removes sources that cannot contribute to a join because their IRIs cannot meet those of the other side.
 * A source that serves both patterns is always kept, since blank nodes join within one source.
 * Object-object joins are left alone, as literals can join across sources.
 */
function pruneJoins(query: Query, candidates: Set<number>[], sources: Prepared[], mode: PrefixMode): void {
  const cache = new Map<string, string[]>();
  const prefixes = (source: number, pattern: Pattern, position: Position): string[] => {
    const key = `${source} ${pattern.id} ${position}`;
    let value = cache.get(key);
    if (!value) {
      value = prefixesAt(sources[source], pattern, position, mode);
      cache.set(key, value);
    }
    return value;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of query.patterns) {
      for (const position of [ 's', 'o' ] as const) {
        if (pattern[position].t !== 'var') {
          continue;
        }
        for (const otherId of pattern.ctx) {
          const other = query.patterns[otherId];
          for (const otherPosition of [ 's', 'o' ] as const) {
            if (other[otherPosition].t !== 'var' || other[otherPosition].v !== pattern[position].v ||
              (position === 'o' && otherPosition === 'o')) {
              continue;
            }
            const reachable = [ ...new Set([ ...candidates[otherId] ].flatMap(s => prefixes(s, other, otherPosition))) ];
            if (reachable.includes('')) {
              continue;
            }
            for (const source of [ ...candidates[pattern.id] ]) {
              if (!candidates[otherId].has(source) && !overlaps(prefixes(source, pattern, position), reachable)) {
                candidates[pattern.id].delete(source);
                changed = true;
              }
            }
          }
        }
      }
    }
  }
}

// Unsound by design: a type triple and a property triple of one entity may live in different sources.
function prunePairs(query: Query, candidates: Set<number>[], sources: Prepared[]): void {
  for (const pattern of query.patterns) {
    const predicates = predicatesOf(pattern.p);
    if (pattern.s.t !== 'var' || !predicates || predicates.includes(RDF_TYPE)) {
      continue;
    }
    for (const otherId of pattern.ctx) {
      const other = query.patterns[otherId];
      if (isTyped(other) && other.s.t === 'var' && other.s.v === pattern.s.v) {
        for (const source of [ ...candidates[pattern.id] ]) {
          const pairs = sources[source].pairSet;
          if (pairs && !predicates.some(p => pairs.has(`${other.o.v as string} ${p}`))) {
            candidates[pattern.id].delete(source);
          }
        }
      }
    }
  }
}

// Unsound by design: when some source can answer both sides of a join, assume the join happens inside it.
function pruneLocal(query: Query, candidates: Set<number>[]): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of query.patterns) {
      for (const position of [ 's', 'o' ] as const) {
        if (pattern[position].t !== 'var') {
          continue;
        }
        for (const otherId of pattern.ctx) {
          const other = query.patterns[otherId];
          const joins = ([ 's', 'o' ] as const).some(otherPosition => other[otherPosition].t === 'var' &&
            other[otherPosition].v === pattern[position].v && !(position === 'o' && otherPosition === 'o'));
          const shared = [ ...candidates[pattern.id] ].filter(source => candidates[otherId].has(source));
          if (joins && shared.length > 0 && shared.length < candidates[pattern.id].size) {
            candidates[pattern.id] = new Set(shared);
            changed = true;
          }
        }
      }
    }
  }
}

export function select(query: Query, sources: Prepared[], variant: Variant): Set<number>[] {
  const candidates = query.patterns.map((pattern) => {
    const set = new Set<number>();
    for (const [ i, source ] of sources.entries()) {
      if (matches(source, pattern, variant)) {
        set.add(i);
      }
    }
    return set;
  });
  if (variant.prefix) {
    pruneJoins(query, candidates, sources, variant.prefix);
  }
  if (variant.pairs) {
    prunePairs(query, candidates, sources);
  }
  if (variant.local) {
    pruneLocal(query, candidates);
  }
  return candidates;
}

export function prepare(sources: Source[]): Prepared[] {
  return sources.map(source => ({
    ...source,
    predNs: source.pred && new Set(Object.keys(source.pred).map(namespaceOf)),
    clsNs: source.cls && new Set(Object.keys(source.cls).map(namespaceOf)),
    pairSet: source.pairs && new Set(source.pairs),
    rsAll: source.rs && Object.values(source.rs).reduce(commonPrefix, Object.values(source.rs)[0] ?? ''),
    roAll: source.ro && Object.values(source.ro).reduce(commonPrefix, Object.values(source.ro)[0] ?? ''),
  }));
}

export function loadSources(): Source[] {
  return JSON.parse(gunzipSync(readFileSync('data/index.json.gz')).toString());
}

export function truthKey(query: Query, pattern: Pattern): string | undefined {
  const url = pattern.truth ?? query.target;
  return URL.canParse(url) ? keyOf(url) : undefined;
}

if (import.meta.main) {
  const all = prepare(loadSources());
  const workload: Query[] = JSON.parse(readFileSync('data/workload.json', 'utf8'));
  const universes: Record<string, Prepared[]> = {
    all,
    listed: all.filter(source => source.pred && source.cls),
    ranged: all.filter(source => source.pred && source.cls && source.rs && source.ro),
    complete: all.filter(source => source.pred && source.cls && source.fs && source.fo),
  };
  const output: Record<string, unknown> = {};
  for (const [ universeName, sources ] of Object.entries(universes)) {
    const index = new Map(sources.map((source, i) => [ source.key, i ]));
    const patternSizes: Record<string, number[]> = {};
    const fanOut: Record<string, Record<string, number>> = {};
    const misses: unknown[] = [];
    const queries = workload.map((query) => {
      const truths = query.patterns.map(pattern => truthKey(query, pattern));
      const record = {
        id: query.id,
        group: query.group,
        federated: query.services.length > 0,
        patterns: query.patterns.length,
        truthEndpoints: new Set(truths).size,
        truthEndpointsIndexed: new Set(truths.filter(key => key && index.has(key))).size,
        v: {} as Record<string, { sources: number; assignments: number; missed: number; checked: number }>,
      };
      for (const variant of VARIANTS) {
        const candidates = select(query, sources, variant);
        let missed = 0;
        let checked = 0;
        for (const [ i, pattern ] of query.patterns.entries()) {
          (patternSizes[variant.name] ??= []).push(candidates[i].size);
          if (candidates[i].size > sources.length / 2) {
            const label = predicatesOf(pattern.p)?.join('|') ?? '(variable predicate)';
            (fanOut[variant.name] ??= {})[label] = (fanOut[variant.name][label] ?? 0) + 1;
          }
          const truth = truths[i] === undefined ? undefined : index.get(truths[i]);
          if (truth !== undefined) {
            checked++;
            if (!candidates[i].has(truth)) {
              missed++;
              if (misses.length < 5_000) {
                misses.push({ variant: variant.name, query: query.id, truth: truths[i], pattern });
              }
            }
          }
        }
        record.v[variant.name] = {
          sources: new Set(candidates.flatMap(set => [ ...set ])).size,
          assignments: candidates.reduce((sum, set) => sum + set.size, 0),
          missed,
          checked,
        };
      }
      return record;
    });
    output[universeName] = { sources: sources.length, queries, patternSizes, fanOut, misses };
    console.log(universeName, sources.length, 'sources');
  }
  writeFileSync('data/results.json', JSON.stringify(output));
}
