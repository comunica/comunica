#!/usr/bin/env node

// eslint-disable-next-line import/no-nodejs-modules
import cluster from 'node:cluster';

// eslint-disable-next-line import/no-nodejs-modules
import { resolve } from 'node:path';

import { createFileServer } from '../lib/performanceFileServer';

/**
 * The parts of HttpServiceSparqlEndpoint of @comunica/actor-init-query that are used here.
 */
interface IHttpServiceSparqlEndpoint {
  runArgsInProcess: (
    argv: string[],
    stdout: NodeJS.WritableStream,
    stderr: NodeJS.WritableStream,
    moduleRootPath: string,
    env: NodeJS.ProcessEnv,
    defaultConfigPath: string,
    exit: (code: number) => void,
  ) => Promise<void>;
}

// Starts the SPARQL endpoint of an engine, together with an HTTP server for the files in a directory,
// which supports range requests and delays every response, so that the engine can query them as remote files.
// The engine is loaded from its directory, just like performance-ingestion does, so that it is not a dependency.
const usage = 'Usage: performance-endpoint-file-server <engine dir> <file dir> <file port> <delay in ms> ' +
  '[SPARQL endpoint options]\n';
const [ engineDir, fileDir, filePort, delay, ...args ] = process.argv.slice(2);
if (!engineDir || !fileDir || !Number.isInteger(Number(filePort)) || !(Number(delay) >= 0)) {
  process.stderr.write(usage);
  process.exit(1);
}

// Only the primary process serves the files, as the workers of the endpoint would otherwise all bind the same port
if (cluster.isPrimary) {
  const server = createFileServer(fileDir, Number(delay)).listen(Number(filePort));
  // The endpoint stops on SIGINT by disconnecting its workers, which an open server would prevent
  process.once('SIGINT', () => {
    server.close();
    server.closeAllConnections();
  });
}

const engineRoot = resolve(engineDir);
// Resolved from the engine, which depends on it, so that the endpoint of the given engine is started
const actorInitQuery = '@comunica/actor-init-query';
// eslint-disable-next-line ts/no-var-requires, ts/no-require-imports
const { HttpServiceSparqlEndpoint }: { HttpServiceSparqlEndpoint: IHttpServiceSparqlEndpoint } = require(
  require.resolve(actorInitQuery, { paths: [ engineRoot ]}),
);
HttpServiceSparqlEndpoint.runArgsInProcess(
  args,
  process.stdout,
  process.stderr,
  `${engineRoot}/`,
  process.env,
  `${engineRoot}/config/config-default.json`,
  code => process.exit(code),
).catch((error: Error) => process.stderr.write(`${error.message}\n`));
