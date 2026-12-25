// Extracts index material from each live endpoint: one request at a time per host, resumable per endpoint.
import { createHash } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Kind, Outcome } from './client.ts';
import { EndpointClient, pool, sleep, USER_AGENT } from './client.ts';
import type { Seed } from './seeds.ts';

// Virtuoso rejects regexes that can match the empty string, hence + and not *.
const NS = 'BIND(REPLACE(STR(?x), "[^/#]+$", "") AS ?ns)';
export const QUERIES: Record<string, [string, [string, Kind][]]> = {
  P1: [ 'SELECT ?p (COUNT(*) AS ?n) WHERE { ?s ?p ?o } GROUP BY ?p', [[ 'p', 'uri' ], [ 'n', 'int' ]]],
  P2: [ 'SELECT DISTINCT ?p WHERE { ?s ?p ?o }', [[ 'p', 'uri' ]]],
  C1: [ 'SELECT ?c (COUNT(*) AS ?n) WHERE { ?s a ?c } GROUP BY ?c', [[ 'c', 'uri' ], [ 'n', 'int' ]]],
  C2: [ 'SELECT DISTINCT ?c WHERE { ?s a ?c }', [[ 'c', 'uri' ]]],
  FS: [ `SELECT ?p ?ns (COUNT(*) AS ?n) WHERE { ?x ?p ?o FILTER(isIRI(?x)) ${NS} } GROUP BY ?p ?ns`,
    [[ 'p', 'uri' ], [ 'ns', 'str' ], [ 'n', 'int' ]]],
  FO: [ `SELECT ?p ?ns (COUNT(*) AS ?n) WHERE { ?s ?p ?x FILTER(isIRI(?x)) ${NS} } GROUP BY ?p ?ns`,
    [[ 'p', 'uri' ], [ 'ns', 'str' ], [ 'n', 'int' ]]],
  ES: [ `SELECT ?ns (COUNT(*) AS ?n) WHERE { ?x ?p ?o FILTER(isIRI(?x)) ${NS} } GROUP BY ?ns`,
    [[ 'ns', 'str' ], [ 'n', 'int' ]]],
  EO: [ `SELECT ?ns (COUNT(*) AS ?n) WHERE { ?s ?p ?x FILTER(isIRI(?x)) ${NS} } GROUP BY ?ns`,
    [[ 'ns', 'str' ], [ 'n', 'int' ]]],
  G: [ 'SELECT ?c ?p (COUNT(*) AS ?n) WHERE { ?s a ?c . ?s ?p ?o } GROUP BY ?c ?p',
    [[ 'c', 'uri' ], [ 'p', 'uri' ], [ 'n', 'int' ]]],
  // Lexical range of subject and object IRIs per predicate: a cheaper stand-in for the prefix scans.
  RS: [ 'SELECT ?p (MIN(STR(?x)) AS ?lo) (MAX(STR(?x)) AS ?hi) WHERE { ?x ?p ?o FILTER(isIRI(?x)) } GROUP BY ?p',
    [[ 'p', 'uri' ], [ 'lo', 'str' ], [ 'hi', 'str' ]]],
  RO: [ 'SELECT ?p (MIN(STR(?x)) AS ?lo) (MAX(STR(?x)) AS ?hi) WHERE { ?s ?p ?x FILTER(isIRI(?x)) } GROUP BY ?p',
    [[ 'p', 'uri' ], [ 'lo', 'str' ], [ 'hi', 'str' ]]],
};
const OUT_DIR = 'data/crawl';

export interface CrawlResult {
  key: string;
  url: string;
  server?: string;
  origins: string[];
  started: number;
  duration: number;
  selfDescription: Record<string, Record<string, unknown>>;
  queries: Record<string, Outcome>;
}

export function fileOf(key: string): string {
  return `${OUT_DIR}/${createHash('sha1').update(key).digest('hex').slice(0, 16)}.json.gz`;
}

const complete = (res?: Outcome): boolean => res?.status === 'ok' && !res.truncated;

async function selfDescription(url: string): Promise<CrawlResult['selfDescription']> {
  const out: CrawlResult['selfDescription'] = {};
  const targets = { sd: url, wellKnownVoid: `${new URL(url).origin}/.well-known/void` };
  for (const [ name, target ] of Object.entries(targets)) {
    try {
      const response = await fetch(target, {
        headers: { accept: 'text/turtle, application/rdf+xml;q=0.8', 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(20_000),
      });
      const text = (await response.text()).slice(0, 3_000_000);
      const ctype = response.headers.get('content-type') ?? '';
      out[name] = {
        http: response.status,
        ctype: ctype.slice(0, 60),
        bytes: text.length,
        isRdf: /turtle|rdf\+xml|n-triples|ld\+json/u.test(ctype),
        hasSd: text.includes('sparql-service-description'),
        hasVoid: text.includes('rdfs.org/ns/void'),
        hasPropertyPartition: text.includes('propertyPartition'),
        hasClassPartition: text.includes('classPartition'),
        hasUriSpace: text.includes('uriSpace'),
      };
    } catch (error: unknown) {
      out[name] = { error: (error as Error).name };
    }
    await sleep(1_000);
  }
  return out;
}

async function extract(client: EndpointClient, key: string, seed: Seed): Promise<void> {
  const path = fileOf(key);
  if (existsSync(path)) {
    return;
  }
  const url = seed.url!;
  const queries: Record<string, Outcome> = {};
  const run = async(name: string): Promise<Outcome> => {
    const res = await client.select(url, QUERIES[name][0], QUERIES[name][1]);
    delete res.finalUrl;
    queries[name] = res;
    await sleep(1_000);
    return res;
  };
  const started = Date.now();
  const description = await selfDescription(url);
  if (!complete(await run('P1'))) {
    await run('P2');
  }
  if (!complete(await run('C1'))) {
    await run('C2');
  }
  // A source that cannot finish a plain predicate scan will not finish the heavier scans either.
  if ([ queries.P1, queries.P2 ].some(res => res && res.status !== 'timeout')) {
    const subjects = await run('FS');
    const objects = await run('FO');
    if (!complete(subjects)) {
      await run('ES');
    }
    if (!complete(objects)) {
      await run('EO');
    }
    await run('G');
  } else {
    for (const name of [ 'FS', 'FO', 'ES', 'EO', 'G' ]) {
      queries[name] = { status: 'skipped_after_scan_timeout', truncated: false, elapsed: 0, bytes: 0, headers: {}};
    }
  }
  const result: CrawlResult = {
    key,
    url,
    server: seed.server,
    origins: seed.origins,
    started,
    duration: (Date.now() - started) / 1_000,
    selfDescription: description,
    queries,
  };
  writeFileSync(`${path}.tmp`, gzipSync(JSON.stringify(result)));
  renameSync(`${path}.tmp`, path);
  const summary = Object.entries(queries)
    .map(([ name, res ]) => `${name}:${res.status.slice(0, 4)}${res.truncated ? '~' : ''}`).join(' ');
  console.log(`${key}  ${result.duration.toFixed(0)}s  ${summary}`);
}

// Runs extra queries on endpoints that were crawled before and that could finish a predicate scan.
async function addQueries(client: EndpointClient, names: string[]): Promise<void> {
  const byHost = new Map<string, string[]>();
  for (const file of globSync(`${OUT_DIR}/*.json.gz`)) {
    const host = new URL((JSON.parse(gunzipSync(readFileSync(file)).toString()) as CrawlResult).url).host;
    byHost.set(host, [ ...byHost.get(host) ?? [], file ]);
  }
  await pool([ ...byHost.values() ], 24, async(files) => {
    for (const file of files) {
      const result = JSON.parse(gunzipSync(readFileSync(file)).toString()) as CrawlResult;
      const todo = names.filter(name => !(name in result.queries));
      if (todo.length === 0 || ![ result.queries.P1, result.queries.P2 ].some(complete)) {
        continue;
      }
      for (const name of todo) {
        const res = await client.select(result.url, QUERIES[name][0], QUERIES[name][1]);
        delete res.finalUrl;
        result.queries[name] = res;
        await sleep(1_000);
      }
      writeFileSync(`${file}.tmp`, gzipSync(JSON.stringify(result)));
      renameSync(`${file}.tmp`, file);
      console.log(`${result.key}  ${todo.map(name => `${name}:${result.queries[name].status.slice(0, 4)}` +
        `:${result.queries[name].elapsed.toFixed(0)}s`).join(' ')}`);
    }
  });
}

if (import.meta.main && process.argv[2] === '--add') {
  await addQueries(new EndpointClient(), process.argv[3].split(','));
  console.log('DONE');
  process.exit(0);
}

if (import.meta.main) {
  mkdirSync(OUT_DIR, { recursive: true });
  const seeds: Record<string, Seed> = JSON.parse(readFileSync('data/seeds.json', 'utf8'));
  const only = new Set(process.argv.slice(2));
  const byHost = new Map<string, [string, Seed][]>();
  for (const [ key, seed ] of Object.entries(seeds).sort()) {
    if (seed.alive && seed.hasData && (only.size === 0 || only.has(key))) {
      const host = new URL(seed.url!).host;
      byHost.set(host, [ ...byHost.get(host) ?? [], [ key, seed ]]);
    }
  }
  console.log(`${[ ...byHost.values() ].flat().length} endpoints on ${byHost.size} hosts`);
  const client = new EndpointClient();
  await pool([ ...byHost.values() ], 24, async(endpoints) => {
    for (const [ key, seed ] of endpoints) {
      await extract(client, key, seed).catch((error: Error) => console.log('FAILED', key, error.message));
    }
  });
  console.log('DONE');
  process.exit(0);
}
