#!/usr/bin/env node

// eslint-disable-next-line import/no-nodejs-modules
import { readFileSync, writeFileSync } from 'node:fs';
import {
  compareArchitectures,
  extractArchitecture,
  isArchitectureChanged,
  renderArchitectureReport,
} from '../lib/architectureImpact';

const USAGE = `Usage:
  architecture-impact extract <monorepo dir>
  architecture-impact compare <head JSON> <base JSON> <head sha> <base sha> <output file>
`;

const [ command, ...args ] = process.argv.slice(2);
if (command === 'extract' && args.length === 1) {
  process.stdout.write(`${JSON.stringify(extractArchitecture(args[0]), null, 2)}\n`);
} else if (command === 'compare' && args.length === 5) {
  const [ headFile, baseFile, headSha, baseSha, outputFile ] = args;
  const comparison = compareArchitectures(
    JSON.parse(readFileSync(headFile, 'utf8')),
    JSON.parse(readFileSync(baseFile, 'utf8')),
  );
  writeFileSync(outputFile, renderArchitectureReport(comparison, { headSha, baseSha }));
  process.stdout.write(`${isArchitectureChanged(comparison) ? 'changed' : 'unchanged'}\n`);
} else {
  process.stderr.write(USAGE);
  process.exit(1);
}
