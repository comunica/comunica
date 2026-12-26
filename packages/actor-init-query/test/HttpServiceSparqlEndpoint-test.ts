/* eslint-disable jest/prefer-spy-on,jest/no-mocks-import */
import type { Cluster } from 'node:cluster';
import { PassThrough } from 'node:stream';
import { KeysHttp, KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import { LoggerPretty } from '@comunica/logger-pretty';
import type { BindingsStream } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { stringify as stringifyStream } from '@jeswr/stream-to-string';
import type * as RDF from '@rdfjs/types';
import arrayifyStream from 'arrayify-stream';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { Readable } from 'readable-stream';

// @ts-expect-error
import { QueryEngineFactoryBase } from '../__mocks__';

// @ts-expect-error
import { fs, testArgumentDict, testFileContentDict } from '../__mocks__/fs';

// @ts-expect-error
import { http, ServerResponseMock } from '../__mocks__/http';
import { CliArgsHandlerBase } from '../lib/cli/CliArgsHandlerBase';
import type { IQueryBody } from '../lib/HttpServiceSparqlEndpoint';
import { HttpServiceSparqlEndpoint } from '../lib/HttpServiceSparqlEndpoint';

// Use require instead of import for default exports, to be compatible with variants of esModuleInterop in tsconfig.
const clusterUntyped = require('node:cluster');
const EventEmitter = require('node:events');
const querystring = require('node:querystring');
// Force type on Cluster, because there are issues with the Node.js typings since v18
const cluster: Cluster = clusterUntyped;

const quad = require('rdf-quad');

jest.mock<typeof import('../lib/QueryEngineFactoryBase')>('../lib/QueryEngineFactoryBase', () => {
  return <any> { QueryEngineFactoryBase };
});

jest.mock<typeof import('node:http')>('node:http', () => {
  return http;
});

jest.mock<typeof import('node:fs')>('node:fs', () => {
  return fs;
});

jest.useFakeTimers({ legacyFakeTimers: true });

const argsDefault = {
  moduleRootPath: 'moduleRootPath',
  defaultConfigPath: 'defaultConfigPath',
};

const DF = new DataFactory();

const bgp = { type: Algebra.Types.BGP, patterns: []};
const ask = { type: Algebra.Types.ASK, input: bgp };
const from = {
  type: Algebra.Types.FROM,
  input: ask,
  default: [ DF.namedNode('http://example.org/g1') ],
  named: [ DF.namedNode('http://example.org/n1'), DF.namedNode('http://example.org/n2') ],
};
const BF = new BindingsFactory(DF);

describe('HttpServiceSparqlEndpoint', () => {
  let originalCluster: typeof cluster;
  beforeAll(() => {
    originalCluster = { ...cluster };
  });

  beforeEach(() => {
    process.exit = <any> jest.fn();

    // Assume worker thread in all tests by default
    (<any> cluster).isMaster = false;
    jest.clearAllMocks();

    process.removeAllListeners('message');
    process.removeAllListeners('uncaughtException');
  });

  afterAll(() => {
    Object.assign(cluster, originalCluster);
  });

  describe('constructor', () => {
    it('shouldn\'t error if no args are supplied', () => {
      expect(() => new HttpServiceSparqlEndpoint({ ...argsDefault })).not.toThrow('TODO');
    });

    it('should set fields with values from args if present', () => {
      const args = {
        context: { test: 'test' },
        timeout: 4_321,
        port: 24_321,
        invalidateCacheBeforeQuery: true,
        stoppedQueryTimeout: 1_234,
      };
      const instance = new HttpServiceSparqlEndpoint({ ...argsDefault, ...args });

      expect(instance.context).toEqual({ test: 'test' });
      expect(instance.timeout).toBe(4_321);
      expect(instance.port).toBe(24_321);
      expect(instance.stoppedQueryTimeout).toBe(1_234);
    });

    it('should set default field values for fields that aren\'t in args', () => {
      const args = { ...argsDefault };
      const instance = new HttpServiceSparqlEndpoint(args);

      expect(instance.context).toEqual({});
      expect(instance.timeout).toBe(60_000);
      expect(instance.port).toBe(3_000);
      expect(instance.stoppedQueryTimeout).toBe(5_000);
    });

    it('should expose the engine from args if present', async() => {
      const engine = <any> { engineFromArgs: true };
      const instance = new HttpServiceSparqlEndpoint({ ...argsDefault, engine });

      await expect(instance.engine).resolves.toBe(engine);
    });

    it('should create an engine if none is present in args', async() => {
      const instance = new HttpServiceSparqlEndpoint({ ...argsDefault });

      await expect(instance.engine).resolves.toHaveProperty('invalidateHttpCache');
    });
  });

  describe('runArgsInProcess', () => {
    const source = 'http://localhost:8080/data.jsonld';
    const context =
      '{ "sources": [{ "type": "file", "value" : "http://localhost:8080/data.jsonld" }]}';
    let stdout: PassThrough;
    let stderr: PassThrough;
    const moduleRootPath = 'test_modulerootpath';
    const env = { COMUNICA_CONFIG: 'test_config' };
    const defaultConfigPath = 'test_defaultConfigPath';
    const exit = jest.fn();

    beforeEach(() => {
      exit.mockClear();
      stdout = new PassThrough();
      stderr = new PassThrough();
    });

    it('exits on error', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ source ],
        stdout,
        stderr,
        'rejecting_engine_promise',
        env,
        defaultConfigPath,
        exit,
      );

      expect(exit).toHaveBeenCalledWith(1);
      stderr.end();
      await expect(stringifyStream(stderr)).resolves.toBe('REASON');
    });

    it('handles valid args', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ source ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(http.createServer).toHaveBeenCalledTimes(1); // Implicitly checking whether .run has been called
      expect(exit).not.toHaveBeenCalled();
    });

    it('handles the -c option', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ '-c', context ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(http.createServer).toHaveBeenCalledTimes(1); // Implicitly checking whether .run has been called
    });

    it('handles the old contex passing form', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ context ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(http.createServer).toHaveBeenCalledTimes(1); // Implicitly checking whether .run has been called
    });

    it('handles the --help option', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ '--help' ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(exit).toHaveBeenCalledWith(1);
      stderr.end();
      const err = await stringifyStream(stderr);
      expect(err).toContain('exposes a SPARQL endpoint');
      expect(err).toContain('At least one source must be provided');
    });

    it('handles the -h option', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ '-h' ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(exit).toHaveBeenCalledWith(1);
      stderr.end();
      const err = await stringifyStream(stderr);
      expect(err).toContain('exposes a SPARQL endpoint');
      expect(err).toContain('At least one source must be provided');
    });

    it('handles the --version option', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ source, '--version' ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(exit).toHaveBeenCalledWith(1);
      stderr.end();
      const err = await stringifyStream(stderr);
      expect(err).toContain('Comunica Engine');
      expect(err).toContain('dev');
    });

    it('handles the -v option', async() => {
      jest.spyOn(CliArgsHandlerBase, 'isDevelopmentEnvironment').mockReturnValue(false);
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ source, '-v' ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(exit).toHaveBeenCalledWith(1);
      stderr.end();
      const err = await stringifyStream(stderr);
      expect(err).toContain('Comunica Engine');
      expect(err).not.toContain('dev');
    });

    it('handles no args', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(exit).toHaveBeenCalledWith(1);
      stderr.end();
      const err = await stringifyStream(stderr);
      expect(err).toContain('exposes a SPARQL endpoint');
      expect(err).toContain('At least one source must be provided');
    });

    it('handles a source being passed outside the context when a context is passed', async() => {
      await HttpServiceSparqlEndpoint.runArgsInProcess(
        [ source, '-c', context ],
        stdout,
        stderr,
        moduleRootPath,
        env,
        defaultConfigPath,
        exit,
      );

      expect(exit).toHaveBeenCalledWith(1);
      stderr.end();
      const err = await stringifyStream(stderr);
      expect(err).toContain('exposes a SPARQL endpoint');
      expect(err).toContain('When a context is provided, the sources should be contained within said context');
    });
  });

  describe('generateConstructorArguments', () => {
    let testCommandlineArguments: any;
    const contextCommandlineArgument = JSON.stringify(testArgumentDict);
    const moduleRootPath = 'test_modulerootpath';
    let env: any;
    let stderr: any;
    const exit = jest.fn();
    const defaultConfigPath = 'test_defaultConfigPath';
    beforeEach(() => {
      env = { COMUNICA_CONFIG: 'test_config' };
      fs.existsSync.mockReturnValue(true);
      testCommandlineArguments = [ '-c', contextCommandlineArgument ];
      stderr = new PassThrough();
      exit.mockClear();
    });

    it('should return an object containing the correct moduleRootPath configPath', async() => {
      await expect((HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))).resolves
        .toMatchObject({ configPath: env.COMUNICA_CONFIG, mainModulePath: moduleRootPath });
    });

    it('should use defaultConfigPath if env has no COMUNICA_CONFIG constant', async() => {
      env = {};
      await expect((HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))).resolves
        .toMatchObject({ configPath: defaultConfigPath, mainModulePath: moduleRootPath });
    });

    it('should not warm up by default', async() => {
      await expect(HttpServiceSparqlEndpoint.generateConstructorArguments(
        testCommandlineArguments,
        moduleRootPath,
        env,
        defaultConfigPath,
        stderr,
        exit,
        [],
      )).resolves.toMatchObject({ warmup: 0 });
    });

    it('should restart workers that stay busy after a stopped query after 5 seconds by default', async() => {
      await expect(HttpServiceSparqlEndpoint.generateConstructorArguments(
        testCommandlineArguments,
        moduleRootPath,
        env,
        defaultConfigPath,
        stderr,
        exit,
        [],
      )).resolves.toMatchObject({ stoppedQueryTimeout: 5_000 });
    });

    it('should take the time a worker may stay busy after a stopped query from the commandline arguments', async() => {
      testCommandlineArguments.push('--stoppedQueryTimeout', '5');
      await expect(HttpServiceSparqlEndpoint.generateConstructorArguments(
        testCommandlineArguments,
        moduleRootPath,
        env,
        defaultConfigPath,
        stderr,
        exit,
        [],
      )).resolves.toMatchObject({ stoppedQueryTimeout: 5_000 });
    });

    it('should take the number of warm-up executions from the commandline arguments', async() => {
      testCommandlineArguments.push('--warmup', '100');
      await expect(HttpServiceSparqlEndpoint.generateConstructorArguments(
        testCommandlineArguments,
        moduleRootPath,
        env,
        defaultConfigPath,
        stderr,
        exit,
        [],
      )).resolves.toMatchObject({ warmup: 100 });
    });

    it('should use logger from given context if available', async() => {
      fs.existsSync.mockReturnValue(false);
      const context = { ...testArgumentDict, log: new LoggerPretty({ level: 'test_loglevel' }) };

      const log = (await HttpServiceSparqlEndpoint.generateConstructorArguments(
        [ '-c', JSON.stringify(context) ],
        moduleRootPath,
        env,
        defaultConfigPath,
        stderr,
        exit,
        [],
      )).context.log;

      expect(log).toMatchObject({ level: 'test_loglevel' });
    });

    it('should use loglevel from commandline arguments if available', async() => {
      testCommandlineArguments.push('-l', 'test_loglevel');
      const log = (await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .context.log;

      expect(log).toBeInstanceOf(LoggerPretty);
      expect(log.level).toBe('test_loglevel');
    });

    it('should set a logger with loglevel "warn" if none is defined in the given context', async() => {
      const log = (await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .context.log;

      expect(log).toBeInstanceOf(LoggerPretty);
      expect(log.level).toBe('warn');
    });

    it('should read timeout from the commandline options or use correct default', async() => {
      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .timeout).toBe(60 * 1_000);

      testCommandlineArguments.push('-t', 5);
      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .timeout).toBe(5 * 1_000);
    });

    it('should read port from the commandline options or use correct default', async() => {
      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .port).toBe(3_000);

      testCommandlineArguments.push('-p', 4_321);
      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .port).toBe(4_321);
    });

    it('should try to get context by parsing the commandline argument if it\'s not an existing file', async() => {
      fs.existsSync.mockReturnValue(false);

      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .context).toMatchObject(testArgumentDict);
    });

    it('should read context from file if commandline argument is an existing file', async() => {
      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .context).toMatchObject(testFileContentDict);
    });

    it('should read update flag from the commandline options or use correct default', async() => {
      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .context[KeysQueryOperation.readOnly.name]).toBe(true);

      testCommandlineArguments.push('-u');
      expect((await HttpServiceSparqlEndpoint
        .generateConstructorArguments(
          testCommandlineArguments,
          moduleRootPath,
          env,
          defaultConfigPath,
          stderr,
          exit,
          [],
        ))
        .context[KeysQueryOperation.readOnly.name]).toBe(false);
    });
  });

  describe('An HttpServiceSparqlEndpoint instance', () => {
    let instance: HttpServiceSparqlEndpoint;
    beforeEach(() => {
      instance = new HttpServiceSparqlEndpoint({ ...argsDefault, workers: 4 });
      instance.voidMetadataEmitter.invalidateCache();
    });

    describe('run', () => {
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      beforeEach(() => {
        http.createServer.mockClear();
        (<any> instance.handleRequest).bind = jest.fn(() => 'handleRequest_bound');
      });

      it('should set the server\'s port number correctly', async() => {
        const port = 201_331;
        const timeout = 201_331;
        (<any> instance).port = port;
        (<any> instance).timeout = timeout;
        await instance.run(stdout, stderr);

        const server = http.createServer.mock.results[0].value;
        expect(server.listen).toHaveBeenCalledWith(port);
      });

      it('should call bind handleRequest with the correct arguments', async() => {
        // See mock implementation of getResultMediaTypes in ../index
        const variants = [
          { type: 'mtype_1', quality: 1 },
          { type: 'mtype_2', quality: 2 },
          { type: 'mtype_3', quality: 3 },
          { type: 'mtype_4', quality: 4 },
        ];
        await instance.run(stdout, stderr);

        expect(instance.handleRequest.bind).toHaveBeenCalledTimes(1);
        expect(instance.handleRequest.bind)
          .toHaveBeenCalledWith(instance, await instance.engine, variants, stdout, stderr);
      });

      it('should not warm up by default', async() => {
        jest.spyOn(instance, 'warmUp');
        await instance.run(stdout, stderr);

        expect(instance.warmUp).not.toHaveBeenCalled();
      });

      it('should warm up before creating the server', async() => {
        (<any> instance).warmup = 5;
        jest.spyOn(instance, 'warmUp').mockResolvedValue();
        await instance.run(stdout, stderr);

        expect(instance.warmUp).toHaveBeenCalledWith(await instance.engine, stderr);
        expect(jest.mocked(instance.warmUp).mock.invocationCallOrder[0])
          .toBeLessThan(http.createServer.mock.invocationCallOrder[0]);
      });

      it('should warm up the engine over its sources, and log it', async() => {
        (<any> instance).warmup = 5;
        const engine: any = await instance.engine;
        engine.warmup = jest.fn().mockResolvedValue({ executions: 5 });
        const errors = new PassThrough();
        await instance.warmUp(engine, errors);
        errors.end();

        expect(engine.warmup).toHaveBeenCalledWith(instance.context, { executions: 5, budget: instance.timeout });
        await expect(stringifyStream(errors)).resolves
          .toMatch(/^Worker \d+ warmed up with 5 query executions in \d+ ms\.\n$/u);
      });

      it('should log warm-up failures without failing', async() => {
        const engine: any = await instance.engine;
        engine.warmup = jest.fn().mockRejectedValue(new Error('no data'));
        const errors = new PassThrough();
        await instance.warmUp(engine, errors);
        errors.end();

        await expect(stringifyStream(errors)).resolves.toBe(`Worker ${process.pid} could not warm up: no data\n`);
      });

      it('should call createServer with the correct arguments', async() => {
        await instance.run(stdout, stderr);

        expect(http.createServer).toHaveBeenCalledTimes(1);
        expect(http.createServer).toHaveBeenLastCalledWith((<any> instance).handleRequest.bind());
      });

      it('should end an open connection on shutdown messages', async() => {
        let shutdownListener: any;
        (<any> process).on = (event: any, listener: any): void => {
          if (event === 'message') {
            shutdownListener = listener;
          }
        };

        // Start server
        await instance.run(stdout, stderr);
        const server = http.createServer.mock.results[0].value;

        // Open new connection
        const response1 = new EventEmitter();
        (response1).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response1);

        // Send shutdown message
        shutdownListener('shutdown');

        expect((response1).end).toHaveBeenCalledWith('!TIMEDOUT!', expect.anything());
        await new Promise(setImmediate);
        expect(process.exit).toHaveBeenCalledTimes(1);
      });

      it('should not shut down the worker or end other connections when a query times out', async() => {
        // Start server
        await instance.run(stdout, stderr);
        const server = http.createServer.mock.results[0].value;

        // Open new connection
        const response1 = new EventEmitter();
        (response1).end = jest.fn();
        server.emit('request', undefined, response1);

        instance.timeOutQuery(0, <any> { writableEnded: true }, jest.fn(), stderr);

        await new Promise(setImmediate);
        expect((response1).end).not.toHaveBeenCalled();
        expect(server.close).not.toHaveBeenCalled();
        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should track the open requests for restarting the worker after a stopped query', async() => {
        await instance.run(stdout, stderr);
        const server = http.createServer.mock.results[0].value;
        const monitor = instance.stoppedQueryMonitor!;
        expect(monitor.timeout).toBe(5_000);
        jest.spyOn(monitor, 'requestStarted');
        jest.spyOn(monitor, 'requestEnded');

        const response1 = new EventEmitter();
        server.emit('request', undefined, response1);
        expect(monitor.requestStarted).toHaveBeenCalledTimes(1);
        expect(monitor.requestEnded).not.toHaveBeenCalled();

        response1.emit('close');
        expect(monitor.requestEnded).toHaveBeenCalledTimes(1);
      });

      it('should shut down the worker if a stopped query keeps it busy without requests', async() => {
        const errors = new PassThrough();
        await instance.run(stdout, errors);
        instance.shutdownWorker = jest.fn(async() => {});

        await (<any> instance.stoppedQueryMonitor).restart(30_123);
        errors.end();

        expect(instance.shutdownWorker).toHaveBeenCalledTimes(1);
        await expect(stringifyStream(errors)).resolves
          .toContain(`Worker ${process.pid} was still busy for 30123 ms even after a query was stopped.\n`);
      });

      it('should end multiple open connections on shutdown messages', async() => {
        let shutdownListener: any;
        (<any> process).on = (event: any, listener: any): void => {
          if (event === 'message') {
            shutdownListener = listener;
          }
        };

        // Start server
        await instance.run(stdout, stderr);
        const server = http.createServer.mock.results[0].value;

        // Open new connections
        const response1 = new EventEmitter();
        (response1).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response1);
        const response2 = new EventEmitter();
        (response2).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response2);

        // Send shutdown message
        shutdownListener('shutdown');

        await new Promise(setImmediate);
        expect((response1).end).toHaveBeenCalledTimes(1);
        expect((response1).end).toHaveBeenCalledWith('!TIMEDOUT!', expect.anything());
        expect((response2).end).toHaveBeenCalledTimes(1);
        expect((response2).end).toHaveBeenCalledWith('!TIMEDOUT!', expect.anything());
        expect(process.exit).toHaveBeenCalledTimes(1);
      });

      it('should end only actively open connections on shutdown messages', async() => {
        let shutdownListener: any;
        (<any> process).on = (event: any, listener: any): void => {
          if (event === 'message') {
            shutdownListener = listener;
          }
        };

        // Start server
        await instance.run(stdout, stderr);
        const server = http.createServer.mock.results[0].value;

        // Open new connections
        const response1 = new EventEmitter();
        (response1).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response1);
        const response2 = new EventEmitter();
        (response2).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response2);
        response2.emit('close');

        // Send shutdown message
        shutdownListener('shutdown');

        expect((response1).end).toHaveBeenCalledWith('!TIMEDOUT!', expect.anything());
        expect((response2).end).not.toHaveBeenCalled();
        await new Promise(setImmediate);
        expect(process.exit).toHaveBeenCalledTimes(1);
      });

      it('should not end open connections on non-shutdown messages', async() => {
        let shutdownListener: any;
        (<any> process).on = (event: any, listener: any): void => {
          if (event === 'message') {
            shutdownListener = listener;
          }
        };

        // Start server
        await instance.run(stdout, stderr);
        const server = http.createServer.mock.results[0].value;

        // Open new connection
        const response1 = new EventEmitter();
        (response1).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response1);

        // Send shutdown message
        shutdownListener('non-shutdown');

        expect((response1).end).not.toHaveBeenCalled();
        await new Promise(setImmediate);
        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should end multiple open connections on uncaught exceptions', async() => {
        let uncaughtExceptionListener: any;
        (<any> process).on = (event: any, listener: any): void => {
          if (event === 'uncaughtException') {
            uncaughtExceptionListener = listener;
          }
        };

        // Start server
        await instance.run(stdout, stderr);
        const server = http.createServer.mock.results[0].value;

        // Open new connections
        const response1 = new EventEmitter();
        (response1).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response1);
        const response2 = new EventEmitter();
        (response2).end = jest.fn((message, resolve) => resolve());
        server.emit('request', undefined, response2);

        // Send shutdown message
        uncaughtExceptionListener(new Error('sparql endpoint uncaught exception'));

        await new Promise(setImmediate);
        expect((response1).end).toHaveBeenCalledTimes(1);
        expect((response1).end).toHaveBeenCalledWith('!ERROR!', expect.anything());
        expect((response2).end).toHaveBeenCalledTimes(1);
        expect((response2).end).toHaveBeenCalledWith('!ERROR!', expect.anything());
        expect(process.exit).toHaveBeenCalledTimes(1);
      });
    });

    describe('run as a master', () => {
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      beforeEach(() => {
        // Assume worker thread in all tests by default
        (<any> cluster).isMaster = true;
        (<any> cluster).fork = jest.fn();
        (<any> cluster).disconnect = jest.fn();
        (<any> cluster).on = jest.fn();
        (<any> process).once = jest.fn();
      });

      it('should invoke fork for each worker', async() => {
        await instance.run(stdout, stderr);

        expect(cluster.fork).toHaveBeenCalledTimes(4);
      });

      it('should handle worker exits', async() => {
        await instance.run(stdout, stderr);

        // Simulate listening event
        const dummyWorker = new EventEmitter();
        (dummyWorker).process = {};
        (<any> jest.mocked(cluster.on).mock.calls[0][1])(dummyWorker);

        // Simulate exit event
        dummyWorker.emit('exit');

        expect(cluster.fork).toHaveBeenCalledTimes(5);
        expect(cluster.disconnect).not.toHaveBeenCalled();
      });

      it('should handle worker exits when exitedAfterDisconnect is true', async() => {
        await instance.run(stdout, stderr);

        // Simulate listening event
        const dummyWorker = new EventEmitter();
        (dummyWorker).exitedAfterDisconnect = true;
        (dummyWorker).process = {};
        (<any> jest.mocked(cluster.on).mock.calls[0][1])(dummyWorker);

        // Simulate exit event
        dummyWorker.emit('exit');

        expect(cluster.fork).toHaveBeenCalledTimes(4);
      });

      it('should handle worker exits with code 9', async() => {
        await instance.run(stdout, stderr);

        // Simulate listening event
        const dummyWorker = new EventEmitter();
        (dummyWorker).process = {};
        (<any> jest.mocked(cluster.on).mock.calls[0][1])(dummyWorker);

        // Simulate exit event
        dummyWorker.emit('exit', 9);

        expect(cluster.fork).toHaveBeenCalledTimes(4);
        expect(cluster.disconnect).toHaveBeenCalledTimes(1);
      });

      it('should handle worker exits with signal SIGKILL', async() => {
        await instance.run(stdout, stderr);

        // Simulate listening event
        const dummyWorker = new EventEmitter();
        (dummyWorker).process = {};
        (<any> jest.mocked(cluster.on).mock.calls[0][1])(dummyWorker);

        // Simulate exit event
        dummyWorker.emit('exit', undefined, 'SIGKILL');

        expect(cluster.fork).toHaveBeenCalledTimes(4);
        expect(cluster.disconnect).toHaveBeenCalledTimes(1);
      });

      it('should not track the queries of workers', async() => {
        await instance.run(stdout, stderr);

        // Simulate listening event
        const dummyWorker: any = new EventEmitter();
        dummyWorker.process = {
          pid: 123,
        };
        (<any> jest.mocked(cluster.on).mock.calls[0][1])(dummyWorker);

        // Workers time out their own queries
        expect(dummyWorker.listenerCount('message')).toBe(0);
        expect(setTimeout).not.toHaveBeenCalled();
      });

      it('should handle SIGINTs', async() => {
        await instance.run(stdout, stderr);

        // Simulate SIGINT event
        (<any> jest.mocked(process.once).mock.calls[0][1])();

        expect(cluster.disconnect).toHaveBeenCalledTimes(1);
      });
    });

    describe('handleRequest', () => {
      let engine: any;
      let variants: any;
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      let request: any;
      let response: any;
      beforeEach(async() => {
        jest.spyOn(instance, 'writeQueryResult').mockImplementation();
        engine = await new QueryEngineFactoryBase().create();
        variants = [{ type: 'test_type', quality: 1 }];
        request = makeRequest();
        response = new ServerResponseMock();
      });

      function makeRequest() {
        request = Readable.from([ 'default_test_request_content' ]);
        request.url = '/sparql?query=test_query';
        request.socket = {};
        request.headers = { 'content-type': 'contenttypewhichdefinitelydoesnotexist', accept: '*/*' };
        return request;
      }

      it('should use the empty query string when the request method equals GET and url parsing fails', async() => {
        request.method = 'GET';
        request.url = '/sparql';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult)
          .toHaveBeenCalledWith(
            engine,
            stdout,
            stderr,
            request,
            response,
            undefined,
            null,
            false,
            true,
            0,
          );
      });

      it('should use the parsed query string when the request method equals GET', async() => {
        request.method = 'GET';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_query' },
          null,
          false,
          true,
          0,
        );
      });

      it(`should set headonly and use the empty query string when the request method is HEAD and url parsing fails`, async() => {
        request.method = 'HEAD';
        request.url = '/sparql';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          undefined,
          null,
          true,
          true,
          0,
        );
      });

      it('should set headonly and use the parsed query string when the request method is HEAD', async() => {
        request.method = 'HEAD';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_query' },
          null,
          true,
          true,
          0,
        );
      });

      it('should return a 405 for DELETE', async() => {
        request.method = 'DELETE';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(response.writeHead).toHaveBeenCalledWith(
          405,
          {
            'content-type': HttpServiceSparqlEndpoint.MIME_JSON,
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS, POST, QUERY',
            Allow: 'GET, HEAD, OPTIONS, POST, QUERY',
            'Accept-Query': 'application/sparql-query',
          },
        );
      });

      it('should answer a CORS preflight request for OPTIONS', async() => {
        request.method = 'OPTIONS';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(response.writeHead).toHaveBeenCalledWith(
          204,
          {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Accept, Authorization, Content-Type',
            'Access-Control-Max-Age': '86400',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS, POST, QUERY',
            Allow: 'GET, HEAD, OPTIONS, POST, QUERY',
            'Accept-Query': 'application/sparql-query',
          },
        );
        expect(instance.writeQueryResult).not.toHaveBeenCalled();
      });

      it('should call writeQueryResult with correct arguments if request method equals POST', async() => {
        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        request.headers['content-type'] = 'application/sparql-query';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          null,
          false,
          false,
          0,
        );
      });

      it('should call writeQueryResult with correct arguments if request method equals QUERY', async() => {
        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'QUERY';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          null,
          false,
          true,
          0,
        );
      });

      it.each([ 'POST', 'QUERY' ])('should respond with 400 when the %s body can not be parsed', async(method) => {
        (<any> instance).parseBody = jest.fn(() => Promise.reject(new Error('Invalid request body')));
        request.method = method;
        request.headers['content-type'] = 'application/sparql-query';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).not.toHaveBeenCalled();
        expect(response.writeHead).toHaveBeenCalledWith(
          400,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN, 'Access-Control-Allow-Origin': '*' },
        );
        expect(response.end).toHaveBeenCalledWith('Invalid request body\n');
      });

      it('should respond with 400 when an update is invoked with GET', async() => {
        request.method = 'GET';
        request.url = '/sparql?update=CLEAR%20ALL';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).not.toHaveBeenCalled();
        expect(response.writeHead).toHaveBeenCalledWith(
          400,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN, 'Access-Control-Allow-Origin': '*' },
        );
        expect(response.end).toHaveBeenCalledWith('SPARQL updates can only be invoked with a POST request\n');
      });

      it('should respond with 400 when more than one query parameter is passed', async() => {
        request.method = 'GET';
        request.url = '/sparql?query=test_query&query=other_test_query';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).not.toHaveBeenCalled();
        expect(response.writeHead).toHaveBeenCalledWith(
          400,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN, 'Access-Control-Allow-Origin': '*' },
        );
        expect(response.end).toHaveBeenCalledWith('A request can only contain a single query parameter\n');
      });

      it('should choose a mediaType if accept header is set', async() => {
        const chosen = 'test_chosen_mediatype';
        variants = [{ type: chosen, quality: 1 }];
        request.headers = { accept: chosen };

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          chosen,
          false,
          false,
          0,
        );
      });

      it('should choose the best matching mediaType when we can exactly match', async() => {
        variants = [{ type: 'a/a', quality: 1 }, { type: 'b/b', quality: 0.9 }];
        request.headers = { accept: 'a/a,b/b' };

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          'a/a',
          false,
          false,
          0,
        );
      });

      it('should choose the best matching mediaType when we can exactly match with out-of-order q', async() => {
        variants = [{ type: 'b/b', quality: 0.9 }, { type: 'a/a', quality: 1 }];
        request.headers = { accept: 'a/a,b/b' };

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          'a/a',
          false,
          false,
          0,
        );
      });

      it('should choose the second best matching mediaType when we can exactly match', async() => {
        variants = [{ type: 'a/a', quality: 1 }, { type: 'b/b', quality: 0.9 }];
        request.headers = { accept: 'b/b' };

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          'b/b',
          false,
          false,
          0,
        );
      });

      it('should choose the mediaType when the first is unknown', async() => {
        variants = [{ type: 'a/a', quality: 1 }, { type: 'b/b', quality: 0.9 }];
        request.headers = { accept: 'x/x,a/a;q=0.8,b/b;q=0.9' };

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          'b/b',
          false,
          false,
          0,
        );
      });

      it('should choose a null media type if accept header is *', async() => {
        request.headers = { accept: '*' };

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          null,
          false,
          false,
          0,
        );
      });

      it('should choose a null media type if accept header is */*', async() => {
        request.headers = { accept: '*/*' };

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          null,
          false,
          false,
          0,
        );
      });

      it('should choose a null mediaType if accept header is not set', async() => {
        request.headers = {};

        (<any> instance).parseBody = jest.fn(() => Promise.resolve({ type: 'query', value: 'test_parseBody_result' }));
        request.method = 'POST';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(instance.writeQueryResult).toHaveBeenCalledWith(
          engine,
          stdout,
          stderr,
          request,
          response,
          { type: 'query', value: 'test_parseBody_result' },
          null,
          false,
          false,
          0,
        );
      });

      it('should respond with 404 when not sparql url or root url', async() => {
        request.url = '/not-sparql';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(response.writeHead).toHaveBeenCalledWith(
          404,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_JSON, 'Access-Control-Allow-Origin': '*' },
        );
        expect(response.end)
          .toHaveBeenCalledWith(JSON.stringify({ message: 'Resource not found. Queries are accepted on /sparql.' }));
      });

      it('should respond with 404 when a path starting with // is not the sparql url', async() => {
        request.url = '//example.org/sparql';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(response.writeHead).toHaveBeenCalledWith(
          404,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_JSON, 'Access-Control-Allow-Origin': '*' },
        );
      });

      it('should respond with 400 when the url is invalid', async() => {
        request.url = 'http://[';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(response.writeHead).toHaveBeenCalledWith(
          400,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN, 'Access-Control-Allow-Origin': '*' },
        );
        expect(response.end).toHaveBeenCalledWith('Invalid URL\n');
      });

      it('should respond with 301 when url undefined', async() => {
        request.url = undefined;
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);

        expect(response.writeHead).toHaveBeenCalledWith(301, { 'content-type': HttpServiceSparqlEndpoint.MIME_JSON, 'Access-Control-Allow-Origin': '*', Location: 'http://localhost:3000/sparql' });
      });

      it('should respond with 301 when GET method called on root url', async() => {
        request.method = 'GET';
        request.url = '/';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);
        expect(response.writeHead).toHaveBeenCalledWith(301, { 'content-type': HttpServiceSparqlEndpoint.MIME_JSON, 'Access-Control-Allow-Origin': '*', Location: 'http://localhost:3000/sparql' });
        expect(response.end)
          .toHaveBeenCalledWith(JSON.stringify({ message: 'Queries are accepted on /sparql. Redirected.' }));
      });

      it('should keep the query string when redirecting the root url', async() => {
        request.method = 'GET';
        request.url = '/?query=ASK%20%7B%7D';
        await instance.handleRequest(engine, variants, stdout, stderr, request, response);
        expect(response.writeHead).toHaveBeenCalledWith(301, { 'content-type': HttpServiceSparqlEndpoint.MIME_JSON, 'Access-Control-Allow-Origin': '*', Location: 'http://localhost:3000/sparql?query=ASK%20%7B%7D' });
      });

      describe('with the graph store enabled', () => {
        let graphStoreInstance: HttpServiceSparqlEndpoint;

        beforeEach(() => {
          graphStoreInstance = new HttpServiceSparqlEndpoint({ ...argsDefault, graphStore: true });
          jest.spyOn(graphStoreInstance, 'writeQueryResult').mockImplementation();
        });

        it('should let the graph store handle a request that identifies a graph', async() => {
          request.method = 'PUT';
          request.url = '/store?graph=http%3A%2F%2Fexample.org%2Fg';
          request.headers['content-type'] = 'text/turtle';
          jest.spyOn(graphStoreInstance.graphStore!, 'handleRequest')
            .mockImplementation(async(...args: any[]) => ({ status: 204, message: await args[4]() }));

          await graphStoreInstance.handleRequest(engine, variants, stdout, stderr, request, response);

          expect(graphStoreInstance.graphStore!.handleRequest).toHaveBeenCalledWith(
            engine,
            request,
            { graph: DF.namedNode('http://example.org/g') },
            'http://localhost:3000/store',
            expect.any(Function),
          );
          expect(response.writeHead).toHaveBeenCalledWith(204, {
            'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN,
            'Access-Control-Allow-Origin': '*',
          });
          expect(response.end).toHaveBeenCalledWith('default_test_request_content\n');
          expect(graphStoreInstance.writeQueryResult).not.toHaveBeenCalled();
        });

        it('should respond with 405 to a DELETE on the graph store itself', async() => {
          request.method = 'DELETE';
          request.url = '/store';
          await graphStoreInstance.handleRequest(engine, variants, stdout, stderr, request, response);

          expect(response.writeHead).toHaveBeenCalledWith(405, {
            'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN,
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'OPTIONS, POST',
            Allow: 'OPTIONS, POST',
          });
        });

        it('should answer a CORS preflight request for OPTIONS on the graph store itself', async() => {
          request.method = 'OPTIONS';
          request.url = '/store';
          await graphStoreInstance.handleRequest(engine, variants, stdout, stderr, request, response);

          expect(response.writeHead).toHaveBeenCalledWith(
            204,
            {
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Headers': 'Accept, Authorization, Content-Type',
              'Access-Control-Max-Age': '86400',
              'Access-Control-Allow-Methods': 'OPTIONS, POST',
              Allow: 'OPTIONS, POST',
            },
          );
        });

        it('should leave the SPARQL endpoint to the SPARQL protocol', async() => {
          request.method = 'GET';
          request.url = '/sparql?query=test_query';
          await graphStoreInstance.handleRequest(engine, variants, stdout, stderr, request, response);

          expect(graphStoreInstance.writeQueryResult).toHaveBeenCalledWith(
            engine,
            stdout,
            stderr,
            request,
            response,
            { type: 'query', value: 'test_query' },
            null,
            false,
            true,
            0,
          );
        });

        it('should answer a CORS preflight request for OPTIONS on a graph', async() => {
          request.method = 'OPTIONS';
          request.url = '/store?graph=http%3A%2F%2Fexample.org%2Fg';
          await graphStoreInstance.handleRequest(engine, variants, stdout, stderr, request, response);

          expect(response.writeHead).toHaveBeenCalledWith(
            204,
            {
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Headers': 'Accept, Authorization, Content-Type',
              'Access-Control-Max-Age': '86400',
              'Access-Control-Allow-Methods': 'DELETE, GET, HEAD, OPTIONS, POST, PUT',
              Allow: 'DELETE, GET, HEAD, OPTIONS, POST, PUT',
            },
          );
          expect(graphStoreInstance.writeQueryResult).not.toHaveBeenCalled();
        });

        it('should respond with 404 to an OPTIONS request outside of both services', async() => {
          request.method = 'OPTIONS';
          request.url = '/not-sparql';
          await graphStoreInstance.handleRequest(engine, variants, stdout, stderr, request, response);

          expect(response.writeHead).toHaveBeenCalledWith(
            404,
            { 'content-type': HttpServiceSparqlEndpoint.MIME_JSON, 'Access-Control-Allow-Origin': '*' },
          );
        });
      });
    });

    describe('negotiateMediaType', () => {
      const negotiate = require('negotiate');
      let variants: { type: string; quality: number }[];
      let request: any;

      beforeEach(() => {
        variants = [{ type: 'a/a', quality: 1 }, { type: 'b/b', quality: 0.9 }];
        request = { method: 'POST', headers: { accept: 'b/b' }};
        jest.spyOn(negotiate, 'choose');
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('should not negotiate without accept header', () => {
        request.headers = {};
        expect(instance.negotiateMediaType(variants, request)).toBeNull();
        expect(negotiate.choose).not.toHaveBeenCalled();
      });

      it('should negotiate once for the same headers', () => {
        expect(instance.negotiateMediaType(variants, request)).toBe('b/b');
        expect(instance.negotiateMediaType(variants, request)).toBe('b/b');
        expect(negotiate.choose).toHaveBeenCalledTimes(1);
      });

      it('should cache a null media type', () => {
        request.headers.accept = '*/*';
        expect(instance.negotiateMediaType(variants, request)).toBeNull();
        expect(instance.negotiateMediaType(variants, request)).toBeNull();
        expect(negotiate.choose).toHaveBeenCalledTimes(1);
      });

      it('should negotiate again for other accept headers', () => {
        expect(instance.negotiateMediaType(variants, request)).toBe('b/b');
        request.headers = { accept: 'a/a' };
        expect(instance.negotiateMediaType(variants, request)).toBe('a/a');
        expect(negotiate.choose).toHaveBeenCalledTimes(2);
      });

      it('should negotiate again for other charset, encoding, or language headers', () => {
        instance.negotiateMediaType(variants, request);
        request.headers['accept-charset'] = 'utf-8';
        instance.negotiateMediaType(variants, request);
        request.headers['accept-encoding'] = 'gzip';
        instance.negotiateMediaType(variants, request);
        request.headers['accept-language'] = 'en';
        instance.negotiateMediaType(variants, request);
        expect(negotiate.choose).toHaveBeenCalledTimes(4);
      });

      it('should negotiate again for other variants', () => {
        expect(instance.negotiateMediaType(variants, request)).toBe('b/b');
        expect(instance.negotiateMediaType([{ type: 'a/a', quality: 1 }], request)).toBeNull();
        expect(negotiate.choose).toHaveBeenCalledTimes(2);
      });

      it('should clear the cache when it is full', () => {
        const size = HttpServiceSparqlEndpoint.NEGOTIATION_CACHE_SIZE;
        (<any> HttpServiceSparqlEndpoint).NEGOTIATION_CACHE_SIZE = 1;
        instance.negotiateMediaType(variants, request);
        instance.negotiateMediaType(variants, { ...request, headers: { accept: 'a/a' }});
        instance.negotiateMediaType(variants, request);
        expect(negotiate.choose).toHaveBeenCalledTimes(3);
        (<any> HttpServiceSparqlEndpoint).NEGOTIATION_CACHE_SIZE = size;
      });
    });

    describe('writeQueryResult', () => {
      let response: any;
      let request: any;
      let query: IQueryBody;
      let mediaType: any;
      let endCalledPromise: any;
      let serviceDescriptionQuads: RDF.Quad[];

      const s = '/sparql';
      const sd = 'http://www.w3.org/ns/sparql-service-description#';
      const sparql = 'http://www.w3.org/ns/sparql#';

      beforeEach(() => {
        response = new ServerResponseMock();
        request = Readable.from([ 'default_request_content' ]);
        request.url = '/sparql';
        request.headers = { host: 'localhost:3000' };
        request.socket = {};
        query = {
          type: 'query',
          value: 'default_test_query',
          context: undefined,
        };
        mediaType = 'default_test_mediatype';
        endCalledPromise = new Promise(resolve => response.onEnd = resolve);
        serviceDescriptionQuads = [
          quad(s, 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type', `${sd}Service`),
          quad(s, `${sd}endpoint`, s),
          quad(s, `${sd}url`, s),
          quad(s, `${sd}feature`, `${sd}BasicFederatedQuery`),
          quad(s, `${sd}supportedLanguage`, `${sd}SPARQLQuery`),
          quad(s, `${sd}supportedVersion`, `${sparql}version-1.0`),
          quad(s, `${sd}supportedVersion`, `${sparql}version-1.1`),
          quad(s, `${sd}supportedVersion`, `${sparql}version-1.2`),
          quad(s, `${sd}supportedVersion`, `${sparql}version-1.2-basic`),
          quad(s, `${sd}supportedLanguage`, `${sd}SPARQL10Query`),
          quad(s, `${sd}supportedLanguage`, `${sd}SPARQL11Query`),
          quad(s, `${sd}resultFormat`, 'ONE'),
          quad(s, `${sd}resultFormat`, 'TWO'),
          quad(s, `${sd}resultFormat`, 'THREE'),
          quad(s, `${sd}resultFormat`, 'FOUR'),
        ];
      });

      it('should end the response with error message content when the query rejects', async() => {
        query = { type: 'query', value: 'query_reject', context: undefined };
        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          mediaType,
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBe('Rejected query\n');
        expect(response.writeHead).toHaveBeenLastCalledWith(
          400,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN, 'Access-Control-Allow-Origin': '*' },
        );
      });

      it(`should end the response with correct error message when the query cannot be serialized for given mediatype`, async() => {
        mediaType = 'mediatype_throwerror';
        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          mediaType,
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBe(
          'The response for the given query could not be serialized for the requested media type\n',
        );
        // Writing the header again would throw for an actual response
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          400,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN, 'Access-Control-Allow-Origin': '*' },
        );
      });

      it('should put the query result in the response if the query was successful', async() => {
        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          mediaType,
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': mediaType, 'Access-Control-Allow-Origin': '*' },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('test_query_result');
      });

      it(`should end the response with an internal server error message when the queryresult stream emits an error`, async() => {
        mediaType = 'mediatype_queryresultstreamerror';
        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          mediaType,
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBe('An internal server error occurred.\n');
        expect(response.end).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': mediaType, 'Access-Control-Allow-Origin': '*' },
        );
      });

      it(`should not re-end the response when already ended and the queryresult stream emits an error`, async() => {
        mediaType = 'mediatype_queryresultstreamerror';
        response.end('ENDED EARLY');
        Object.defineProperty(response, 'writableEnded', { value: true });
        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          mediaType,
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBe('ENDED EARLY');
        expect(response.end).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': mediaType, 'Access-Control-Allow-Origin': '*' },
        );
      });

      it('should only write the head when headOnly is true', async() => {
        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          mediaType,
          true,
          true,
          0,
        );

        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': mediaType, 'Access-Control-Allow-Origin': '*' },
        );
        expect(response.end).toHaveBeenCalledTimes(1);
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('');
      });

      it('should write the service description when no query was defined', async() => {
        const localInstance = new HttpServiceSparqlEndpoint({
          ...argsDefault,
          workers: 4,
          context: new ActionContext().set(KeysInitQuery.extensionFunctions, {
            'https://example.org/functions#args0': async(args: RDF.Term[]) => {
              return args[0];
            },
            'https://example.org/functions#args1': async(args: RDF.Term[]) => {
              return args[1];
            },
          }).set(KeysInitQuery.extensionAggregators, {
            'https://example.org/aggregates#first': () => ({
              put: () => {},
              result: () => undefined,
            }),
          }),
        });

        // Create spies
        const engine = await new QueryEngineFactoryBase().create();
        const spyWriteServiceDescription = jest.spyOn(localInstance, 'writeServiceDescription');
        const spyGetResultMediaTypeFormats = jest.spyOn(engine, 'getResultMediaTypeFormats');
        const spyResultToString = jest.spyOn(engine, 'resultToString');

        // Invoke writeQueryResult
        await localInstance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: '', context: undefined },
          mediaType,
          false,
          true,
          0,
        );

        // Check output
        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          {
            'content-type': mediaType,
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Expose-Headers': 'Accept-Query, Allow',
            'Cache-Control': 'max-age=3600',
            Vary: 'Accept',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS, POST, QUERY',
            Allow: 'GET, HEAD, OPTIONS, POST, QUERY',
            'Accept-Query': 'application/sparql-query',
          },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('test_query_result');

        // Check if the SD logic has been called
        expect(spyWriteServiceDescription).toHaveBeenCalledTimes(1);

        // Check if result media type formats have been retrieved
        expect(spyGetResultMediaTypeFormats).toHaveBeenCalledTimes(1);

        // Check if result to string has been called with the correct arguments
        expect(spyResultToString).toHaveBeenCalledTimes(1);
        expect(spyResultToString.mock.calls[0][1]).toEqual(mediaType);
        serviceDescriptionQuads.push(quad(s, `${sd}extensionFunction`, 'https://example.org/functions#args0'));
        serviceDescriptionQuads.push(quad(s, `${sd}extensionFunction`, 'https://example.org/functions#args1'));
        serviceDescriptionQuads.push(quad(s, `${sd}extensionAggregate`, 'https://example.org/aggregates#first'));
        await expect((spyResultToString.mock.calls[0][0]).execute()).resolves.toEqual(new ArrayIterator(
          serviceDescriptionQuads,
          { autoStart: false },
        ));
      });

      it('should write the service description header when no query was defined for HEAD', async() => {
        // Create spies
        const engine = await new QueryEngineFactoryBase().create();
        const spyWriteServiceDescription = jest.spyOn(instance, 'writeServiceDescription');
        const spyGetResultMediaTypeFormats = jest.spyOn(engine, 'getResultMediaTypeFormats');
        const spyResultToString = jest.spyOn(engine, 'resultToString');

        // Invoke writeQueryResult
        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: '', context: undefined },
          mediaType,
          true,
          true,
          0,
        );

        // Check output
        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          {
            'content-type': mediaType,
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Expose-Headers': 'Accept-Query, Allow',
            'Cache-Control': 'max-age=3600',
            Vary: 'Accept',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS, POST, QUERY',
            Allow: 'GET, HEAD, OPTIONS, POST, QUERY',
            'Accept-Query': 'application/sparql-query',
          },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('');

        // Check if the SD logic has been called
        expect(spyWriteServiceDescription).toHaveBeenCalledTimes(1);

        // Check if further processing is not done
        expect(spyGetResultMediaTypeFormats).toHaveBeenCalledTimes(0);
        expect(spyResultToString).toHaveBeenCalledTimes(0);
      });

      it('should handle errors in service description stringification', async() => {
        // Create spies
        const spyWriteServiceDescription = jest.spyOn(instance, 'writeServiceDescription');

        mediaType = 'mediatype_queryresultstreamerror';
        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: '', context: undefined },
          mediaType,
          false,
          true,
          0,
        );

        // Check if the SD logic has been called
        expect(spyWriteServiceDescription).toHaveBeenCalledTimes(1);

        await expect(endCalledPromise).resolves.toBe('An internal server error occurred.\n');
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          {
            'content-type': mediaType,
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Expose-Headers': 'Accept-Query, Allow',
            'Cache-Control': 'max-age=3600',
            Vary: 'Accept',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS, POST, QUERY',
            Allow: 'GET, HEAD, OPTIONS, POST, QUERY',
            'Accept-Query': 'application/sparql-query',
          },
        );
      });

      it('should handle an invalid media type in service description', async() => {
        const localInstance = new HttpServiceSparqlEndpoint({
          ...argsDefault,
        });

        // Create spies
        const spyWriteServiceDescription = jest.spyOn(localInstance, 'writeServiceDescription');

        mediaType = 'mediatype_queryresultstreamerror';
        await localInstance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: '', context: undefined },
          'mediatype_throwerror',
          false,
          true,
          0,
        );

        // Check if the SD logic has been called
        expect(spyWriteServiceDescription).toHaveBeenCalledTimes(1);

        await expect(endCalledPromise).resolves.toBe(
          'The response for the given query could not be serialized for the requested media type\n',
        );
        expect(response.writeHead)
          .toHaveBeenLastCalledWith(400, { 'content-type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
      });

      describe('getServiceDescriptionCacheControl', () => {
        it('should let clients reuse service descriptions without VoID', () => {
          expect(instance.getServiceDescriptionCacheControl()).toBe('max-age=3600');
        });

        it('should let clients reuse service descriptions with computed VoID of read-only endpoints', () => {
          const localInstance = new HttpServiceSparqlEndpoint({
            ...argsDefault,
            emitVoid: true,
            context: { [KeysQueryOperation.readOnly.name]: true },
          });
          localInstance.voidMetadataEmitter.cachedStatistics = [ <any> {} ];
          expect(localInstance.getServiceDescriptionCacheControl()).toBe('max-age=3600');
        });

        it('should not let clients reuse service descriptions with VoID that is not computed yet', () => {
          const localInstance = new HttpServiceSparqlEndpoint({
            ...argsDefault,
            emitVoid: true,
            context: { [KeysQueryOperation.readOnly.name]: true },
          });
          expect(localInstance.getServiceDescriptionCacheControl()).toBe('no-cache');
        });

        it('should not let clients reuse service descriptions with VoID of endpoints that allow updates', () => {
          const localInstance = new HttpServiceSparqlEndpoint({ ...argsDefault, emitVoid: true, context: {}});
          localInstance.voidMetadataEmitter.cachedStatistics = [ <any> {} ];
          expect(localInstance.getServiceDescriptionCacheControl()).toBe('no-cache');
        });
      });

      describe('service description cache', () => {
        async function writeServiceDescription(
          localInstance: HttpServiceSparqlEndpoint,
          engine: any,
          url = '/sparql',
          localMediaType = mediaType,
        ): Promise<any> {
          const localResponse: any = new ServerResponseMock();
          const ended = new Promise(resolve => localResponse.onEnd = resolve);
          const localRequest: any = Readable.from([ 'default_request_content' ]);
          localRequest.url = url;
          localRequest.headers = { host: 'localhost:3000' };
          localRequest.socket = {};
          await localInstance.writeQueryResult(
            engine,
            new PassThrough(),
            new PassThrough(),
            localRequest,
            localResponse,
            { type: 'query', value: '', context: undefined },
            localMediaType,
            false,
            true,
            0,
          );
          return ended;
        }

        it('should reuse the serialized service description', async() => {
          const engine = await new QueryEngineFactoryBase().create();
          const spyResultToString = jest.spyOn(engine, 'resultToString');
          await expect(writeServiceDescription(instance, engine)).resolves.toBeUndefined();
          await expect(writeServiceDescription(instance, engine)).resolves.toEqual(Buffer.from('test_query_result'));
          expect(spyResultToString).toHaveBeenCalledTimes(1);
        });

        it('should serialize again for other media types', async() => {
          const engine = await new QueryEngineFactoryBase().create();
          const spyResultToString = jest.spyOn(engine, 'resultToString');
          await writeServiceDescription(instance, engine);
          await writeServiceDescription(instance, engine, '/sparql', 'other_mediatype');
          expect(spyResultToString).toHaveBeenCalledTimes(2);
        });

        it('should not cache service descriptions of URLs with a query string', async() => {
          const engine = await new QueryEngineFactoryBase().create();
          const spyResultToString = jest.spyOn(engine, 'resultToString');
          await writeServiceDescription(instance, engine, '/sparql?other');
          await expect(writeServiceDescription(instance, engine, '/sparql?other')).resolves.toBeUndefined();
          expect(spyResultToString).toHaveBeenCalledTimes(2);
        });

        it('should not cache failed serializations', async() => {
          const engine = await new QueryEngineFactoryBase().create();
          const spyResultToString = jest.spyOn(engine, 'resultToString');
          const error = 'An internal server error occurred.\n';
          await expect(writeServiceDescription(instance, engine, '/sparql', 'mediatype_queryresultstreamerror'))
            .resolves.toBe(error);
          await expect(writeServiceDescription(instance, engine, '/sparql', 'mediatype_queryresultstreamerror'))
            .resolves.toBe(error);
          expect(spyResultToString).toHaveBeenCalledTimes(2);
        });

        it('should not cache service descriptions if computing the VoID statistics fails', async() => {
          const localInstance = new HttpServiceSparqlEndpoint({ ...argsDefault, emitVoid: true });
          const engine = await new QueryEngineFactoryBase().create();
          engine.queryBindings = () => {
            throw new Error('statistics error');
          };
          const spyResultToString = jest.spyOn(engine, 'resultToString');
          await writeServiceDescription(localInstance, engine);
          await writeServiceDescription(localInstance, engine);
          expect(spyResultToString).toHaveBeenCalledTimes(2);
        });
      });

      describe('VoID description', () => {
        let queryBindings: () => BindingsStream;

        beforeEach(() => {
          instance.voidMetadataEmitter.invalidateCache();
          queryBindings = (): BindingsStream => <BindingsStream>(new ArrayIterator<RDF.Bindings>([
            BF.bindings([
              [ DF.variable('s'), DF.namedNode('http://example.org/s') ],
              [ DF.variable('p'), DF.namedNode('http://example.org/propertyA') ],
              [ DF.variable('o'), DF.literal('o') ],
            ]),
          ], { autoStart: false }));
        });

        it('should serialize the service description again after an update', async() => {
          const localInstance = new HttpServiceSparqlEndpoint({ ...argsDefault, emitVoid: true });
          const engine = await new QueryEngineFactoryBase().create();
          engine.queryBindings = queryBindings;
          const spyResultToString = jest.spyOn(engine, 'resultToString');
          const write = async(value: string): Promise<void> => {
            const localResponse: any = new ServerResponseMock();
            const ended = new Promise(resolve => localResponse.onEnd = resolve);
            await localInstance.writeQueryResult(
              engine,
              new PassThrough(),
              new PassThrough(),
              request,
              localResponse,
              { type: 'query', value, context: undefined },
              mediaType,
              false,
              true,
              0,
            );
            await ended;
          };

          await write('');
          await write('');
          expect(spyResultToString).toHaveBeenCalledTimes(1);
          await write('INSERT DATA { <http://example.org/s> <http://example.org/p> "o" . }');
          expect(spyResultToString).toHaveBeenCalledTimes(2);
          await write('');
          expect(spyResultToString).toHaveBeenCalledTimes(3);
        });

        it('should append the VoID description in the service description when emitVoid is not true', async() => {
          const xsd = 'http://www.w3.org/2001/XMLSchema#';

          const localInstance = new HttpServiceSparqlEndpoint({
            ...argsDefault,
            emitVoid: true,
            context: {
              dcterms: {
                title: 'title',
                description: 'description',
                creator: 'creator',
                created: `"2025/08/07"^^${xsd}date`,
              },
            },
          });

          // Create spies
          const engine = await new QueryEngineFactoryBase().create();
          engine.queryBindings = queryBindings;
          const spyGetVoIDQuads = jest.spyOn(localInstance.voidMetadataEmitter, 'getVoIDQuads');
          const spyResultToString = jest.spyOn(engine, 'resultToString');

          // Invoke writeQueryResult
          await localInstance.writeQueryResult(
            engine,
            new PassThrough(),
            new PassThrough(),
            request,
            response,
            { type: 'query', value: '', context: undefined },
            mediaType,
            false,
            true,
            0,
          );

          // Check output
          await expect(endCalledPromise).resolves.toBeFalsy();
          expect(response.writeHead).toHaveBeenCalledTimes(1);
          expect(response.writeHead).toHaveBeenLastCalledWith(
            200,
            {
              'content-type': mediaType,
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Expose-Headers': 'Accept-Query, Allow',
              'Cache-Control': 'no-cache',
              Vary: 'Accept',
              'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS, POST, QUERY',
              Allow: 'GET, HEAD, OPTIONS, POST, QUERY',
              'Accept-Query': 'application/sparql-query',
            },
          );
          response.push(null);
          const responseString = await stringifyStream(response);
          expect(responseString).toBe('test_query_result');

          // Check if the VD logic has been called
          expect(spyGetVoIDQuads).toHaveBeenCalledTimes(1);

          // Check if result to string has been called with the correct arguments
          expect(spyResultToString).toHaveBeenCalledTimes(1);
          expect(spyResultToString.mock.calls[0][1]).toEqual(mediaType);

          // Only check the first void quad, the rest is checked in VoidMetadataEmitter-test.ts
          const sd = 'http://www.w3.org/ns/sparql-service-description#';
          const dataset = '_:defaultDataset';
          const result = await (spyResultToString.mock.calls[0][0]).execute();
          await expect(arrayifyStream(result)).resolves.toContainEqual(quad(s, `${sd}defaultDataset`, dataset));
        });

        it('should invalidate the cached statistics when doing an INSERT', async() => {
          const localInstance = new HttpServiceSparqlEndpoint({
            ...argsDefault,
            emitVoid: true,
            contextOverride: true,
          });

          // Create spies
          const engine = await new QueryEngineFactoryBase().create();
          engine.queryBindings = queryBindings;
          const spyQueryBindings = jest.spyOn(engine, 'queryBindings');

          await localInstance.writeQueryResult(
            engine,
            new PassThrough(),
            new PassThrough(),
            request,
            response,
            { type: 'query', value: '', context: undefined },
            mediaType,
            false,
            true,
            0,
          );

          expect(localInstance.voidMetadataEmitter.cachedStatistics).not.toHaveLength(0);
          // Each void request computes the statistics in a single query
          expect(spyQueryBindings).toHaveBeenCalledTimes(1);

          const query = `
INSERT DATA {
  <http://example.org/s> <http://example.org/p> "o" .
}
`;

          // Without context
          await localInstance.writeQueryResult(
            engine,
            new PassThrough(),
            new PassThrough(),
            request,
            response,
            { type: 'query', value: query, context: undefined },
            mediaType,
            false,
            true,
            0,
          );

          expect(localInstance.voidMetadataEmitter.cachedStatistics).toHaveLength(0);
          // Should still be 1, insert queries don't fetch again, just invalidate the cache
          expect(spyQueryBindings).toHaveBeenCalledTimes(1);

          localInstance.voidMetadataEmitter.cachedStatistics = [ <any> {} ];

          expect(localInstance.voidMetadataEmitter.cachedStatistics).not.toHaveLength(0);

          // With context
          await localInstance.writeQueryResult(
            engine,
            new PassThrough(),
            new PassThrough(),
            request,
            response,
            {
              type: 'query',
              value: query,
              context: { [KeysQueryOperation.operation.name]: { type: Algebra.Types.DELETE_INSERT }},
            },
            mediaType,
            false,
            true,
            0,
          );

          expect(localInstance.voidMetadataEmitter.cachedStatistics).toHaveLength(0);
          expect(spyQueryBindings).toHaveBeenCalledTimes(1);
        });
      });

      it('should fallback to SPARQL JSON for bindings if media type is falsy', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ resultType: 'bindings' });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': 'application/sparql-results+json', 'Access-Control-Allow-Origin': '*' },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('test_query_result');
      });

      it('should fallback to SPARQL JSON for booleans if media type is falsy', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ type: 'boolean' });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': 'application/sparql-results+json', 'Access-Control-Allow-Origin': '*' },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('test_query_result');
      });

      it('should fallback to TriG for quads if media type is falsy', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ resultType: 'quads' });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': 'application/trig', 'Access-Control-Allow-Origin': '*' },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('test_query_result');
      });

      it('should stop a query that timed out, and end its response', async() => {
        const stderr = new PassThrough();
        const stopQuery = jest.fn();
        instance.timeOutQuery(3, response, stopQuery, stderr);
        stderr.end();
        await expect(stringifyStream(stderr)).resolves.toBe(`Worker ${process.pid} timed out for query 3.\n`);
        expect(stopQuery).toHaveBeenCalledTimes(1);
        expect(response.end).toHaveBeenCalledWith('!TIMEDOUT!');
        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should not end the response of a query that timed out if it has ended already', () => {
        Object.defineProperty(response, 'writableEnded', { value: true });
        instance.timeOutQuery(3, response, jest.fn(), new PassThrough());
        expect(response.end).not.toHaveBeenCalled();
      });

      describe('when a query is stopped', () => {
        let engine: any;
        let stream: ArrayIterator<RDF.Bindings>;
        let contexts: any[];

        beforeEach(async() => {
          engine = await new QueryEngineFactoryBase().create();
          stream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
          contexts = [];
          engine.query = jest.fn(async(_: string, context: any) => {
            contexts.push(context);
            return { resultType: 'bindings', execute: async() => stream };
          });
          engine.resultToString = jest.fn(async(result: any) => {
            await result.execute();
            return { data: new PassThrough() };
          });
        });

        async function write(): Promise<void> {
          await instance.writeQueryResult(
            engine,
            new PassThrough(),
            new PassThrough(),
            request,
            response,
            query,
            '',
            false,
            true,
            0,
          );
        }

        it('should abort the HTTP requests and destroy the results of a query that times out', async() => {
          await write();
          const signal: AbortSignal = contexts[0][KeysHttp.httpAbortSignal.name];
          expect(signal.aborted).toBe(false);
          expect(stream.destroyed).toBe(false);

          jest.runAllTimers();
          expect(signal.aborted).toBe(true);
          expect(stream.destroyed).toBe(true);
          expect(response.end).toHaveBeenCalledWith('!TIMEDOUT!');
        });

        it('should stop a query of which the response is closed before it was finished', async() => {
          await write();
          response.emit('close');
          expect(contexts[0][KeysHttp.httpAbortSignal.name].aborted).toBe(true);
          expect(stream.destroyed).toBe(true);
        });

        it('should check whether a stopped query keeps the worker busy', async() => {
          instance.stoppedQueryMonitor = <any> { queryStopped: jest.fn() };
          await write();
          response.emit('close');
          expect(instance.stoppedQueryMonitor!.queryStopped).toHaveBeenCalledTimes(1);
        });

        it('should not stop a query of which the response was finished', async() => {
          await write();
          Object.defineProperty(response, 'writableFinished', { value: true });
          response.emit('close');
          expect(contexts[0][KeysHttp.httpAbortSignal.name].aborted).toBe(false);
          expect(stream.destroyed).toBe(false);
        });

        it('should not write the results of a query that timed out before it was executed', async() => {
          let resolveQuery: (result: any) => void;
          engine.query = () => new Promise(resolve => resolveQuery = resolve);
          const written = write();
          await new Promise(setImmediate);
          jest.runAllTimers();
          resolveQuery!({ resultType: 'bindings', execute: async() => stream });
          await written;
          expect(engine.resultToString).not.toHaveBeenCalled();
          expect(response.writeHead).not.toHaveBeenCalled();
          expect(response.end).toHaveBeenCalledTimes(1);
        });

        it('should not report the failure of a query that timed out', async() => {
          let rejectQuery: (error: Error) => void;
          engine.query = () => new Promise((_, reject) => rejectQuery = reject);
          const written = write();
          await new Promise(setImmediate);
          jest.runAllTimers();
          rejectQuery!(new Error('aborted'));
          await written;
          expect(response.writeHead).not.toHaveBeenCalled();
          expect(response.end).toHaveBeenCalledTimes(1);
        });

        it('should destroy results of a query that are created after it timed out', async() => {
          engine.resultToString = jest.fn(async(result: any) => {
            jest.runAllTimers();
            await result.execute();
            return { data: new PassThrough() };
          });
          await write();
          expect(stream.destroyed).toBe(true);
          expect(response.writeHead).not.toHaveBeenCalled();
        });

        it('should not report a serialization failure of a query that timed out', async() => {
          engine.resultToString = jest.fn(async() => {
            jest.runAllTimers();
            throw new Error('serialization failure');
          });
          await write();
          expect(response.writeHead).not.toHaveBeenCalled();
          expect(response.end).toHaveBeenCalledTimes(1);
        });

        it('should abort the HTTP requests of a query if the abort signal of the context aborts', async() => {
          const abortController = new AbortController();
          instance = new HttpServiceSparqlEndpoint({
            ...argsDefault,
            context: { [KeysHttp.httpAbortSignal.name]: abortController.signal },
          });
          await write();
          const signal: AbortSignal = contexts[0][KeysHttp.httpAbortSignal.name];
          expect(signal.aborted).toBe(false);
          abortController.abort();
          expect(signal.aborted).toBe(true);
        });
      });

      it('should time out the query in the worker', async() => {
        jest.spyOn(instance, 'timeOutQuery').mockImplementation();
        const stderr = new PassThrough();
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ resultType: 'bindings' });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          stderr,
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 60_000);
        expect(instance.timeOutQuery).not.toHaveBeenCalled();
        jest.runAllTimers();
        expect(instance.timeOutQuery).toHaveBeenCalledWith(0, response, expect.any(Function), stderr);

        // A query that timed out is not reported as completed
        response.emit('close');
        stderr.end();
        await expect(stringifyStream(stderr)).resolves.toBe(
          `Worker ${process.pid} got assigned a new query (0).\n`,
        );
      });

      it('should clear the timeout when the response closes', async() => {
        jest.spyOn(instance, 'timeOutQuery').mockImplementation();
        const stderr = new PassThrough();
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ resultType: 'bindings' });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          stderr,
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        response.emit('close');
        expect(clearTimeout).toHaveBeenCalledTimes(1);
        jest.runAllTimers();
        expect(instance.timeOutQuery).not.toHaveBeenCalled();
        stderr.end();
        await expect(stringifyStream(stderr)).resolves.toBe(
          `Worker ${process.pid} got assigned a new query (0).\nWorker ${process.pid} has completed query 0.\n`,
        );
      });

      it('should clear the timeout when the client disconnects during the query', async() => {
        jest.spyOn(instance, 'timeOutQuery').mockImplementation();
        const engine = await new QueryEngineFactoryBase().create();
        // A query that never settles, so that the response closes while the execution is still running
        engine.query = () => new Promise(() => {
          // Do nothing
        });

        const written = instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );
        await new Promise(setImmediate);

        response.emit('close');
        jest.runAllTimers();
        expect(instance.timeOutQuery).not.toHaveBeenCalled();
        expect(written).toBeInstanceOf(Promise);
      });

      it('should clear the timeout for a query that fails', async() => {
        jest.spyOn(instance, 'timeOutQuery').mockImplementation();
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => Promise.reject(new Error('Query failure'));

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        response.emit('close');
        jest.runAllTimers();
        expect(instance.timeOutQuery).not.toHaveBeenCalled();
      });

      it('should not execute an update again while serializing the result', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        // The update quads mediator consumes the quad streams of the update,
        // so its execution only ever settles the first time it is invoked.
        let started = false;
        const execute = jest.fn(() => {
          if (started) {
            return new Promise<void>(() => {
              // Never settles, as the quad streams have already been consumed
            });
          }
          started = true;
          return Promise.resolve();
        });
        engine.query = () => ({ resultType: 'void', execute });
        // Like the simple serializer, which awaits the update before writing its response
        engine.resultToString = (result: any) => ({
          data: Readable.from((async function* () {
            await result.execute();
            yield 'ok';
          })()),
        });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        // Without memoizing the execution, the response would never be ended
        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(execute).toHaveBeenCalledTimes(1);
      });

      it('should fallback to simple for updates if media type is falsy', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ resultType: 'void', execute: () => Promise.resolve() });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': 'simple', 'Access-Control-Allow-Origin': '*' },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('test_query_result');
      });

      it('should fallback to simple for updates if the media type cannot represent updates', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        const execute = jest.fn(() => Promise.resolve());
        engine.query = () => ({ resultType: 'void', execute });
        engine.resultToString = jest.fn(async(_result: any, mediaType: string) => {
          if (mediaType !== 'simple') {
            throw new Error(`Unsupported media type ${mediaType}`);
          }
          return { data: Readable.from([ 'ok\n' ]) };
        });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          'application/sparql-results+xml',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(execute).toHaveBeenCalledTimes(1);
        expect(engine.resultToString).toHaveBeenCalledTimes(2);
        expect(response.writeHead).toHaveBeenCalledTimes(1);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          200,
          { 'content-type': 'simple', 'Access-Control-Allow-Origin': '*' },
        );
        response.push(null);
        const responseString = await stringifyStream(response);
        expect(responseString).toBe('ok\n');
      });

      it('should end the response with an error if updates cannot be serialized as simple either', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ resultType: 'void', execute: () => Promise.resolve() });
        engine.resultToString = jest.fn(async() => {
          throw new Error('Unsupported media type');
        });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          'application/sparql-results+xml',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBe(
          'The response for the given query could not be serialized for the requested media type\n',
        );
        expect(engine.resultToString).toHaveBeenCalledTimes(2);
        expect(response.writeHead).toHaveBeenLastCalledWith(
          400,
          { 'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN, 'Access-Control-Allow-Origin': '*' },
        );
      });

      it('should end the response with an error if updates cannot be serialized as the requested simple', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        engine.query = () => ({ resultType: 'void', execute: () => Promise.resolve() });
        engine.resultToString = jest.fn(async() => {
          throw new Error('Unsupported media type');
        });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          'simple',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBe(
          'The response for the given query could not be serialized for the requested media type\n',
        );
        expect(engine.resultToString).toHaveBeenCalledTimes(1);
      });

      it('should set readOnly in the context if called with readOnly true', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        jest.spyOn(engine, 'query').mockImplementation(() => ({ resultType: 'bindings' }));

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          true,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(engine.query).toHaveBeenCalledWith('default_test_query', {
          '@comunica/actor-init-query:baseIRI': 'http://localhost:3000/sparql',
          [KeysQueryOperation.readOnly.name]: true,
          [KeysHttp.httpAbortSignal.name]: expect.any(AbortSignal),
        });
      });

      it('should set not readOnly in the context if called with readOnly false', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        jest.spyOn(engine, 'query').mockImplementation(() => ({ resultType: 'bindings' }));

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          false,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(engine.query).toHaveBeenCalledWith('default_test_query', {
          '@comunica/actor-init-query:baseIRI': 'http://localhost:3000/sparql',
          [KeysHttp.httpAbortSignal.name]: expect.any(AbortSignal),
        });
      });

      it('should not override context entries by default', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        jest.spyOn(engine, 'query').mockImplementation(() => ({ resultType: 'bindings' }));

        query.context = { overrideKey: 'overrideValue' };

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          false,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(engine.query).toHaveBeenCalledWith('default_test_query', {
          '@comunica/actor-init-query:baseIRI': 'http://localhost:3000/sparql',
          [KeysHttp.httpAbortSignal.name]: expect.any(AbortSignal),
        });
      });

      it('should override context entries if contextOverride is enabled', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        jest.spyOn(engine, 'query').mockImplementation(() => ({ resultType: 'bindings' }));

        query.context = { overrideKey: 'overrideValue' };

        instance = new HttpServiceSparqlEndpoint({ ...argsDefault, workers: 4, contextOverride: true });
        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          query,
          '',
          false,
          false,
          0,
        );

        await expect(endCalledPromise).resolves.toBeFalsy();
        expect(engine.query).toHaveBeenCalledWith('default_test_query', {
          '@comunica/actor-init-query:baseIRI': 'http://localhost:3000/sparql',
          overrideKey: 'overrideValue',
          [KeysHttp.httpAbortSignal.name]: expect.any(AbortSignal),
        });
      });

      describe('with a protocol-specified dataset', () => {
        let engine: any;

        beforeEach(async() => {
          engine = await new QueryEngineFactoryBase().create();
          jest.spyOn(engine, 'query').mockImplementation(() => ({ resultType: 'bindings' }));
        });

        async function writeResult(): Promise<void> {
          await instance.writeQueryResult(
            engine,
            new PassThrough(),
            new PassThrough(),
            request,
            response,
            query,
            '',
            false,
            false,
            0,
          );
          await expect(endCalledPromise).resolves.toBeFalsy();
        }

        const datasetUrl = '/sparql?query=test_query&default-graph-uri=http%3A%2F%2Fexample.org%2Fg1' +
          '&named-graph-uri=http%3A%2F%2Fexample.org%2Fn1&named-graph-uri=http%3A%2F%2Fexample.org%2Fn2';

        it('should not modify the query when the request has no URL', async() => {
          request.url = undefined;

          await writeResult();

          expect(engine.query).toHaveBeenCalledWith('default_test_query', expect.anything());
        });

        it('should wrap a query in the protocol-specified dataset', async() => {
          request.url = datasetUrl;
          engine.explain = jest.fn(() => Promise.resolve({ data: ask }));

          await writeResult();

          expect(engine.query).toHaveBeenCalledWith(from, expect.anything());
        });

        it('should replace the dataset that the query itself defines', async() => {
          request.url = datasetUrl;
          engine.explain = jest.fn(() => Promise.resolve({
            data: { type: Algebra.Types.FROM, input: ask, default: [ DF.namedNode('http://example.org/other') ], named: []},
          }));

          await writeResult();

          expect(engine.query).toHaveBeenCalledWith(from, expect.anything());
        });

        it('should apply the protocol-specified dataset to the where clause of an update', async() => {
          request.url = '/sparql?using-graph-uri=http%3A%2F%2Fexample.org%2Fg1';
          query = { type: 'void', value: 'default_test_query', context: undefined };
          engine.explain = jest.fn(() => Promise.resolve({
            data: { type: Algebra.Types.DELETE_INSERT, insert: [], where: bgp },
          }));

          await writeResult();

          expect(engine.query).toHaveBeenCalledWith({
            type: Algebra.Types.DELETE_INSERT,
            insert: [],
            where: { type: Algebra.Types.FROM, input: bgp, default: [ DF.namedNode('http://example.org/g1') ], named: []},
          }, expect.anything());
        });
      });
    });

    describe('a configured base IRI', () => {
      it('should take precedence over the base IRI of the endpoint', async() => {
        const engine = await new QueryEngineFactoryBase().create();
        jest.spyOn(engine, 'query').mockImplementation(() => ({ resultType: 'bindings' }));
        const response: any = new ServerResponseMock();
        const request: any = Readable.from([ 'default_request_content' ]);
        request.url = '/sparql';
        request.headers = { host: 'localhost:3000' };
        request.socket = {};
        instance = new HttpServiceSparqlEndpoint({
          ...argsDefault,
          context: { '@comunica/actor-init-query:baseIRI': 'https://example.org/sparql' },
        });

        await instance.writeQueryResult(
          engine,
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: 'default_test_query', context: undefined },
          '',
          false,
          false,
          0,
        );

        expect(engine.query).toHaveBeenCalledWith('default_test_query', {
          '@comunica/actor-init-query:baseIRI': 'https://example.org/sparql',
          [KeysHttp.httpAbortSignal.name]: expect.any(AbortSignal),
        });
      });
    });

    describe('parseRequestUrl', () => {
      it('should parse an empty url as the root path', () => {
        expect(HttpServiceSparqlEndpoint.parseRequestUrl())
          .toEqual({ pathname: '/', search: '', query: {}});
      });

      it('should decode query parameters', () => {
        expect(HttpServiceSparqlEndpoint.parseRequestUrl('/sparql?query=ASK%20%7B%7D&a=b+c&default'))
          .toEqual({ pathname: '/sparql', search: '?query=ASK%20%7B%7D&a=b+c&default', query: {
            query: 'ASK {}',
            a: 'b c',
            default: '',
          }});
      });

      it('should collect the values of repeated query parameters', () => {
        expect(HttpServiceSparqlEndpoint.parseRequestUrl('/sparql?g=a&g=b&g=c&h=d').query)
          .toEqual({ g: [ 'a', 'b', 'c' ], h: 'd' });
      });

      it('should only decode query parameters once', () => {
        expect(HttpServiceSparqlEndpoint.parseRequestUrl('/store?graph=http://example.org/%2531').query)
          .toEqual({ graph: 'http://example.org/%31' });
      });

      it('should not decode the path', () => {
        expect(HttpServiceSparqlEndpoint.parseRequestUrl('/store/%31.ttl').pathname).toBe('/store/%31.ttl');
      });

      it('should not interpret a path starting with // as a host', () => {
        expect(HttpServiceSparqlEndpoint.parseRequestUrl('//example.org/sparql').pathname)
          .toBe('//example.org/sparql');
      });

      it('should parse an absolute url', () => {
        expect(HttpServiceSparqlEndpoint.parseRequestUrl('http://example.org/sparql?query=q'))
          .toEqual({ pathname: '/sparql', search: '?query=q', query: { query: 'q' }});
      });

      it('should throw on an invalid url', () => {
        expect(() => HttpServiceSparqlEndpoint.parseRequestUrl('http://[')).toThrow('Invalid URL');
      });
    });

    describe('getProtocolDataset', () => {
      it('should be empty when no dataset is specified', () => {
        expect(HttpServiceSparqlEndpoint.getProtocolDataset(<any> { query: {}}, 'query'))
          .toEqual({ default: [], named: []});
      });

      it('should handle single and repeated query dataset parameters', () => {
        expect(HttpServiceSparqlEndpoint.getProtocolDataset(<any> { query: {
          'default-graph-uri': 'http://example.org/g1',
          'named-graph-uri': [ 'http://example.org/n1', 'http://example.org/n2' ],
        }}, 'query')).toEqual({
          default: [ DF.namedNode('http://example.org/g1') ],
          named: [ DF.namedNode('http://example.org/n1'), DF.namedNode('http://example.org/n2') ],
        });
      });

      it('should handle the update dataset parameters', () => {
        expect(HttpServiceSparqlEndpoint.getProtocolDataset(<any> { query: {
          'using-graph-uri': 'http://example.org/g1',
          'using-named-graph-uri': 'http://example.org/n1',
          'default-graph-uri': 'http://example.org/ignored',
        }}, 'void')).toEqual({
          default: [ DF.namedNode('http://example.org/g1') ],
          named: [ DF.namedNode('http://example.org/n1') ],
        });
      });
    });

    describe('applyUpdateDataset', () => {
      const algebraFactory = new AlgebraFactory(DF);
      const dataset = { default: [ DF.namedNode('http://example.org/g1') ], named: []};

      it('should apply the dataset to all updates of a composite update', () => {
        expect(HttpServiceSparqlEndpoint.applyUpdateDataset(algebraFactory, <any> {
          type: Algebra.Types.COMPOSITE_UPDATE,
          updates: [{ type: Algebra.Types.DELETE_INSERT, insert: [], where: bgp }],
        }, dataset)).toEqual({
          type: Algebra.Types.COMPOSITE_UPDATE,
          updates: [{
            type: Algebra.Types.DELETE_INSERT,
            insert: [],
            where: { type: Algebra.Types.FROM, input: bgp, ...dataset },
          }],
        });
      });

      it('should not modify updates without a where clause', () => {
        const clear = { type: Algebra.Types.CLEAR, source: 'ALL', silent: false };
        expect(HttpServiceSparqlEndpoint.applyUpdateDataset(algebraFactory, clear, dataset)).toBe(clear);
      });

      it('should not modify delete/insert operations without a where clause', () => {
        const deleteInsert = { type: Algebra.Types.DELETE_INSERT, insert: []};
        expect(HttpServiceSparqlEndpoint.applyUpdateDataset(algebraFactory, deleteInsert, dataset))
          .toBe(deleteInsert);
      });

      it('should error on updates that define their own dataset', () => {
        expect(() => HttpServiceSparqlEndpoint.applyUpdateDataset(algebraFactory, <any> {
          type: Algebra.Types.DELETE_INSERT,
          insert: [],
          where: { type: Algebra.Types.FROM, input: bgp, default: [], named: []},
        }, dataset)).toThrow(`A request with a using-graph-uri or using-named-graph-uri parameter can not contain a USING, USING NAMED or WITH clause`);
      });
    });

    describe('getBaseIRI', () => {
      it('should use the host and the path of the request', () => {
        expect(HttpServiceSparqlEndpoint
          .getBaseIRI(<any> { headers: { host: 'example.org' }, socket: {}}, 3_000))
          .toBe('http://example.org/sparql');
      });

      it('should fall back to the port of the service when the request has no host', () => {
        expect(HttpServiceSparqlEndpoint.getBaseIRI(<any> { headers: {}, socket: {}}, 1_234))
          .toBe('http://localhost:1234/sparql');
      });

      it('should use the given path', () => {
        expect(HttpServiceSparqlEndpoint
          .getBaseIRI(<any> { headers: { host: 'example.org' }, socket: {}}, 3_000, '/store'))
          .toBe('http://example.org/store');
      });

      it('should use https when the request was received over an encrypted socket', () => {
        expect(HttpServiceSparqlEndpoint
          .getBaseIRI(<any> { headers: { host: 'example.org' }, socket: { encrypted: true }}, 3_000))
          .toBe('https://example.org/sparql');
      });
    });

    describe('writeGraphStoreResult', () => {
      let engine: any;
      let response: any;
      let stdout: PassThrough;
      let request: any;
      let endCalledPromise: Promise<string>;
      let result: any;

      beforeEach(async() => {
        engine = await new QueryEngineFactoryBase().create();
        response = new ServerResponseMock();
        stdout = new PassThrough();
        request = { method: 'GET', url: 'url_sparql_graph', headers: {}, socket: {}};
        endCalledPromise = new Promise(resolve => response.onEnd = resolve);
        result = { resultType: 'quads' };
      });

      it('should write a response without a graph', async() => {
        await instance.writeGraphStoreResult(
          engine,
          stdout,
          request,
          response,
          { status: 404, message: 'The graph does not exist.' },
          'text/turtle',
        );

        expect(response.writeHead).toHaveBeenCalledWith(404, {
          'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN,
          'Access-Control-Allow-Origin': '*',
        });
        await expect(endCalledPromise).resolves.toBe('The graph does not exist.\n');
      });

      it('should write a response without a graph and without a message', async() => {
        await instance.writeGraphStoreResult(
          engine,
          stdout,
          request,
          response,
          { status: 201, headers: { Location: 'http://example.org/sparql/g' }},
          'text/turtle',
        );

        expect(response.writeHead).toHaveBeenCalledWith(201, {
          'content-type': HttpServiceSparqlEndpoint.MIME_PLAIN,
          'Access-Control-Allow-Origin': '*',
          Location: 'http://example.org/sparql/g',
        });
        await expect(endCalledPromise).resolves.toBeUndefined();
      });

      it('should serialize a graph in the requested media type', async() => {
        await instance
          .writeGraphStoreResult(engine, stdout, request, response, { status: 200, result }, 'mtype_1');

        expect(response.writeHead).toHaveBeenCalledWith(200, {
          'content-type': 'mtype_1',
          'Access-Control-Allow-Origin': '*',
        });
        await expect(endCalledPromise).resolves.toBeFalsy();
        response.push(null);
        await expect(stringifyStream(response)).resolves.toBe('test_query_result');
      });

      it('should serialize a graph as Turtle by default', async() => {
        await instance
          .writeGraphStoreResult(engine, stdout, request, response, { status: 200, result }, <any> null);

        expect(response.writeHead).toHaveBeenCalledWith(200, {
          'content-type': 'text/turtle',
          'Access-Control-Allow-Origin': '*',
        });
      });

      it('should not write a body for a HEAD request', async() => {
        request.method = 'HEAD';
        await instance
          .writeGraphStoreResult(engine, stdout, request, response, { status: 200, result }, 'mtype_1');

        expect(response.writeHead).toHaveBeenCalledWith(200, {
          'content-type': 'mtype_1',
          'Access-Control-Allow-Origin': '*',
        });
        await expect(endCalledPromise).resolves.toBeUndefined();
      });

      it('should end the response when the graph could not be serialized', async() => {
        await instance.writeGraphStoreResult(
          engine,
          stdout,
          request,
          response,
          { status: 200, result },
          'mediatype_throwerror',
        );

        await expect(endCalledPromise).resolves
          .toBe('The graph could not be serialized for the requested media type.\n');
      });

      it('should end the response when the serialization errors', async() => {
        await instance.writeGraphStoreResult(
          engine,
          stdout,
          request,
          response,
          { status: 200, result },
          'mediatype_queryresultstreamerror',
        );

        await expect(endCalledPromise).resolves.toBe('An internal server error occurred.\n');
      });
    });

    describe('stopResponse', () => {
      let response: any;
      let eventEmitter: any;
      const endListener = jest.fn();
      let stderr: PassThrough;
      beforeEach(() => {
        endListener.mockClear();
        (<any> instance).timeout = 1_500;
        response = new ServerResponseMock();
        eventEmitter = Readable.from([ 'queryresult' ]);
        eventEmitter.addListener('test', endListener);
        stderr = new PassThrough();
      });

      it('should not error when eventEmitter is undefined', async() => {
        instance.stopResponse(response, 0, stderr);
        response.emit('close');
      });

      it('should do nothing when no timeout or close event occurs', async() => {
        instance.stopResponse(response, 0, stderr, eventEmitter);
        // Not waiting for timeout to occur

        expect(eventEmitter.listeners('test')).toHaveLength(1);
        expect(response.end).not.toHaveBeenCalled();
        expect(endListener).not.toHaveBeenCalled();
        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should remove event eventlisteners from eventEmitter when response is closed', async() => {
        instance.stopResponse(response, 0, stderr, eventEmitter);
        response.emit('close');

        expect(eventEmitter.listeners('test')).toHaveLength(0);
        expect(response.end).toHaveBeenCalledTimes(1);
        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should void error events', async() => {
        instance.stopResponse(response, 0, stderr, eventEmitter);
        response.emit('close');

        eventEmitter.emit('error', new Error('Ignored stopResponse error'));
      });

      it('should exit when freshWorkerPerQuery is enabled', async() => {
        instance = new HttpServiceSparqlEndpoint({ ...argsDefault, workers: 4, freshWorkerPerQuery: true });

        instance.stopResponse(response, 0, stderr, eventEmitter);
        response.emit('close');

        expect(process.exit).toHaveBeenCalledWith(15);
      });
    });

    describe('writeHtmlView', () => {
      let response: any;
      let request: any;
      let endCalledPromise: any;

      beforeEach(() => {
        response = new ServerResponseMock();
        request = Readable.from([ 'default_request_content' ]);
        request.url = '/sparql';
        request.method = 'GET';
        request.headers = { host: 'localhost:3000' };
        endCalledPromise = new Promise(resolve => response.onEnd = resolve);
      });

      it('should write HTML content with correct headers', async() => {
        await instance.writeHtmlView(
          new PassThrough(),
          request,
          response,
        );

        await expect(endCalledPromise).resolves.toBeTruthy();
        expect(response.writeHead).toHaveBeenCalledWith(
          200,
          {
            'content-type': HttpServiceSparqlEndpoint.MIME_HTML,
            'Access-Control-Allow-Origin': '*',
          },
        );
      });

      it('should replace endpoint path placeholder with request URL', async() => {
        request.url = '/custom-endpoint';
        await instance.writeHtmlView(
          new PassThrough(),
          request,
          response,
        );

        const html = await endCalledPromise;
        expect(html).toContain('window.location.origin + "/custom-endpoint"');
        expect(html).not.toContain('%%ENDPOINT_PATH%%');
      });

      it('should replace default query placeholder', async() => {
        await instance.writeHtmlView(
          new PassThrough(),
          request,
          response,
        );

        const html = await endCalledPromise;
        expect(html).toContain('SELECT * WHERE');
        expect(html).toContain('LIMIT 100');
        expect(html).not.toContain('%%DEFAULT_QUERY%%');
      });

      it('should use /sparql as default endpoint when request.url is undefined', async() => {
        request.url = undefined;
        await instance.writeHtmlView(
          new PassThrough(),
          request,
          response,
        );

        const html = await endCalledPromise;
        expect(html).toContain('window.location.origin + "/sparql"');
      });

      it('should include Comunica branding in HTML', async() => {
        await instance.writeHtmlView(
          new PassThrough(),
          request,
          response,
        );

        const html = await endCalledPromise;
        expect(html).toContain('Comunica SPARQL Endpoint');
      });
    });

    describe('writeQueryResult with HTML Accept header', () => {
      let response: any;
      let request: any;

      beforeEach(() => {
        response = new ServerResponseMock();
        request = Readable.from([ 'default_request_content' ]);
        request.url = '/sparql';
        request.method = 'GET';
        request.socket = {};
        request.headers = {
          host: 'localhost:3000',
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        };
      });

      it('should call writeHtmlView when Accept header contains text/html and no query', async() => {
        const spyWriteHtmlView = jest.spyOn(instance, 'writeHtmlView');

        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: '', context: undefined },
          'application/sparql-results+json',
          false,
          true,
          0,
        );

        expect(spyWriteHtmlView).toHaveBeenCalledTimes(1);
        expect(spyWriteHtmlView).toHaveBeenCalledWith(
          expect.any(PassThrough),
          request,
          response,
        );
      });

      it('should not call writeHtmlView when Accept header does not contain text/html', async() => {
        request.headers.accept = 'application/json';
        const spyWriteHtmlView = jest.spyOn(instance, 'writeHtmlView');
        const spyWriteServiceDescription = jest.spyOn(instance, 'writeServiceDescription');

        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: '', context: undefined },
          'application/json',
          false,
          true,
          0,
        );

        expect(spyWriteHtmlView).toHaveBeenCalledTimes(0);
        expect(spyWriteServiceDescription).toHaveBeenCalledTimes(1);
      });

      it('should not call writeHtmlView when RDF is preferred over text/html', async() => {
        request.headers.accept = 'application/n-quads,text/turtle;q=0.6,text/html;q=0.2';
        const spyWriteHtmlView = jest.spyOn(instance, 'writeHtmlView');
        const spyWriteServiceDescription = jest.spyOn(instance, 'writeServiceDescription');

        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: '', context: undefined },
          'application/n-quads',
          false,
          true,
          0,
        );

        expect(spyWriteHtmlView).toHaveBeenCalledTimes(0);
        expect(spyWriteServiceDescription).toHaveBeenCalledTimes(1);
      });

      it('should not call writeHtmlView when query is provided even with text/html Accept header', async() => {
        const spyWriteHtmlView = jest.spyOn(instance, 'writeHtmlView');

        await instance.writeQueryResult(
          await new QueryEngineFactoryBase().create(),
          new PassThrough(),
          new PassThrough(),
          request,
          response,
          { type: 'query', value: 'SELECT * WHERE { ?s ?p ?o }', context: undefined },
          'text/html',
          false,
          true,
          0,
        );

        expect(spyWriteHtmlView).toHaveBeenCalledTimes(0);
      });
    });

    describe('prefersHtml', () => {
      function prefersHtml(accept: string | undefined, mediaType: string): boolean {
        return HttpServiceSparqlEndpoint.prefersHtml(<any> { headers: { accept }}, mediaType);
      }

      it('should be true for browsers', () => {
        expect(prefersHtml('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'application/xml'))
          .toBe(true);
      });

      it('should be true when only text/html or text/* is accepted', () => {
        expect(prefersHtml('text/html', 'text/turtle')).toBe(true);
        expect(prefersHtml('text/*', 'application/n-quads')).toBe(true);
      });

      it('should be false when text/html is accepted as much as the service description', () => {
        expect(prefersHtml(undefined, 'application/n-quads')).toBe(false);
        expect(prefersHtml('*/*', 'application/n-quads')).toBe(false);
        expect(prefersHtml('text/*', 'text/turtle')).toBe(false);
        expect(prefersHtml('text/html,text/turtle', 'text/turtle')).toBe(false);
      });

      it('should be false when the service description is preferred over text/html', () => {
        expect(prefersHtml('application/n-quads,text/html;q=0.2', 'application/n-quads')).toBe(false);
        expect(prefersHtml('text/turtle', 'text/turtle')).toBe(false);
      });

      it('should be false when text/html is not acceptable', () => {
        expect(prefersHtml('text/html;q=0', 'text/turtle')).toBe(false);
      });
    });

    describe('parseBody', () => {
      let httpRequestMock: any;
      const testRequestBody = 'teststring';
      beforeEach(() => {
        httpRequestMock = Readable.from([ testRequestBody ]);
        httpRequestMock.headers = { 'content-type': 'contenttypewhichdefinitelydoesnotexist' };
      });

      it('should reject if the stream emits an error', async() => {
        httpRequestMock._read = () => httpRequestMock.emit('error', new Error('error'));
        await expect(instance.parseBody(httpRequestMock)).rejects.toBeTruthy();
      });

      it('should set encoding of the request to utf8', async() => {
        httpRequestMock.setEncoding(null);
        (<any> instance).parseBody(httpRequestMock)
          .catch(() => {
            // Ignore error
          });
        expect(httpRequestMock._readableState.encoding).toBe('utf8');
      });

      it('should reject without content-type', async() => {
        httpRequestMock.headers = {};
        await expect(instance.parseBody(httpRequestMock)).rejects
          .toThrow(`Invalid request body received, query type could not be determined`);
      });

      it('should reject if the query is invalid and the content-type is application/x-www-form-urlencoded', async() => {
        httpRequestMock.headers = { 'content-type': 'application/x-www-form-urlencoded' };
        await expect(instance.parseBody(httpRequestMock)).rejects
          .toThrow(`Invalid request body received, query type could not be determined`);
      });

      it('should parse query from url if the content-type is application/x-www-form-urlencoded', async() => {
        const exampleQueryString = 'query=SELECT%20*%20WHERE%20%7B%3Fs%20%3Fp%20%3Fo%7D';
        httpRequestMock = Readable.from([ exampleQueryString ]);
        httpRequestMock.headers = { 'content-type': 'application/x-www-form-urlencoded' };

        await expect(instance.parseBody(httpRequestMock)).resolves.toEqual({
          type: 'query',
          value: querystring.parse(exampleQueryString).query,
        });
      });

      it('should parse update from url if the content-type is application/x-www-form-urlencoded', async() => {
        const exampleQueryString = 'update=INSERT%20*%20WHERE%20%7B%3Fs%20%3Fp%20%3Fo%7D';
        httpRequestMock = Readable.from([ exampleQueryString ]);
        httpRequestMock.headers = { 'content-type': 'application/x-www-form-urlencoded' };

        await expect(instance.parseBody(httpRequestMock)).resolves.toEqual({
          type: 'void',
          value: querystring.parse(exampleQueryString).update,
        });
      });

      it('should parse context from url if the content-type is application/x-www-form-urlencoded', async() => {
        const exampleQueryString = 'query=SELECT%20*%20WHERE%20%7B%3Fs%20%3Fp%20%3Fo%7D&context={"a":"b"}';
        httpRequestMock = Readable.from([ exampleQueryString ]);
        httpRequestMock.headers = { 'content-type': 'application/x-www-form-urlencoded' };

        await expect(instance.parseBody(httpRequestMock)).resolves.toEqual({
          type: 'query',
          value: querystring.parse(exampleQueryString).query,
          context: { a: 'b' },
        });
      });

      it(`should reject if the context is invalid and the content-type is application/x-www-form-urlencoded`, async() => {
        const exampleQueryString = 'query=SELECT%20*%20WHERE%20%7B%3Fs%20%3Fp%20%3Fo%7D&context={"a:"b"}';
        httpRequestMock = Readable.from([ exampleQueryString ]);
        httpRequestMock.headers = { 'content-type': 'application/x-www-form-urlencoded' };

        await expect(instance.parseBody(httpRequestMock)).rejects
          .toThrow('Invalid POST body with context received');
      });

      it('should reject if content-type is not application/[sparql-query|x-www-form-urlencoded]', async() => {
        await expect(instance.parseBody(httpRequestMock)).rejects
          .toThrow(`Invalid request body received, query type could not be determined`);
      });

      it('should return input body if content-type is application/sparql-query', async() => {
        httpRequestMock.headers = { 'content-type': 'application/sparql-query' };
        await expect(instance.parseBody(httpRequestMock)).resolves.toEqual({
          type: 'query',
          value: testRequestBody,
        });
      });

      it('should return input body if content-type is application/sparql-update', async() => {
        httpRequestMock.headers = { 'content-type': 'application/sparql-update' };
        await expect(instance.parseBody(httpRequestMock)).resolves.toEqual({
          type: 'void',
          value: testRequestBody,
        });
      });

      it('should reject more than one query parameter', async() => {
        httpRequestMock = Readable.from([ 'query=ASK%20%7B%7D&query=SELECT%20%2A%20%7B%7D' ]);
        httpRequestMock.headers = { 'content-type': 'application/x-www-form-urlencoded' };
        await expect(instance.parseBody(httpRequestMock)).rejects
          .toThrow(`Invalid request body received, it can only contain a single query or update parameter`);
      });

      it('should reject more than one update parameter', async() => {
        httpRequestMock = Readable.from([ 'update=CLEAR%20NAMED&update=CLEAR%20DEFAULT' ]);
        httpRequestMock.headers = { 'content-type': 'application/x-www-form-urlencoded' };
        await expect(instance.parseBody(httpRequestMock)).rejects
          .toThrow(`Invalid request body received, it can only contain a single query or update parameter`);
      });
    });
  });
});
