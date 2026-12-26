// Runs workload queries with and without the fix prototypes, on the same endpoints, one run at a time.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { QueryEngine } from '@comunica/query-sparql';
import { keyOf } from './client.ts';
import type { Executed, Run } from './execute.ts';
import { compare, loadJobs, makePicker, patchAssignment, run, stripServices, termOf, withPrefixes } from './execute.ts';
import { applyFixes } from './fixes.ts';
import { keyIndex } from './index-build.ts';
import { loadSources, overlaps, prefixesAt, prepare, select, VARIANTS } from './simulate.ts';
import { dbpedia, EQUIVALENT } from './webclient.ts';
import type { Query } from './workload.ts';
import { extract, parse } from './workload.ts';

interface Config {
  name: string;
  // oracle: the ground-truth endpoints. top3: the three sources that match most patterns. pattern: all selected.
  mode: 'oracle' | 'top3' | 'pattern';
  // Fix 1.
  voidFix?: boolean;
  // Fix 2. Without it, pattern runs answer for a failing endpoint in the HTTP layer of the harness.
  lenient?: boolean;
  strict?: boolean;
  // Fix 3 and its index-informed variant.
  distribute?: number;
  strategy?: 'full' | 'chain';
  index?: boolean;
}

const BUDGET = Number(process.env.BUDGET ?? 32);
// Runs with fixes come first, so that warm endpoint caches favour the runs without them.
const CONFIGS: Config[] = [
  { name: 'oracle+1+3', mode: 'oracle', voidFix: true, distribute: BUDGET },
  { name: 'oracle+1', mode: 'oracle', voidFix: true },
  { name: 'oracle', mode: 'oracle' },
  { name: 'top3+1+2+3+index', mode: 'top3', voidFix: true, lenient: true, distribute: BUDGET, index: true },
  { name: 'top3+1+2+3', mode: 'top3', voidFix: true, lenient: true, distribute: BUDGET },
  { name: 'top3+1+2', mode: 'top3', voidFix: true, lenient: true },
  { name: 'top3', mode: 'top3' },
  { name: 'pattern+1+2+3+index', mode: 'pattern', voidFix: true, lenient: true, distribute: BUDGET, index: true },
  { name: 'pattern+1+2+3', mode: 'pattern', voidFix: true, lenient: true, distribute: BUDGET },
  { name: 'pattern+1+2', mode: 'pattern', voidFix: true, lenient: true },
  { name: 'pattern', mode: 'pattern' },
  { name: 'pattern-strict', mode: 'pattern', strict: true },
];

process.on('unhandledRejection', () => {});
process.on('uncaughtException', error => console.error('uncaught:', String(error).slice(0, 120)));
const out = process.env.OUT ?? 'data/fix-experiment.json';
const wanted = new Set((process.env.CONFIGS ?? CONFIGS.map(config => config.name).join(',')).split(','));
const [ part, parts ] = (process.argv[2] ?? '0/1').split('/').map(Number);

// Cardinalities are cached per source, so runs with and without fix 1 use separate engines.
const engines = [ new QueryEngine(), new QueryEngine() ];
for (const engine of engines) {
  patchAssignment(engine);
  applyFixes(engine);
}

const variant = VARIANTS.find(candidate => candidate.name === 'H')!;
// WEBCLIENT=1 runs the example queries of the Comunica web client instead, with DBpedia added to the sources.
const webclient = Boolean(process.env.WEBCLIENT);
const sources = prepare([ ...loadSources().filter(source => source.pred && source.cls), ...webclient ? [ await dbpedia() ] : [] ]);
const byKey = keyIndex(sources);
const size = sources.map(source => Object.values(source.pred ?? {}).reduce((sum, count) => sum + count, 0));

// Two patterns of different sources can only join on an IRI that both sources can hold at that position.
function compatible(a: any, urlA: string, b: any, urlB: string): boolean {
  const sourceA = byKey.get(keyOf(urlA));
  const sourceB = byKey.get(keyOf(urlB));
  if (a.type !== 'pattern' || b.type !== 'pattern' || sourceA === undefined || sourceB === undefined) {
    return true;
  }
  const [ patternA, patternB ] = [ a, b ].map(operation => ({
    id: -1,
    truth: null,
    ctx: [],
    s: termOf(operation.subject),
    p: termOf(operation.predicate),
    o: termOf(operation.object),
  }));
  for (const positionA of [ 's', 'o' ] as const) {
    for (const positionB of [ 's', 'o' ] as const) {
      const [ termA, termB ] = [ patternA[positionA], patternB[positionB] ];
      if (termA.t !== 'var' || termB.t !== 'var' || termA.v !== termB.v || (positionA === 'o' && positionB === 'o')) {
        continue;
      }
      const prefixesA = prefixesAt(sources[sourceA], patternA, positionA, 'best');
      const prefixesB = prefixesAt(sources[sourceB], patternB, positionB, 'best');
      // An empty list can come from an incomplete scan, so it does not exclude anything.
      if (prefixesA.length > 0 && prefixesB.length > 0 && !overlaps(prefixesA, prefixesB)) {
        return false;
      }
    }
  }
  return true;
}

interface Task {
  record: Executed;
  query: Query;
  candidates: Set<number>[];
  kind: string;
  // The query without SERVICE clauses.
  stripped: any;
  // The query as written, and the endpoints it is written for.
  reference: string | object;
  referenceSources: string[];
  unlimited?: string;
}

function workloadTasks(): Task[] {
  const previous: Record<string, Executed> = JSON.parse(readFileSync('data/execution.json', 'utf8'));
  const usable = (id: string): boolean => previous[id]?.runs.reference.status === 'ok' && previous[id].runs.reference.rows > 0;
  return loadJobs(sources, byKey, variant).filter(job => usable(job.record.id))
    .map(({ example, query, record, candidates }) => ({
      record,
      query,
      candidates,
      kind: example.kind,
      stripped: stripServices(example),
      reference: withPrefixes(example),
      referenceSources: [ example.target! ],
      unlimited: record.limited ? withPrefixes(example).replace(/\blimit\s+\d+\s*$/iu, '') : undefined,
    }));
}

// Web client examples that Comunica answered with rows on their intended endpoints.
function webclientTasks(): Task[] {
  const file = JSON.parse(readFileSync('data/webclient-queries.json', 'utf8'));
  const previous: any[] = JSON.parse(readFileSync('data/webclient-execution.json', 'utf8'));
  const tasks: Task[] = [];
  for (const example of file.queries) {
    const before = previous.find(result => result.name === example.name)?.runs?.oracle;
    const intended: (string | undefined)[] = example.datasources
      .map((datasource: string) => EQUIVALENT.find(([ pattern ]) => pattern.test(datasource))![1]);
    if (example.queryFormat !== 'sparql' || before?.status !== 'ok' || before.rows === 0 ||
      intended.some(url => !url || !byKey.has(keyOf(url)))) {
      continue;
    }
    const { patterns, services } = extract(parse(example.query, file.prefixes));
    const query: Query = { id: example.name, group: 'webclient', target: '', services, patterns };
    const algebra = parse(example.query, file.prefixes, true);
    tasks.push({
      record: {
        id: example.name,
        group: 'webclient',
        kind: 'select',
        federated: intended.length > 1,
        // Rows of a LIMIT query are compared as they are: one endpoint returns them in a stable order.
        limited: false,
        patterns: patterns.length,
        truth: intended.map(url => keyOf(url!)),
        selected: 0,
        maxPerPattern: 0,
        truthSelected: true,
        runs: {},
      },
      query,
      candidates: select(query, sources, variant),
      kind: 'select',
      stripped: algebra,
      reference: algebra,
      referenceSources: intended.map(url => sources[byKey.get(keyOf(url!))!].url),
    });
  }
  return tasks;
}

const all = (webclient ? webclientTasks() : workloadTasks()).sort((a, b) => a.record.id.localeCompare(b.record.id));
const kind = process.env.KIND;
const jobs = all.filter(job => !kind || (kind === 'federated') === job.record.federated)
  .filter(job => !process.env.ONLY || new RegExp(process.env.ONLY, 'u').test(job.record.id))
  .filter((_, i) => i % parts === part).slice(0, Number(process.env.MAX ?? 1e9));
const done: Record<string, Executed> = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
console.log(`${all.length} queries with a usable reference; running ${jobs.length}, ${Object.keys(done).length} already done`);

let completed = 0;
for (const { query, record, candidates, kind: form, stripped, reference: asWritten, referenceSources, unlimited } of jobs) {
  if (done[record.id]) {
    continue;
  }
  // Timed-out runs keep memory, so a wrapper script restarts the process after a few queries.
  if (completed >= Number(process.env.BATCH ?? 1e9)) {
    process.exit(3);
  }
  const urlOf = (key: string): string => sources[byKey.get(key)!].url;
  const selectedIds = [ ...new Set(candidates.flatMap(set => [ ...set ])) ];
  const selected = selectedIds.map(i => sources[i].url);
  // Sources ranked by the number of patterns they can match, then by size.
  const coverage = (id: number): number => candidates.filter(set => set.has(id)).length;
  const top = [ ...selectedIds ].sort((a, b) => coverage(b) - coverage(a) || size[b] - size[a]).slice(0, 3);
  (record as any).truthInTop = record.truth.every(key => top.includes(byKey.get(key)!));
  const reference = await run(asWritten as any, form, referenceSources);
  record.runs = { reference: reference.run };
  // A query with LIMIT may return any of its rows, so its results are checked against the result without LIMIT.
  let full: Awaited<ReturnType<typeof run>> | undefined;
  if (unlimited && reference.run.status === 'ok') {
    full = await run(unlimited, form, referenceSources);
    record.runs['reference-unlimited'] = full.run;
  }
  for (const config of CONFIGS) {
    if (!wanted.has(config.name) || reference.run.status !== 'ok' || (config.mode === 'oracle' && !record.federated) ||
      (config.mode !== 'oracle' && selected.length < 2)) {
      continue;
    }
    const fixes = config.lenient || config.distribute ?
        { lenient: config.lenient, identifyTimeout: 8000, distribute: config.distribute, strategy: config.strategy, compatible: config.index ? compatible : undefined } :
      undefined;
    const result = await run(
      stripped,
      form,
      config.mode === 'oracle' ? record.truth.map(urlOf) : (config.mode === 'top3' ? top.map(i => sources[i].url) : selected),
      config.mode === 'oracle' ? undefined : makePicker(query, candidates, sources, byKey, variant),
      config.mode !== 'oracle' && !config.lenient && !config.strict,
      { engine: engines[config.voidFix ? 1 : 0], voidFix: config.voidFix, fixes },
    );
    if (result.run.status === 'ok' && !reference.run.note && !result.run.note) {
      if (!record.limited) {
        compare(result.run, result.rows, reference.rows);
      } else if (full?.run.status === 'ok' && !full.run.note) {
        compare(result.run, result.rows, full.rows);
        (result.run as any).limitValid = result.run.distinctExtra === 0 && result.run.rows === reference.run.rows;
      }
    }
    record.runs[config.name] = result.run;
  }
  done[record.id] = record;
  writeFileSync(out, JSON.stringify(done));
  completed++;
  const brief = ([ name, result ]: [ string, Run ]): string =>
    `${name}=${result.status}/${result.rows}r/${Math.round(result.ms / 1000)}s/${result.requests}q` +
    `${(result as any).limitValid === undefined ? '' : `/limit ${(result as any).limitValid ? 'valid' : 'invalid'}`}` +
    `${result.distinctExact === undefined || record.limited ? '' : result.exact ? '/exact' : result.distinctExact ? '/distinct-exact' : `/recall ${result.distinctRecall?.toFixed(2)}`}`;
  console.log(`${record.id} sel=${record.selected} ${Object.entries(record.runs).map(brief).join(' ')}`);
}
process.exit(0);
