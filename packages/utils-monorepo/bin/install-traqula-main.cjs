#!/usr/bin/env node
/**
 * Clones and builds the main branch of Traqula next to this repository if it is not built there yet,
 * so that the `link:` resolutions of the root package.json point to it.
 */
/* eslint-disable import/no-nodejs-modules, ts/no-require-imports, ts/no-var-requires */
const { execSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

const traqulaDirectory = join(__dirname, '..', '..', '..', '..', 'traqula');
if (!existsSync(join(traqulaDirectory, 'packages', 'core', 'dist'))) {
  if (!existsSync(traqulaDirectory)) {
    execSync(`git clone --depth 1 https://github.com/comunica/traqula.git "${traqulaDirectory}"`, { stdio: 'inherit' });
  }
  execSync('yarn install --frozen-lockfile', { cwd: traqulaDirectory, stdio: 'inherit' });
}
