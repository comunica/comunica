// Counts classes and predicates that an endpoint holds but that Comunica's VoID estimator reports as absent.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ActorRdfMetadataExtractVoid } from '@comunica/actor-rdf-metadata-extract-void';
import { ActionContext, Bus } from '@comunica/core';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory, Parser } from 'n3';
import { pool, USER_AGENT } from './client.ts';
import { setVoidFix } from './fixes.ts';
import { loadSources } from './simulate.ts';

const CACHE = 'data/crawl/descriptions';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const factory = new AlgebraFactory(DataFactory as any);
const actor = new ActorRdfMetadataExtractVoid({ name: 'void', bus: new Bus({ name: 'bus' }) } as any);
mkdirSync(CACHE, { recursive: true });

async function description(url: string, file: string): Promise<string> {
  if (existsSync(file)) {
    return readFileSync(file, 'utf8');
  }
  let text = '';
  try {
    const response = await fetch(url, {
      headers: { accept: 'text/turtle', 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(60_000),
    });
    text = response.ok && /turtle/u.test(response.headers.get('content-type') ?? '') ? await response.text() : '';
  } catch {
    // An endpoint without a description is recorded as such.
  }
  writeFileSync(file, text);
  return text;
}

async function estimates(text: string, url: string, patterns: any[]): Promise<{ sum: number; exact: boolean }[] | undefined> {
  let quads: any[];
  try {
    quads = new Parser({ baseIRI: url }).parse(text);
  } catch {
    return undefined;
  }
  const { Readable } = await import('node:stream');
  const output: any = await actor.run({ url, metadata: Readable.from(quads), requestTime: 0, context: new ActionContext() } as any);
  const datasets: any[] | undefined = output.metadata.datasets;
  if (!datasets) {
    return undefined;
  }
  // Mirrors QuerySourceSparql: all graphs with a union default graph, else the default graph only.
  const union = quads.some(quad => quad.object.value === 'http://www.w3.org/ns/sparql-service-description#UnionDefaultGraph');
  const defaultGraph = quads.find(quad => quad.predicate.value === 'http://www.w3.org/ns/sparql-service-description#defaultGraph')?.object.value;
  const used = datasets.filter(dataset => union || (defaultGraph && dataset.uri.endsWith(defaultGraph)));
  return Promise.all(patterns.map(async(pattern) => {
    const cards = await Promise.all(used.map(dataset => dataset.getCardinality(pattern)));
    return { sum: cards.reduce((total, card) => total + card.value, 0), exact: cards.every(card => card.type === 'exact') };
  }));
}

const sources = loadSources().filter(source => source.pred && source.cls);
const rows: any[] = [];
await pool(sources, 8, async(source) => {
  const text = await description(source.url, `${CACHE}/${encodeURIComponent(source.key)}.ttl`);
  const v = DataFactory.variable;
  const classes = Object.keys(source.cls!);
  const predicates = Object.keys(source.pred!);
  const patterns = [
    ...classes.map(cls => factory.createPattern(v('s'), DataFactory.namedNode(RDF_TYPE), DataFactory.namedNode(cls))),
    ...predicates.map(predicate => factory.createPattern(v('s'), DataFactory.namedNode(predicate), v('o'))),
  ];
  const row: any = { source: source.url, classes: classes.length, predicates: predicates.length, described: false };
  for (const [ label, fixed ] of [[ 'stock', false ], [ 'fixed', true ], [ 'verify', 'verify' ]] as const) {
    setVoidFix(fixed);
    const result = text ? await estimates(text, source.url, patterns) : undefined;
    if (result) {
      row.described = true;
      const zero = result.map(estimate => estimate.sum === 0);
      row[label] = {
        classesDropped: zero.slice(0, classes.length).filter(Boolean).length,
        predicatesDropped: zero.slice(classes.length).filter(Boolean).length,
      };
    }
  }
  rows.push(row);
});
writeFileSync('data/void-audit.json', JSON.stringify(rows.sort((a, b) => a.source.localeCompare(b.source)), null, 1));
const described = rows.filter(row => row.described);
console.log(`${rows.length} sources, ${described.length} with a VoID description that Comunica uses`);
for (const row of described) {
  const show = (key: string): string => [ 'stock', 'fixed', 'verify' ].map(label => row[label][key]).join(' -> ');
  console.log(`${row.source}: classes wrongly empty ${show('classesDropped')} of ${row.classes}, ` +
    `predicates ${show('predicatesDropped')} of ${row.predicates}`);
}
