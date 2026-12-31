import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as Path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { IBundleSizeEntry } from '../lib/bundleSizes';
import {
  formatBytes,
  getRows,
  measureBundleSizes,
  renderBundleSizeComment,
} from '../lib/bundleSizes';

const OPTIONS = { headSha: 'head', baseSha: 'base' };

function sizes(bundle: string, minified: number, gzipped: number): IBundleSizeEntry[] {
  return [
    { name: `${bundle} - minified`, unit: 'bytes', value: minified },
    { name: `${bundle} - gzipped`, unit: 'bytes', value: gzipped },
  ];
}

describe('measureBundleSizes', () => {
  let monorepo: string;

  beforeEach(() => {
    monorepo = mkdtempSync(Path.join(tmpdir(), 'bundle-sizes-'));
  });

  afterEach(() => {
    rmSync(monorepo, { recursive: true, force: true });
  });

  function writeBundle(engine: string, file: string, contents: string): void {
    mkdirSync(Path.join(monorepo, 'engines', engine), { recursive: true });
    writeFileSync(Path.join(monorepo, 'engines', engine, file), contents);
  }

  it('measures the bundles of all engines', () => {
    const contents = 'var Comunica = 1;'.repeat(100);
    const gzipped = gzipSync(contents, { level: 9 }).length;
    writeBundle('b', 'comunica-browser.js', contents);
    writeBundle('a', 'comunica-browser-vite.js', 'a');
    writeBundle('a', 'comunica-browser.js', contents);
    writeBundle('a', 'comunica-browser.js.map', 'ignored');
    mkdirSync(Path.join(monorepo, 'engines', 'config-a'));
    expect(measureBundleSizes(monorepo)).toEqual([
      ...sizes('a (webpack)', 1_700, gzipped),
      ...sizes('a (vite)', 1, 21),
      ...sizes('b (webpack)', 1_700, gzipped),
    ]);
  });

  it('throws if no bundles were built', () => {
    mkdirSync(Path.join(monorepo, 'engines', 'a'), { recursive: true });
    expect(() => measureBundleSizes(monorepo)).toThrow('No browser bundles were found in');
  });
});

describe('formatBytes', () => {
  it('formats small sizes in bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(-999)).toBe('-999 B');
  });

  it('formats large sizes in kB', () => {
    expect(formatBytes(1_000)).toBe('1.00 kB');
    expect(formatBytes(2_389_931)).toBe('2389.93 kB');
    expect(formatBytes(-1_500)).toBe('-1.50 kB');
  });

  it('formats signed sizes', () => {
    expect(formatBytes(5, true)).toBe('+5 B');
    expect(formatBytes(1_234, true)).toBe('+1.23 kB');
    expect(formatBytes(-5, true)).toBe('-5 B');
  });
});

describe('getRows', () => {
  it('combines bundles of both sides', () => {
    expect(getRows(
      [ ...sizes('a (webpack)', 10, 5), ...sizes('b (webpack)', 20, 10), { name: 'other', unit: 'bytes', value: 1 }],
      [ ...sizes('a (webpack)', 11, 6), ...sizes('c (webpack)', 30, 15) ],
    )).toEqual([
      { bundle: 'a (webpack)', head: { minified: 10, gzipped: 5 }, base: { minified: 11, gzipped: 6 }},
      { bundle: 'b (webpack)', head: { minified: 20, gzipped: 10 }, base: undefined },
      { bundle: 'c (webpack)', head: undefined, base: { minified: 30, gzipped: 15 }},
    ]);
  });
});

describe('renderBundleSizeComment', () => {
  it('renders changed, unchanged, new, and removed bundles', () => {
    expect(renderBundleSizeComment(
      [
        ...sizes('a (webpack)', 2_391_000, 600_100),
        ...sizes('a (vite)', 1_000, 500),
        ...sizes('b (webpack)', 1_200, 600),
        ...sizes('d (webpack)', 900, 400),
      ],
      [
        ...sizes('a (webpack)', 2_389_931, 600_000),
        ...sizes('a (vite)', 1_000, 500),
        ...sizes('c (webpack)', 1_500, 700),
        ...sizes('d (webpack)', 1_000, 450),
      ],
      OPTIONS,
    )).toBe(`<!-- bundle-size-comparison -->

# Bundle sizes

| Bundle | Current: head | Base: base | Ratio |
|-|-|-|-|
| \`a (webpack)\` | \`2391.00\` kB (600.10 kB gzipped) | \`2389.93\` kB (600.00 kB gzipped) | \`1.00\` (+1.07 kB) |
| \`a (vite)\` | \`1.00\` kB (500 B gzipped) | \`1.00\` kB (500 B gzipped) | \`1.00\` |
| \`b (webpack)\` | \`1.20\` kB (600 B gzipped) | missing | n/a |
| \`d (webpack)\` | \`900\` B (400 B gzipped) | \`1.00\` kB (450 B gzipped) | \`0.90\` (-100 B) |
| \`c (webpack)\` | missing | \`1.50\` kB (700 B gzipped) | n/a |
`);
  });

  it('renders bundles without a gzipped size', () => {
    expect(renderBundleSizeComment(
      [{ name: 'a (webpack) - minified', unit: 'bytes', value: 1_000 }],
      [{ name: 'a (webpack) - minified', unit: 'bytes', value: 1_000 }],
      OPTIONS,
    )).toContain('| `a (webpack)` | `1.00` kB | `1.00` kB | `1.00` |');
  });
});
