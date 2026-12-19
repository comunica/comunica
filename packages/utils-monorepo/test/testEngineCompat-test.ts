import { exec, execFile } from 'node:child_process';
import * as Os from 'node:os';
import * as Path from 'node:path';
import { emptyDir, readdir, readFile } from 'fs-extra';
import { testEngineCompat } from '../lib/testEngineCompat';

jest.mock<typeof import('node:child_process')>('node:child_process', () => {
  return <any> {
    exec: jest.fn(),
    execFile: jest.fn(),
  };
});

jest.mock<typeof import('fs-extra')>('fs-extra', () => {
  return <any> {
    readdir: jest.fn(),
    readFile: jest.fn(),
    emptyDir: jest.fn(),
  };
});

const MONOREPO = '/repo';
const DOWNLOAD_PATH = Path.join(Os.tmpdir(), 'comunica-test-previous-engine-defaults');
const ENGINE_DEFAULT = Path.join(DOWNLOAD_PATH, 'package', 'engine-default.js');

/**
 * The package.json files of the folders in the engines directory.
 */
const packageJsons: Record<string, any> = {
  'config-query-sparql': {
    name: '@comunica/config-query-sparql',
    version: '5.2.0',
    files: [ 'config' ],
  },
  'query-sparql': {
    name: '@comunica/query-sparql',
    version: '5.2.0',
    files: [ 'engine-default.js', 'lib' ],
    dependencies: { '@comunica/actor-init-query': '^5.2.0' },
  },
  'expressions-sparql': {
    name: '@comunica/expressions-sparql',
    version: '5.2.0',
    files: [ 'engine-default.js', 'lib' ],
  },
};

let publishedVersions: Record<string, string | string[]>;
let downloaded: string | undefined;
let tested: { engine: string; version: string; query: boolean }[];
let failingVersion: string | undefined;

describe('testEngineCompat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    publishedVersions = {
      '@comunica/query-sparql': [ '4.5.0', '5.0.0', '5.1.0-alpha.0', '5.1.0', '5.2.0', '5.3.0', '6.0.0' ],
      '@comunica/expressions-sparql': '5.2.0',
    };
    downloaded = undefined;
    tested = [];
    failingVersion = undefined;

    jest.spyOn(console, 'log').mockImplementation(() => {
      // Keep the test output clean
    });

    jest.mocked(readdir).mockImplementation(<any> (async(path: string) => {
      expect(path).toBe(Path.join(MONOREPO, 'engines'));
      return [
        ...Object.keys(packageJsons).map(name => ({ name, parentPath: path, isDirectory: () => true })),
        { name: 'README.md', parentPath: path, isDirectory: () => false },
      ];
    }));
    jest.mocked(readFile).mockImplementation(<any> (async(path: string) =>
      JSON.stringify(packageJsons[Path.basename(Path.dirname(path))])));
    jest.mocked(emptyDir).mockImplementation(<any> (async() => {
      downloaded = undefined;
    }));

    jest.mocked(exec).mockImplementation(<any> ((command: string, options: any, callback: any) => {
      const view = /^npm view (\S+) versions --json$/u.exec(command);
      if (view) {
        if (!(view[1] in publishedVersions)) {
          callback(new Error(`Command failed: ${command}\nnpm error code E404`));
          return;
        }
        callback(null, { stdout: JSON.stringify(publishedVersions[view[1]]), stderr: '' });
        return;
      }
      expect(options.cwd).toBe(DOWNLOAD_PATH);
      const pack = /^npm pack (\S+)@(\S+) --json$/u.exec(command);
      if (pack) {
        downloaded = `${pack[1].replace('@', '').replace('/', '-')}-${pack[2]}.tgz`;
        callback(null, { stdout: JSON.stringify([{ filename: downloaded }]), stderr: '' });
        return;
      }
      expect(command).toBe(`tar -xzf ${downloaded} package/engine-default.js`);
      callback(null, { stdout: '', stderr: '' });
    }));

    jest.mocked(execFile).mockImplementation(<any> ((file: string, args: string[], options: any, callback: any) => {
      expect(file).toBe(process.execPath);
      expect(args[0]).toBe('-e');
      expect(args[2]).toBe(ENGINE_DEFAULT);
      expect(options.cwd).toBe(DOWNLOAD_PATH);
      expect(options.env.NODE_PATH).toBe(Path.join(MONOREPO, 'node_modules'));
      const [ , engine, version ] = /^comunica-(.+)-(\d+\.\d+\.\d+)\.tgz$/u.exec(downloaded!)!;
      tested.push({ engine: `@comunica/${engine}`, version, query: args[1].includes('queryBindings') });
      if (version === failingVersion) {
        callback(new Error('TypeError: Cannot read properties of undefined'));
        return;
      }
      callback(null, { stdout: '', stderr: '' });
    }));
  });

  it('should test all previously published engine versions within the current major version', async() => {
    await expect(testEngineCompat(MONOREPO)).resolves.toBeUndefined();
    expect(tested).toEqual([
      { engine: '@comunica/query-sparql', version: '5.0.0', query: true },
      { engine: '@comunica/query-sparql', version: '5.1.0', query: true },
      { engine: '@comunica/query-sparql', version: '5.2.0', query: true },
      { engine: '@comunica/expressions-sparql', version: '5.2.0', query: false },
    ]);
  });

  it('should skip engines that were not published yet', async() => {
    delete publishedVersions['@comunica/query-sparql'];
    await expect(testEngineCompat(MONOREPO)).resolves.toBeUndefined();
    expect(tested).toEqual([
      { engine: '@comunica/expressions-sparql', version: '5.2.0', query: false },
    ]);
  });

  it('should reject if the published versions can not be determined', async() => {
    jest.mocked(exec).mockImplementation(<any> ((command: string, options: any, callback: any) => {
      callback(new Error('npm error code ECONNRESET'));
    }));
    await expect(testEngineCompat(MONOREPO)).rejects.toThrow('npm error code ECONNRESET');
  });

  it('should reject if a previous engine version fails', async() => {
    failingVersion = '5.1.0';
    await expect(testEngineCompat(MONOREPO)).rejects.toThrow(`'@comunica/query-sparql' at version 5.1.0 fails with the packages in this monorepo.
Its engine-default.js only passes the actor constructor arguments that existed in that version,
so actor constructor arguments added within a major version must fall back to their default in code.
TypeError: Cannot read properties of undefined`);
    expect(tested).toEqual([
      { engine: '@comunica/query-sparql', version: '5.0.0', query: true },
      { engine: '@comunica/query-sparql', version: '5.1.0', query: true },
    ]);
  });
});
