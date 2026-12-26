// Checks index decisions against live ASK queries on a random sample.
import { readFileSync, writeFileSync } from 'node:fs';
import { EndpointClient, pool, sleep } from './client.ts';
import { isTyped, loadSources, matches, predicatesOf, prepare, truthKey, VARIANTS } from './simulate.ts';
import type { Pattern, Query, Term } from './workload.ts';

const SAMPLE = 500;
const variant = (name: string) => VARIANTS.find(v => v.name === name)!;

// Deterministic sampling keeps reruns comparable.
function sample<T>(items: T[], n: number): T[] {
  let state = 42;
  const random = (): number => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
  const copy = [ ...items ];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ copy[i], copy[j] ] = [ copy[j], copy[i] ];
  }
  return copy.slice(0, n);
}

// Literals lost their datatype and language during parsing, so they are relaxed to variables.
function toAsk(pattern: Pattern): string {
  const render = (term: Term, name: string): string => term.t === 'iri' ? `<${term.v as string}>` : `?${name}`;
  const predicates = predicatesOf(pattern.p);
  const predicate = predicates ? predicates.map(p => `<${p}>`).join('|') : '?p';
  return `ASK { ${render(pattern.s, 's')} ${predicate} ${render(pattern.o, 'o')} }`;
}

const sources = prepare(loadSources());
const workload: Query[] = JSON.parse(readFileSync('data/workload.json', 'utf8'));
const unique = new Map<string, { pattern: Pattern; federated: boolean }>();
for (const query of workload) {
  for (const pattern of query.patterns) {
    const ask = toAsk(pattern);
    const known = unique.get(ask);
    unique.set(ask, { pattern, federated: (known?.federated ?? false) || query.services.length > 0 });
  }
}

interface Check { kind: 'excluded' | 'bound' | 'missed'; ask: string; source: number; keptByF?: boolean; answer?: boolean | null }
const excluded: Check[] = [];
const bound: Check[] = [];
for (const [ ask, { pattern, federated }] of unique) {
  const hasBoundTerm = pattern.s.t === 'iri' || (pattern.o.t === 'iri' && !isTyped(pattern));
  for (const [ i, source ] of sources.entries()) {
    // Only decisions that rest on complete layers say something about index correctness.
    if (!source.pred || (isTyped(pattern) && !source.cls)) {
      continue;
    }
    if (!matches(source, pattern, variant('D'))) {
      excluded.push({ kind: 'excluded', ask, source: i });
    } else if (federated && hasBoundTerm && predicatesOf(pattern.p)) {
      bound.push({ kind: 'bound', ask, source: i, keptByF: matches(source, pattern, variant('H')) });
    }
  }
}
// Every ground-truth pattern that the index sends elsewhere is checked at its own endpoint.
const missed: Check[] = [];
const seenMisses = new Set<string>();
for (const query of workload) {
  for (const pattern of query.patterns) {
    const key = truthKey(query, pattern);
    const source = sources.findIndex(candidate => candidate.key === key || candidate.aliases?.includes(key!));
    const id = `${source} ${toAsk(pattern)}`;
    if (source >= 0 && !seenMisses.has(id) && !matches(sources[source], pattern, variant('H'))) {
      seenMisses.add(id);
      missed.push({ kind: 'missed', ask: toAsk(pattern), source });
    }
  }
}
const checks = [ ...sample(excluded, SAMPLE), ...sample(bound, SAMPLE), ...missed ];
console.log(`${unique.size} unique patterns; ${excluded.length} exclusions and ${bound.length} bound-term candidates; ` +
  `checking ${checks.length}`);

const client = new EndpointClient();
const byHost = new Map<string, Check[]>();
for (const check of checks) {
  const host = new URL(sources[check.source].url).host;
  byHost.set(host, [ ...byHost.get(host) ?? [], check ]);
}
await pool([ ...byHost.values() ], 24, async(hostChecks) => {
  for (const check of hostChecks) {
    const res = await client.ask(sources[check.source].url, check.ask, { timeoutMs: 30_000, maxBytes: 1_000_000 });
    check.answer = res.status === 'ok' ? res.boolean! : null;
    await sleep(500);
  }
});

const of = (kind: Check['kind']): Check[] => checks.filter(check => check.kind === kind && check.answer !== null);
const falseNegatives = of('excluded').filter(check => check.answer);
const boundChecks = of('bound');
const boundFalse = boundChecks.filter(check => !check.answer);
const summary: [string, string | number][] = [
  [ 'Unique triple patterns in the workload', unique.size ],
  [ 'Sampled (pattern, source) pairs that variant D excludes, answered by the endpoint', of('excluded').length ],
  [ 'Of those, pairs where the endpoint does have a match (index false negatives)', falseNegatives.length ],
  [ 'Sampled pairs with a bound subject or object that variant D keeps, answered by the endpoint', boundChecks.length ],
  [ 'Of those, pairs where the endpoint has no match (index false positives)', boundFalse.length ],
  [ 'Of those false positives, pairs that variant H already removes', boundFalse.filter(check => !check.keptByF).length ],
  [ 'Pairs with a real match that variant H wrongly removes',
    boundChecks.filter(check => check.answer && !check.keptByF).length ],
  [ 'Ground-truth patterns that variant H sends away from their own endpoint (unique), answered', of('missed').length ],
  [ 'Of those, the endpoint really has a match (index error)', of('missed').filter(check => check.answer).length ],
  [ 'Of those, the endpoint has no match (stale query or virtual predicate)',
    of('missed').filter(check => !check.answer).length ],
  [ 'ASK queries that failed or timed out', checks.filter(check => check.answer === null).length ],
];
writeFileSync('data/validation.json', JSON.stringify({
  summary,
  falseNegatives: falseNegatives.map(check => ({ ask: check.ask, source: sources[check.source].key })),
  missedWithMatch: of('missed').filter(check => check.answer)
    .map(check => ({ ask: check.ask, source: sources[check.source].key })),
  wronglyRemovedByH: boundChecks.filter(check => check.answer && !check.keptByF)
    .map(check => ({ ask: check.ask, source: sources[check.source].key })),
}, null, 1));
console.table(summary);
process.exit(0);
