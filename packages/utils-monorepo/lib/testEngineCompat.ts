// eslint-disable-next-line import/no-nodejs-modules
import { exec as exec0, execFile as execFile0 } from 'node:child_process';

// eslint-disable-next-line import/no-nodejs-modules
import * as Os from 'node:os';

// eslint-disable-next-line import/no-nodejs-modules
import * as Path from 'node:path';

// eslint-disable-next-line import/no-nodejs-modules
import * as util from 'node:util';
import { emptyDir, readdir, readFile } from 'fs-extra';
import semver from 'semver';

const exec = util.promisify(exec0);
const execFile = util.promisify(execFile0);

/**
 * Runs a query over an in-memory store with the engine instantiated from the engine-default.js passed as argument.
 */
const QUERY_SCRIPT = `
const { QueryEngineBase } = require('@comunica/actor-init-query');
const { DataFactory } = require('rdf-data-factory');
const { RdfStore } = require('rdf-stores');
const DF = new DataFactory();
const store = RdfStore.createDefault();
store.addQuad(DF.quad(DF.namedNode('ex:s'), DF.namedNode('ex:p'), DF.namedNode('ex:o')));
new QueryEngineBase(require(process.argv[1])())
  .queryBindings('SELECT * WHERE { ?s ?p ?o }', { sources: [ store ] })
  .then(bindingsStream => bindingsStream.toArray())
  .then(bindings => {
    if (bindings.length !== 1) {
      throw new Error('Expected 1 result, but got ' + bindings.length);
    }
  });
`;

/**
 * Instantiates the engine from the engine-default.js passed as argument.
 */
const INSTANTIATE_SCRIPT = 'require(process.argv[1])();';

/**
 * This will validate if all previously published engines of the current major version
 * still work with the packages in this monorepo.
 * Published engines contain an engine-default.js file into which the constructor arguments of all actors are compiled,
 * while they depend on their actors via caret ranges.
 * So a fresh install of an older engine combines its old engine-default.js with the newest actors,
 * which breaks if an actor now requires a constructor argument that older engines do not pass.
 * The Components.js default of a parameter does not help here, as it is only applied when compiling a config.
 * Concretely, this will iterate over all engines in the current monorepo,
 * download the engine-default.js file of each previously published version within the current major version,
 * and instantiate it with the packages of this monorepo.
 * For query engines, a query is executed as well.
 * This script will throw an error as soon as one of these engines fails.
 *
 * @param monorepoDir A monorepo directory.
 */
export async function testEngineCompat(monorepoDir: string): Promise<void> {
  const folders = await readdir(Path.join(monorepoDir, 'engines'), { withFileTypes: true });
  for (const folder of folders) {
    if (folder.isDirectory()) {
      const packageJson = JSON.parse(await readFile(Path.join(folder.parentPath, folder.name, 'package.json'), 'utf8'));
      if (packageJson.files.includes('engine-default.js')) {
        await testPreviousVersionsOfEngine(monorepoDir, packageJson);
      }
    }
  }
}

async function testPreviousVersionsOfEngine(monorepoDir: string, packageJson: any): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(`Testing engine ${packageJson.name}`);

  let versions: string[];
  try {
    // A single version is returned as a string instead of an array
    versions = [ JSON.parse((await exec(`npm view ${packageJson.name} versions --json`, { encoding: 'utf8' })).stdout) ]
      .flat();
  } catch (error: unknown) {
    if (!(<Error> error).message.includes('E404')) {
      throw error;
    }
    // eslint-disable-next-line no-console
    console.log(`  Skipping, as '${packageJson.name}' was not published yet`);
    return;
  }

  const range = `>=${semver.major(packageJson.version)}.0.0 <=${packageJson.version}`;
  const isQueryEngine = Boolean(packageJson.dependencies?.['@comunica/actor-init-query']);
  for (const version of versions.filter(version => semver.satisfies(version, range))) {
    await testEngine(monorepoDir, packageJson.name, version, isQueryEngine);
  }
}

async function testEngine(
  monorepoDir: string,
  engineName: string,
  version: string,
  isQueryEngine: boolean,
): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(`  Testing '${engineName}' at version ${version}`);
  const downloadPath = Path.join(Os.tmpdir(), 'comunica-test-previous-engine-defaults');
  await emptyDir(downloadPath);
  const [{ filename }] = JSON.parse((await exec(
    `npm pack ${engineName}@${version} --json`,
    { cwd: downloadPath, encoding: 'utf8' },
  )).stdout);
  await exec(`tar -xzf ${filename} package/engine-default.js`, { cwd: downloadPath, encoding: 'utf8' });

  // The downloaded file is outside of the monorepo, so NODE_PATH makes its imports resolve to the monorepo packages
  const engineDefaultPath = Path.join(downloadPath, 'package', 'engine-default.js');
  try {
    await execFile(
      process.execPath,
      [ '-e', isQueryEngine ? QUERY_SCRIPT : INSTANTIATE_SCRIPT, engineDefaultPath ],
      {
        cwd: downloadPath,
        encoding: 'utf8',
        env: { ...process.env, NODE_PATH: Path.join(monorepoDir, 'node_modules') },
      },
    );
  } catch (error: unknown) {
    throw new Error(`'${engineName}' at version ${version} fails with the packages in this monorepo.
Its engine-default.js only passes the actor constructor arguments that existed in that version,
so actor constructor arguments added within a major version must fall back to their default in code.
${(<Error> error).message}`);
  }
}
