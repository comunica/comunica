// Applies the index to the example queries of the Comunica web client (query.comunica.dev).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { EndpointClient, keyOf, pool } from './client.ts';
import type { Run } from './execute.ts';
import { compare, makePicker, patchAssignment, run } from './execute.ts';
import type { Source } from './index-build.ts';
import { keyIndex } from './index-build.ts';
import { loadSources, prepare, select, VARIANTS } from './simulate.ts';
import type { Query } from './workload.ts';
import { extract, parse } from './workload.ts';

const DBPEDIA = 'https://dbpedia.org/sparql';
// SPARQL endpoints that serve the same dataset as an example's datasource.
export const EQUIVALENT: [RegExp, string | undefined][] = [
  [ /fragments\.dbpedia\.org|dbpedia\.org\/sparql/u, DBPEDIA ],
  [ /linkeddatafragments\.org\/lov/u, 'https://lov.okfn.org/dataset/lov/sparql' ],
  [ /query\.wikidata\.org/u, 'https://query.wikidata.org/sparql' ],
  [ /sparql\.uniprot\.org/u, 'https://sparql.uniprot.org/sparql' ],
  [ /sparql\.rhea-db\.org/u, 'https://sparql.rhea-db.org/sparql' ],
  [ /./u, undefined ],
];

interface Example { name: string; datasources: string[]; queryFormat: string; query: string }

export interface WebClientResult {
  name: string;
  datasources: string[];
  // Index keys of the intended sources, or null for a datasource that has no SPARQL endpoint in the index.
  intended: (string | null)[];
  patterns: number;
  error?: string;
  v: Record<string, { sources: number; maxPerPattern: number; empty: number; intendedKept: boolean }>;
  runs?: Record<string, Run>;
}

// DBpedia cuts its predicate scan off, so only its class list is known and its predicates stay a wildcard.
export async function dbpedia(): Promise<Source> {
  const file = 'data/webclient-dbpedia.json';
  if (!existsSync(file)) {
    const res = await new EndpointClient().select(DBPEDIA, 'SELECT DISTINCT ?c WHERE { ?s a ?c }', [[ 'c', 'uri' ]]);
    if (res.status !== 'ok' || res.truncated) {
      throw new Error(`DBpedia class list failed: ${res.status} ${res.error ?? ''}`);
    }
    writeFileSync(file, JSON.stringify({ key: keyOf(DBPEDIA), url: DBPEDIA,
      cls: Object.fromEntries(res.rows!.map(row => [ row[0], 0 ])) } satisfies Source));
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

if (import.meta.main) {
  const file = JSON.parse(readFileSync('data/webclient-queries.json', 'utf8'));
  const prefixes: Record<string, string> = file.prefixes;
  const examples: Example[] = file.queries.filter((example: Example) => example.queryFormat === 'sparql');
  const sources = prepare([ ...loadSources().filter(source => source.pred && source.cls), await dbpedia() ]);
  const byKey = keyIndex(sources);
  const execute = process.argv.includes('--run');
  if (execute) {
    patchAssignment();
    process.on('unhandledRejection', () => {});
    process.on('uncaughtException', error => console.error('uncaught:', String(error).slice(0, 120)));
  }
  const results: WebClientResult[] = [];
  await pool(examples, execute ? 3 : 1, async(example) => {
    const intended = example.datasources.map((datasource) => {
      const url = EQUIVALENT.find(([ pattern ]) => pattern.test(datasource))![1];
      const source = url === undefined ? undefined : byKey.get(keyOf(url));
      return source === undefined ? null : sources[source].key;
    });
    const result: WebClientResult = { name: example.name, datasources: example.datasources, intended, patterns: 0, v: {}};
    results.push(result);
    let query: Query;
    try {
      const { patterns, services } = extract(parse(example.query, prefixes));
      query = { id: example.name, group: 'webclient', target: '', services, patterns };
    } catch (error: unknown) {
      result.error = String((error as Error).message).split('\n')[0].slice(0, 100);
      return;
    }
    result.patterns = query.patterns.length;
    const wanted = intended.filter(key => key !== null).map(key => byKey.get(key)!);
    const chosen: Record<string, Set<number>[]> = {};
    for (const name of [ 'D', 'H', 'HL' ]) {
      const candidates = select(query, sources, VARIANTS.find(variant => variant.name === name)!);
      chosen[name] = candidates;
      const union = new Set(candidates.flatMap(set => [ ...set ]));
      result.v[name] = {
        sources: union.size,
        maxPerPattern: Math.max(0, ...candidates.map(set => set.size)),
        empty: candidates.filter(set => set.size === 0).length,
        intendedKept: wanted.length > 0 && wanted.every(source => union.has(source)),
      };
    }
    // Only examples whose datasources all have an indexed endpoint can be compared end to end.
    if (!execute || query.patterns.length === 0 || intended.length === 0 || intended.includes(null)) {
      return;
    }
    const variant = VARIANTS.find(candidate => candidate.name === 'H')!;
    const algebra = parse(example.query, prefixes, true);
    const kind = /\bask\b/iu.test(example.query) && !/\bselect\b/iu.test(example.query) ? 'ask' : 'select';
    const selected = [ ...new Set(chosen.H.flatMap(set => [ ...set ])) ].map(i => sources[i].url);
    const reference = await run(algebra, kind, wanted.map(i => sources[i].url));
    result.runs = { oracle: reference.run };
    const finish = (name: string, outcome: Awaited<ReturnType<typeof run>>): void => {
      if (reference.run.status === 'ok' && outcome.run.status === 'ok' && !reference.run.note && !outcome.run.note) {
        compare(outcome.run, outcome.rows, reference.rows);
      }
      result.runs![name] = outcome.run;
    };
    if (selected.length === 1) {
      finish('list', await run(algebra, kind, selected, undefined, true));
      result.runs.pattern = result.runs.local = result.runs.list;
    } else if (selected.length > 1) {
      finish('pattern', await run(algebra, kind, selected, makePicker(query, chosen.H, sources, byKey, variant), true));
      finish('local', await run(algebra, kind, selected, makePicker(query, chosen.HL, sources, byKey, variant), true));
      finish('list', await run(algebra, kind, selected, undefined, true));
    }
    console.log(example.name, Object.entries(result.runs)
      .map(([ name, outcome ]) => `${name}=${outcome.status}/${outcome.rows}r/${Math.round(outcome.ms / 1000)}s`).join(' '));
  });
  results.sort((a, b) => a.name.localeCompare(b.name));
  const out = execute ? 'data/webclient-execution.json' : 'data/webclient.json';
  writeFileSync(out, JSON.stringify(results, null, 1));
  const parsed = results.filter(result => !result.error && result.patterns > 0);
  const covered = parsed.filter(result => result.intended.length > 0 && !result.intended.includes(null));
  console.log(`${examples.length} SPARQL examples; ${parsed.length} parsed; ` +
    `${covered.length} with all datasources in the index; ${sources.length} sources`);
  console.table(covered.map(result => ({ name: result.name.slice(0, 44), patterns: result.patterns,
    D: result.v.D.sources, H: result.v.H.sources, HL: result.v.HL.sources, maxH: result.v.H.maxPerPattern,
    kept: result.v.H.intendedKept })));
  process.exit(0);
}

