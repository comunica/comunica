#!/usr/bin/env node

// eslint-disable-next-line import/no-nodejs-modules
import { spawnSync } from 'node:child_process';

// eslint-disable-next-line import/no-nodejs-modules
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

// eslint-disable-next-line import/no-nodejs-modules
import { dirname, resolve } from 'node:path';

import type { IExplainingEngine, IExplainOptions, IQueryPlanRun } from '../lib/queryPlans';
import {
  compareQueryPlans,
  explainQueries,
  getOutcome,
  isQueryPlanChanged,
  parseSource,
  readQueries,
  renderQueryPlanReport,
} from '../lib/queryPlans';

const USAGE = `Usage:
  query-plans explain [--invalidate-cache] <engine dir> <queries dir> <output file> <timeout s> <type@source>...
  query-plans compare <head sha> <base sha> <CI run URL> <output file> [<name> <head file> <base file>]...
A source has a type, as in file@data.nt or sparql@http://localhost:3000/sparql.
--invalidate-cache invalidates the HTTP cache before each query, as the Comunica command line does with -i.
The environment variable COMUNICA_CONFIG selects another config for the engine.
`;
const WORKER_FLAG = '--worker';
const INVALIDATE_CACHE_FLAG = '--invalidate-cache';
// A worker exits with this code after a timeout, so that a new worker continues with the next query
const TIMEOUT_EXIT_CODE = 3;

interface IEngineModule {
  QueryEngine: new() => IExplainingEngine;
  QueryEngineFactory: new() => { create: (options: { configPath: string }) => Promise<IExplainingEngine> };
}

function load(file: string): IQueryPlanRun {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { results: {}};
}

function save(file: string, run: IQueryPlanRun): void {
  writeFileSync(`${file}.tmp`, JSON.stringify(run));
  renameSync(`${file}.tmp`, file);
}

interface IExplainArgs extends IExplainOptions {
  engineDir: string;
  queriesDir: string;
  outputFile: string;
}

function parseExplainArgs(args: string[]): IExplainArgs {
  const invalidateCache = args[0] === INVALIDATE_CACHE_FLAG;
  const [ engineDir, queriesDir, outputFile, timeout, ...sources ] = invalidateCache ? args.slice(1) : args;
  if (!engineDir || !queriesDir || !outputFile || !(Number(timeout) > 0) || sources.length === 0) {
    throw new Error(USAGE);
  }
  return {
    engineDir,
    queriesDir,
    outputFile,
    sources: sources.map(parseSource),
    timeout: Number(timeout) * 1_000,
    invalidateCache,
  };
}

async function work(args: string[]): Promise<void> {
  const { engineDir, queriesDir, outputFile, ...options } = parseExplainArgs(args);
  // eslint-disable-next-line ts/no-var-requires, ts/no-require-imports
  const { QueryEngine, QueryEngineFactory }: IEngineModule = require(resolve(engineDir));
  const configPath = process.env.COMUNICA_CONFIG;
  const engine = configPath ? await new QueryEngineFactory().create({ configPath }) : new QueryEngine();
  const run = load(outputFile);
  const timedOut = await explainQueries(
    engine,
    readQueries(queriesDir),
    run,
    options,
    explained => save(outputFile, explained),
  );
  // Exits explicitly, as a query that timed out keeps the process alive
  process.exit(timedOut ? TIMEOUT_EXIT_CODE : 0);
}

function explain(args: string[]): void {
  const { outputFile } = parseExplainArgs(args);
  mkdirSync(dirname(outputFile), { recursive: true });
  let status: number | null;
  do {
    const child = spawnSync(
      process.execPath,
      [ ...process.execArgv, __filename, WORKER_FLAG, ...args ],
      { stdio: 'inherit' },
    );
    status = child.status;
    if (status !== 0 && status !== TIMEOUT_EXIT_CODE) {
      throw new Error(`Explaining failed with ${child.error?.message ?? child.signal ?? status}`);
    }
  } while (status === TIMEOUT_EXIT_CODE);
  const results = Object.values(load(outputFile).results);
  const count = (outcome: string): number => results.filter(result => getOutcome(result) === outcome).length;
  process.stderr.write(`Explained ${results.length} queries: ${count('plan')} plans, ${count('timeout')} timeouts, ${count('error')} errors\n`);
}

function compare(args: string[]): void {
  const [ headSha, baseSha, runUrl, outputFile, ...combinations ] = args;
  if (!headSha || !baseSha || !runUrl || !outputFile || combinations.length % 3 !== 0) {
    throw new Error(USAGE);
  }
  const comparisons = [];
  for (let i = 0; i < combinations.length; i += 3) {
    const [ name, headFile, baseFile ] = combinations.slice(i, i + 3);
    comparisons.push(compareQueryPlans(name, load(headFile), load(baseFile)));
  }
  writeFileSync(outputFile, renderQueryPlanReport(comparisons, { headSha, baseSha, runUrl }));
  process.stdout.write(`${isQueryPlanChanged(comparisons) ? 'changed' : 'unchanged'}\n`);
}

function fail(error: Error): void {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}

const [ command, ...args ] = process.argv.slice(2);
if (command === WORKER_FLAG) {
  work(args).then(undefined, (error: Error) => {
    process.stderr.write(`${error.stack}\n`);
    process.exit(1);
  });
} else {
  try {
    if (command === 'explain') {
      explain(args);
    } else if (command === 'compare') {
      compare(args);
    } else {
      throw new Error(USAGE);
    }
  } catch (error: unknown) {
    fail(<Error> error);
  }
}
