// eslint-disable-next-line import/no-nodejs-modules
import { existsSync, readdirSync, readFileSync } from 'node:fs';

// eslint-disable-next-line import/no-nodejs-modules
import * as Path from 'node:path';

// eslint-disable-next-line import/no-nodejs-modules
import { constants, gzipSync } from 'node:zlib';
import { formatRatio } from './performanceComparison';

/**
 * A bundle size, in the format of the customSmallerIsBetter tool of github-action-benchmark.
 */
export interface IBundleSizeEntry {
  name: string;
  unit: string;
  value: number;
}

export type BundleSizeMetric = 'minified' | 'gzipped';

/**
 * The sizes of a bundle on one side of the comparison, where a metric is undefined if it is missing.
 */
export type IBundleSizes = Partial<Record<BundleSizeMetric, number>>;

/**
 * A bundle compared across both sides, where a side is undefined if the bundle is missing there.
 */
export interface IBundleSizeRow {
  bundle: string;
  head: IBundleSizes | undefined;
  base: IBundleSizes | undefined;
}

export interface IBundleSizeComparisonOptions {
  headSha: string;
  baseSha: string;
}

/**
 * The bundle file that each bundler emits in the package directory of an engine.
 */
export const BUNDLE_FILES: [string, string][] = [
  [ 'webpack', 'comunica-browser.js' ],
  [ 'vite', 'comunica-browser-vite.js' ],
];

const ENTRY_NAME_REGEX = /^(.*) - (minified|gzipped)$/u;

/**
 * Measure the browser bundles of all engines in a monorepo, of which the bundles have been built.
 * @param monorepoPath The path to the monorepo.
 */
export function measureBundleSizes(monorepoPath: string): IBundleSizeEntry[] {
  const enginesPath = Path.join(monorepoPath, 'engines');
  const entries = readdirSync(enginesPath)
    .sort((left, right) => left.localeCompare(right))
    .flatMap(engine => BUNDLE_FILES.flatMap(([ bundler, file ]) => {
      const path = Path.join(enginesPath, engine, file);
      if (!existsSync(path)) {
        return [];
      }
      const contents = readFileSync(path);
      const bundle = `${engine} (${bundler})`;
      return [
        { name: `${bundle} - minified`, unit: 'bytes', value: contents.length },
        {
          name: `${bundle} - gzipped`,
          unit: 'bytes',
          value: gzipSync(contents, { level: constants.Z_BEST_COMPRESSION }).length,
        },
      ];
    }));
  if (entries.length === 0) {
    throw new Error(`No browser bundles were found in ${enginesPath}`);
  }
  return entries;
}

function splitBytes(bytes: number, signed: boolean): [ string, string ] {
  const sign = signed && bytes > 0 ? '+' : '';
  if (Math.abs(bytes) < 1000) {
    return [ `${sign}${bytes}`, 'B' ];
  }
  return [ `${sign}${(bytes / 1000).toFixed(2)}`, 'kB' ];
}

/**
 * Format a size in bytes, or in kB with two decimals from 1000 bytes onwards.
 * @param bytes The size in bytes.
 * @param signed If positive sizes must be prefixed with a plus sign.
 */
export function formatBytes(bytes: number, signed = false): string {
  return splitBytes(bytes, signed).join(' ');
}

function groupByBundle(entries: IBundleSizeEntry[]): Map<string, IBundleSizes> {
  const bundles = new Map<string, IBundleSizes>();
  for (const entry of entries) {
    const match = ENTRY_NAME_REGEX.exec(entry.name);
    if (match) {
      const sizes = bundles.get(match[1]) ?? {};
      sizes[<BundleSizeMetric> match[2]] = entry.value;
      bundles.set(match[1], sizes);
    }
  }
  return bundles;
}

/**
 * Combine the entries of both sides into rows, one per bundle.
 * @param headEntries The bundle sizes of the pull request.
 * @param baseEntries The bundle sizes of the base commit.
 */
export function getRows(headEntries: IBundleSizeEntry[], baseEntries: IBundleSizeEntry[]): IBundleSizeRow[] {
  const headBundles = groupByBundle(headEntries);
  const baseBundles = groupByBundle(baseEntries);
  return [ ...new Set([ ...headBundles.keys(), ...baseBundles.keys() ]) ]
    .map(bundle => ({ bundle, head: headBundles.get(bundle), base: baseBundles.get(bundle) }));
}

function formatCell(sizes: IBundleSizes | undefined): string {
  if (sizes?.minified === undefined) {
    return 'missing';
  }
  const [ value, unit ] = splitBytes(sizes.minified, false);
  const gzipped = sizes.gzipped === undefined ? '' : ` (${formatBytes(sizes.gzipped)} gzipped)`;
  return `\`${value}\` ${unit}${gzipped}`;
}

function formatRatioCell(row: IBundleSizeRow): string {
  const head = row.head?.minified;
  const base = row.base?.minified;
  if (head === undefined || base === undefined) {
    return 'n/a';
  }
  const change = head === base ? '' : ` (${formatBytes(head - base, true)})`;
  return `\`${formatRatio(head, base)}\`${change}`;
}

/**
 * Render the bundle size comparison of a pull request, in the layout of the performance comparison.
 * @param headEntries The bundle sizes of the pull request.
 * @param baseEntries The bundle sizes of the base commit.
 * @param options The commits that are compared.
 */
export function renderBundleSizeComment(
  headEntries: IBundleSizeEntry[],
  baseEntries: IBundleSizeEntry[],
  options: IBundleSizeComparisonOptions,
): string {
  return [
    '<!-- bundle-size-comparison -->',
    '',
    '# Bundle sizes',
    '',
    `| Bundle | Current: ${options.headSha} | Base: ${options.baseSha} | Ratio |`,
    '|-|-|-|-|',
    ...getRows(headEntries, baseEntries).map(row => `| ${[
      `\`${row.bundle}\``,
      formatCell(row.head),
      formatCell(row.base),
      formatRatioCell(row),
    ].join(' | ')} |`),
    '',
  ].join('\n');
}
