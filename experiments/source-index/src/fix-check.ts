// Controlled checks of the three fix prototypes, each on a small query.
import { writeFileSync } from 'node:fs';
import { QueryEngine } from '@comunica/query-sparql';
import type { RunOptions } from './execute.ts';
import { run } from './execute.ts';
import { applyFixes } from './fixes.ts';

const UNIPROT = 'https://sparql.uniprot.org/sparql';
const RHEA = 'https://sparql.rhea-db.org/sparql';
const BGEE = 'https://www.bgee.org/sparql/';
const PREFIXES = `PREFIX up: <http://purl.uniprot.org/core/>
PREFIX rh: <http://rdf.rhea-db.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX taxon: <http://purl.uniprot.org/taxonomy/>
`;

const stock = new QueryEngine();
const fixed = new QueryEngine();
applyFixes(fixed);

const results: unknown[] = [];

async function check(label: string, query: string, sources: string[], options: RunOptions): Promise<void> {
  const { run: result } = await run(PREFIXES + query, 'select', sources, undefined, false, options);
  const [ check, engine ] = [ label.slice(0, label.lastIndexOf(': ')), label.slice(label.lastIndexOf(': ') + 2) ];
  results.push({ check, engine, status: result.status, error: result.error, rows: result.rows, requests: result.requests, ms: result.ms });
  console.log(`${label}: ${result.status}, ${result.rows} rows, ${result.requests} requests, ` +
    `${(result.ms / 1000).toFixed(1)} s${result.error ? `, ${result.error.slice(0, 110)}` : ''}` +
    `${result.fixes ? ` ${JSON.stringify(result.fixes)}` : ''}`);
}

const only = process.argv[2];
if (!only || only === '1') {
  const query = 'SELECT * WHERE { ?u a up:Protein } LIMIT 3';
  const label = 'Fix 1: three proteins from UniProt, with Bgee as second source';
  await check(`${label}: stock`, query, [ UNIPROT, BGEE ], { engine: stock });
  await check(`${label}: fix 1`, query, [ UNIPROT, BGEE ], { engine: fixed, voidFix: true });
}
if (!only || only === '2') {
  const query = 'SELECT * WHERE { ?r rdfs:subClassOf rh:Reaction ; rh:accession ?id } LIMIT 5';
  const sources = [ RHEA, BGEE ];
  for (const [ label, status ] of [[ 'HTTP 500', 500 ], [ 'HTTP 403', 403 ], [ 'a network error', 0 ], [ 'nothing', -1 ]] as const) {
    const inject = { 'www.bgee.org': status };
    const name = `Fix 2: five reactions from Rhea, second source answers with ${label}`;
    await check(`${name}: stock`, query, sources, { engine: stock, inject });
    await check(`${name}: fix 2`, query, sources, { engine: fixed, inject, fixes: { lenient: true }, httpTimeout: 10_000 });
  }
}
if (!only || only === '3') {
  const query = `SELECT ?protein ?rhea ?equation WHERE {
    ?protein up:reviewed true ; up:organism taxon:83333 ; up:annotation ?a .
    ?a up:catalyticActivity ?activity . ?activity up:catalyzedReaction ?rhea .
    ?rhea rh:equation ?equation ; rh:status rh:Approved ; rdfs:label ?label . }`;
  const label = 'Fix 3: E. coli enzymes and their reactions, over UniProt and Rhea';
  await check(`${label}: stock`, query, [ UNIPROT, RHEA ], { engine: stock });
  await check(`${label}: fixes 1 and 3`, query, [ UNIPROT, RHEA ], { engine: fixed, voidFix: true, fixes: { distribute: 32 }});
}
if (!only) {
  writeFileSync('data/fix-check.json', JSON.stringify(results, null, 1));
}
process.exit(0);
