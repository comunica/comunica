// Tests whether simple source rankings put the ground-truth endpoint first among the index candidates.
import { readFileSync, writeFileSync } from 'node:fs';
import { authorityOf, keyIndex } from './index-build.ts';
import { isTyped, loadSources, predicatesOf, prepare, select, truthKey, VARIANTS } from './simulate.ts';
import type { Pattern, Query } from './workload.ts';

type Prepared = ReturnType<typeof prepare>[number];

const authorities = (...layers: (Record<string, string[] | string> | string[] | undefined)[]): Set<string> =>
  new Set(layers.flatMap(layer => (Array.isArray(layer) ? layer : Object.values(layer ?? {}).flat()))
    .filter(prefix => prefix.length > 0).map(authorityOf));

// PageRank over "source A has object IRIs in an authority where source B has subjects".
function pageRank(sources: Prepared[]): number[] {
  const subjects = sources.map(source => authorities(source.fs, source.rs, source.es));
  const objects = sources.map(source => authorities(source.fo, source.ro, source.eo));
  const owners = new Map<string, number[]>();
  subjects.forEach((set, i) => set.forEach(authority => owners.set(authority, [ ...owners.get(authority) ?? [], i ])));
  // An authority shared by many sources says little about any one of them.
  const edges = sources.map((_, from) => {
    const out = new Map<number, number>();
    for (const authority of objects[from]) {
      const targets = (owners.get(authority) ?? []).filter(to => to !== from);
      targets.forEach(to => out.set(to, (out.get(to) ?? 0) + 1 / targets.length));
    }
    return out;
  });
  let rank = sources.map(() => 1 / sources.length);
  for (let iteration = 0; iteration < 50; iteration++) {
    const next = sources.map(() => 0.15 / sources.length);
    edges.forEach((out, from) => {
      const total = [ ...out.values() ].reduce((sum, weight) => sum + weight, 0);
      if (total === 0) {
        next.forEach((_, to) => { next[to] += 0.85 * rank[from] / sources.length; });
      } else {
        out.forEach((weight, to) => { next[to] += 0.85 * rank[from] * weight / total; });
      }
    });
    rank = next;
  }
  return rank;
}

function tripleCount(source: Prepared, pattern: Pattern): number {
  if (isTyped(pattern)) {
    return source.cls?.[pattern.o.v as string] ?? 0;
  }
  return Math.max(0, ...(predicatesOf(pattern.p) ?? []).map(predicate => source.pred?.[predicate] ?? 0));
}

if (import.meta.main) {
  const sources = prepare(loadSources()).filter(source => source.pred && source.cls);
  const index = keyIndex(sources);
  const workload: Query[] = JSON.parse(readFileSync('data/workload.json', 'utf8'));
  const variant = VARIANTS.find(candidate => candidate.name === 'D')!;
  const rank = pageRank(sources);
  const size = sources.map(source => Object.values(source.pred!).reduce((sum, count) => sum + count, 0));
  const hasCounts = sources.map(source => Object.values(source.pred!).some(count => count > 0));
  const sizeMax = Math.max(...size);
  // Fixed pseudo-random tie-breaker.
  const noise = sources.map((_, i) => ((i * 2_654_435_761) % 1_000_003) / 1_000_004);
  const linked = sources.filter(source => source.fo ?? source.ro ?? source.eo).length;

  type Scorer = (source: number, pattern: Pattern, coverage: number[]) => number;
  const scorers: Record<string, Scorer> = {
    'Triples with the predicate or class': (source, pattern) => tripleCount(sources[source], pattern),
    'Source size (triples)': source => size[source],
    PageRank: source => rank[source],
    'Query coverage (patterns the source can match)': (source, _, coverage) => coverage[source],
    'Query coverage, then PageRank': (source, _, coverage) => coverage[source] + rank[source],
    'Query coverage, then source size': (source, _, coverage) => coverage[source] + size[source] / (sizeMax + 1),
    'Query coverage, then random': (source, _, coverage) => coverage[source] + noise[source],
  };
  const stats: Record<string, { positions: number[]; all: number; allCounts: number[] }> = {};
  let patterns = 0;
  let candidatesTotal = 0;
  const queryHits: Record<string, number[]> = {};
  let queries = 0;
  for (const query of workload) {
    const truths = query.patterns.map(pattern => index.get(truthKey(query, pattern)!));
    if (truths.includes(undefined)) {
      continue;
    }
    const candidates = select(query, sources, variant);
    if (!query.patterns.every((_, i) => candidates[i].has(truths[i]!))) {
      continue;
    }
    queries++;
    const coverage = sources.map((_, source) => candidates.filter(set => set.has(source)).length);
    const union = [ ...new Set(candidates.flatMap(set => [ ...set ])) ];
    const needed = new Set(truths as number[]);
    for (const [ name, scorer ] of Object.entries(scorers)) {
      // Position of the truth endpoint among the candidates of each pattern; ties count as the worst position.
      for (const [ i, pattern ] of query.patterns.entries()) {
        if (candidates[i].size < 2) {
          continue;
        }
        const own = scorer(truths[i]!, pattern, coverage);
        const position = [ ...candidates[i] ].filter(other => scorer(other, pattern, coverage) >= own).length;
        (stats[name] ??= { positions: [], all: 0, allCounts: []}).positions.push(position);
      }
      // Query level: how many top-ranked sources are needed to include every truth endpoint.
      if (union.length > 1 && !name.startsWith('Triples')) {
        const pattern = query.patterns[0];
        const worst = Math.max(...[ ...needed ].map(truth =>
          union.filter(other => scorer(other, pattern, coverage) >= scorer(truth, pattern, coverage)).length));
        (queryHits[name] ??= []).push(worst);
      }
    }
    for (const [ i ] of query.patterns.entries()) {
      if (candidates[i].size >= 2) {
        patterns++;
        candidatesTotal += candidates[i].size;
      }
    }
  }
  const share = (values: number[], limit: number): string =>
    `${(100 * values.filter(value => value <= limit).length / values.length).toFixed(1)}%`;
  const median = (values: number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
  const output = {
    sources: sources.length,
    sourcesWithCounts: hasCounts.filter(Boolean).length,
    sourcesWithLinkData: linked,
    queries,
    patterns,
    meanCandidates: candidatesTotal / patterns,
    topPageRank: sources.map((source, i) => [ source.key, rank[i] ] as const).sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([ key, value ]) => [ key, Number(value.toFixed(4)) ]),
    perPattern: Object.entries(stats).map(([ name, { positions }]) => ({
      ranking: name, first: share(positions, 1), top3: share(positions, 3), top5: share(positions, 5),
      median: median(positions),
    })),
    perQuery: Object.entries(queryHits).map(([ name, worst ]) => ({
      ranking: name, queries: worst.length, top1: share(worst, 1), top3: share(worst, 3), top5: share(worst, 5),
      top10: share(worst, 10), median: median(worst),
    })),
  };
  writeFileSync('data/ranking.json', JSON.stringify(output, null, 1));
  console.log(output.sources, 'sources;', output.sourcesWithCounts, 'with counts;', linked, 'with link data;',
    queries, 'queries;', patterns, 'patterns with at least 2 candidates; mean candidates', output.meanCandidates.toFixed(1));
  console.table(output.perPattern);
  console.table(output.perQuery);
  console.log(output.topPageRank);
}
