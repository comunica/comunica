// Merges endpoint URLs from IndeGx catalogs, SPARQLES and the SIB example queries, then tests liveness.
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { EndpointClient, keyOf, pool, USER_AGENT } from './client.ts';

const INDEGX = '/home/user/wimmics/indegx/catalogs/*.ttl';
const EXAMPLES = '/home/user/sib-swiss/sparql-examples/examples/**/*.ttl';
const OUT = 'data/seeds.json';

interface Attempt { url: string; status: string; http?: number; elapsed: number; error?: string }
export interface Seed {
  urls: string[];
  origins: string[];
  alive: boolean;
  url?: string;
  hasData?: boolean;
  server?: string;
  attempts: Attempt[];
}

function collect(extra: string[]): Record<string, Seed> {
  const found: Record<string, Seed> = {};
  const add = (raw: string, origin: string): void => {
    const url = raw.trim().replace(/\?query=.*$/u, '');
    if (!/^https?:\/\/[^\s/]+/u.test(url) || !URL.canParse(url)) {
      return;
    }
    const entry = found[keyOf(url)] ??= { urls: [], origins: [], alive: false, attempts: []};
    if (!entry.urls.includes(url)) {
      entry.urls.push(url);
    }
    if (!entry.origins.includes(origin)) {
      entry.origins.push(origin);
    }
  };
  for (const file of globSync(EXAMPLES)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/schema:target\s+<([^>]+)>/gu)) {
      add(match[1], 'sib-examples');
    }
    for (const match of text.matchAll(/SERVICE\s+<([^>]+)>/giu)) {
      add(match[1], 'sib-examples');
    }
  }
  for (const file of globSync(INDEGX)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/(?:sparqlEndpoint|sd:endpoint|endpointUR[LI])>?\s+<([^>]+)>/giu)) {
      add(match[1], 'indegx');
    }
  }
  for (const url of extra) {
    add(url, 'sparqles');
  }
  return found;
}

function variants(urls: string[]): string[] {
  const out = [ ...urls ].sort((a, b) => Number(b.startsWith('https')) - Number(a.startsWith('https')));
  for (const url of [ ...out ]) {
    const alt = url.replace(/^http:/u, 'https:');
    if (!out.includes(alt)) {
      out.push(alt);
    }
  }
  return out;
}

async function liveness(client: EndpointClient, seed: Seed, timeoutMs: number): Promise<void> {
  seed.attempts = [];
  for (const url of variants(seed.urls)) {
    const res = await client.ask(url, 'ASK { ?s ?p ?o }', { timeoutMs, maxBytes: 1_000_000 });
    seed.attempts.push({ url, status: res.status, http: res.http, elapsed: res.elapsed, error: res.error });
    if (res.status === 'ok') {
      seed.alive = true;
      seed.url = res.finalUrl ?? url;
      seed.hasData = res.boolean;
      seed.server = res.headers.server;
      return;
    }
  }
}

const sparqles: string[] = await fetch('https://sparqles.ai.wu.ac.at/api/endpoint/list', {
  headers: { 'user-agent': USER_AGENT },
  signal: AbortSignal.timeout(60_000),
}).then(async response => (await response.json() as { uri: string }[]).map(entry => entry.uri))
  .catch((error: Error) => {
    console.error('SPARQLES list failed:', error.message);
    return [];
  });
const seeds = collect(sparqles);
const client = new EndpointClient();
console.log(`${Object.keys(seeds).length} distinct endpoint keys`);
let done = 0;
await pool(Object.values(seeds), 24, async(seed) => {
  await liveness(client, seed, 30_000);
  if (++done % 100 === 0) {
    console.log(`${done} checked`);
    writeFileSync(OUT, JSON.stringify(seeds, null, 1));
  }
});
// Slow or flaky endpoints get a second, gentler attempt.
const retry = Object.values(seeds).filter(seed => !seed.alive &&
  /timeout|reset|terminated|socket|http_error:(?:406|429|400|500)/u
    .test(`${seed.attempts[0]?.status}:${seed.attempts[0]?.http} ${seed.attempts[0]?.error}`));
console.log(`${retry.length} to retry`);
await pool(retry, 6, seed => liveness(client, seed, 60_000));
writeFileSync(OUT, JSON.stringify(seeds, null, 1));
const alive = Object.values(seeds).filter(seed => seed.alive);
console.log(`${alive.length} alive; ${alive.filter(seed => seed.hasData).length} non-empty`);
process.exit(0);
