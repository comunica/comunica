/* eslint-disable import/no-nodejs-modules */
const { execFileSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } = require('node:fs');
const { join, resolve, sep } = require('node:path');
const { parseArgs } = require('node:util');
/* eslint-enable import/no-nodejs-modules */
const { TestSuiteRunner } = require('rdf-test-suite');
const knownFailures = require('./xpath-known-failures');
// The test suite to run: a commit of its repository, of which dist/ is published at its URL.
// Renovate bumps the commit to the latest commit on main (see renovate.json): update the known failures along with it.
const { repository: TESTS_REPOSITORY, commit: TESTS_COMMIT, url: TESTS_URL } = require('./xpath-test-suite.json');

// Results depend on the host time zone (e.g., op-subtract-dates-yielding-DTD-8), so fix it to that of CI
process.env.TZ = 'UTC';

const MANIFEST_URLS = [ 'manifest.ttl', 'extensions.ttl', 'errors.ttl' ].map(manifest => `${TESTS_URL}${manifest}`);
const CACHE_PATH = join(__dirname, '../../../.rdf-test-suite-cache/');
const TESTS_PATH = join(CACHE_PATH, `sparql-manifest-xpath-tests-${TESTS_COMMIT}`);

/**
 * Check out dist/ of the test suite at TESTS_COMMIT into TESTS_PATH, unless that was done before.
 * The suite consists of thousands of files, which GitHub Pages refuses to serve one by one after a few thousand
 * requests, while a shallow fetch of the repository is a single request.
 */
function checkOutTests() {
  if (existsSync(TESTS_PATH)) {
    return;
  }
  const repositoryPath = mkdtempSync(join(CACHE_PATH, 'sparql-manifest-xpath-tests-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: repositoryPath, stdio: 'inherit' });
    git('init', '--quiet');
    git('fetch', '--quiet', '--depth=1', TESTS_REPOSITORY, TESTS_COMMIT);
    git('checkout', '--quiet', 'FETCH_HEAD', '--', 'dist');
    renameSync(join(repositoryPath, 'dist'), TESTS_PATH);
  } finally {
    rmSync(repositoryPath, { recursive: true, force: true });
  }
}

/**
 * Run the XPath test suite on the engine given as argument, optionally filtered with --test-regex.
 * Known failures (see xpath-known-failures.js for why) are reported as skipped, and warned about once they pass.
 */
async function main() {
  const { values: { 'test-regex': testRegex }, positionals: [ enginePath ] } = parseArgs({
    allowPositionals: true,
    options: { 'test-regex': { type: 'string' }},
  });
  mkdirSync(CACHE_PATH, { recursive: true });
  checkOutTests();
  const engine = require(resolve(enginePath));
  const runner = new TestSuiteRunner();
  const config = {
    testRegex: testRegex && new RegExp(testRegex, 'u'),
    timeOutDuration: 3000,
    urlToFileMapping: `${TESTS_URL}~${TESTS_PATH}${sep}`,
  };
  const results = [];
  for (const manifestUrl of MANIFEST_URLS) {
    results.push(...await runner.runManifest(manifestUrl, engine, config));
  }

  const runtime = process.versions.bun ? 'bun' : 'node';
  const knownFailureNames = new Set(knownFailures
    .filter(({ runtimes }) => !runtimes || runtimes.includes(runtime))
    .flatMap(({ tests }) => tests));
  const passingKnownFailures = results.filter(({ ok, test }) => ok && knownFailureNames.has(test.name));
  for (const result of results) {
    if (!result.ok && knownFailureNames.has(result.test.name)) {
      result.skipped = true;
    }
  }
  runner.resultsToText(process.stdout, results, false);
  // GitHub Actions annotations show up on the run without failing it
  const warningPrefix = process.env.GITHUB_ACTIONS ? '::warning::' : 'Warning: ';
  for (const { test } of passingKnownFailures) {
    process.stdout.write(`${warningPrefix}${test.name} passes, so it can be removed from the known failures\n`);
  }
  if (results.some(({ ok, skipped }) => !ok && !skipped)) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
