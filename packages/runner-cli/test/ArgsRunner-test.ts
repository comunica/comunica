import { Writable } from 'node:stream';
import { ActionContext } from '@comunica/core';
import { run } from '@comunica/runner';
import { Readable } from 'readable-stream';
import { runArgs, runArgsInProcess, runArgsInProcessStatic } from '../lib/ArgsRunner';

jest.mock<NodeJS.Process>('process/', () => {
  // Only properties that tests set are replaced, since readable-stream also uses this module
  const overrides: Record<string | symbol, unknown> = {};
  return new Proxy(jest.requireActual('process/'), {
    get: (target, key) => key in overrides ? overrides[key] : Reflect.get(target, key),
    set(target, key, value) {
      overrides[key] = value;
      return true;
    },
  });
});
jest.mock<typeof import('@comunica/runner')>('@comunica/runner', () => <any> ({ run: jest.fn() }));

const mockProcess: Record<string, any> = jest.requireMock('process/');

/**
 * A writable that collects what is written to it, or that fails each write with the given error.
 */
function output(error?: NodeJS.ErrnoException): Writable & { text: string } {
  const writable = <Writable & { text: string }> new Writable({
    write(chunk: Buffer, encoding, callback) {
      if (error) {
        callback(error);
      } else {
        writable.text += chunk.toString();
        callback();
      }
    },
  });
  writable.text = '';
  return writable;
}

function epipe(): NodeJS.ErrnoException {
  return Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
}

/**
 * A readable that emits the given chunks, and only ends if asked.
 */
function result(chunks: string[], end = true): Readable {
  return new Readable({
    read() {
      for (const chunk of chunks.splice(0)) {
        this.push(chunk);
      }
      if (end) {
        this.push(null);
      }
    },
  });
}

/**
 * An exit function that resolves once it is called.
 */
function exitPromise(): [ jest.Mock, Promise<number | undefined> ] {
  let resolve: (code?: number) => void;
  const promise = new Promise<number | undefined>((resolver) => {
    resolve = resolver;
  });
  return [ jest.fn((code?: number) => resolve(code)), promise ];
}

describe('ArgsRunner', () => {
  let stdout: Writable & { text: string };
  let stderr: Writable & { text: string };

  beforeEach(() => {
    jest.clearAllMocks();
    stdout = output();
    stderr = output();
  });

  describe('runArgs', () => {
    function runWith(argv: string[], exit: jest.Mock, context?: ActionContext, out: Writable = stdout): void {
      runArgs('config', argv, <any> process.stdin, <any> out, <any> stderr, exit, {}, 'runner', undefined, context);
    }

    it('writes the output and exits with 0 at its end', async() => {
      jest.mocked(run).mockResolvedValue([{ stdout: result([ 'a', 'b' ]) }]);
      const [ exit, exited ] = exitPromise();
      const context = new ActionContext();
      runWith([ 'arg' ], exit, context);
      await expect(exited).resolves.toBe(0);
      expect(stdout.text).toBe('ab');
      expect(run).toHaveBeenCalledWith('config', {
        argv: [ 'arg' ],
        env: {},
        stdin: process.stdin,
        context,
      }, 'runner', undefined);
    });

    it('creates a context if none is given', async() => {
      jest.mocked(run).mockResolvedValue([{ stdout: result([]) }]);
      const [ exit, exited ] = exitPromise();
      runWith([], exit);
      await expect(exited).resolves.toBe(0);
      expect(jest.mocked(run).mock.calls[0][1].context).toBeInstanceOf(ActionContext);
    });

    it('writes errors and exits with 1 at the end of the error output', async() => {
      jest.mocked(run).mockResolvedValue([{ stderr: result([ 'error' ]) }]);
      const [ exit, exited ] = exitPromise();
      runWith([], exit);
      await expect(exited).resolves.toBe(1);
      expect(stderr.text).toBe('error');
    });

    it.each([ 'stdout', 'stderr' ])('exits with 1 if the %s of the result fails', async(name) => {
      const failing = result([], false);
      jest.mocked(run).mockResolvedValue([{ [name]: failing }]);
      const [ exit, exited ] = exitPromise();
      runWith([], exit);
      await new Promise(setImmediate);
      failing.destroy(new Error('failed'));
      await expect(exited).resolves.toBe(1);
      expect(stderr.text).toBe('failed\n');
    });

    it('exits with 1 if running fails', async() => {
      jest.mocked(run).mockRejectedValue(new Error('failed'));
      const [ exit, exited ] = exitPromise();
      runWith([], exit);
      await expect(exited).resolves.toBe(1);
      expect(stderr.text).toBe('failed\n');
    });

    it('writes stack traces of errors if asked', async() => {
      const error = new Error('failed');
      jest.mocked(run).mockRejectedValue(error);
      const [ exit, exited ] = exitPromise();
      runWith([ '--showStackTrace' ], exit);
      await expect(exited).resolves.toBe(1);
      expect(stderr.text).toBe(`${error.stack}\n`);
    });

    it('stops the query and exits with 0 once the reader of the output is gone', async() => {
      const query = result([ 'a' ], false);
      jest.mocked(run).mockResolvedValue([{ stdout: query }]);
      const [ exit, exited ] = exitPromise();
      runWith([], exit, undefined, output(epipe()));
      await expect(exited).resolves.toBe(0);
      expect(query.destroyed).toBe(true);
      expect(stderr.text).toBe('');
    });

    it('stops the query and exits with 1 if writing the output fails otherwise', async() => {
      const query = result([ 'a' ], false);
      jest.mocked(run).mockResolvedValue([{ stdout: query }]);
      const [ exit, exited ] = exitPromise();
      runWith([], exit, undefined, output(new Error('disk full')));
      await expect(exited).resolves.toBe(1);
      expect(query.destroyed).toBe(true);
      expect(stderr.text).toBe('disk full\n');
    });
  });

  describe('runArgsInProcess', () => {
    beforeEach(() => {
      Object.assign(mockProcess, {
        argv: [ 'node', 'script', 'arg' ],
        env: {},
        stdin: process.stdin,
        stdout,
        stderr,
        exit: jest.fn(),
      });
    });

    it('runs with the arguments and streams of the process', async() => {
      jest.mocked(run).mockResolvedValue([{ stdout: result([ 'a' ]) }]);
      const [ onDone, done ] = exitPromise();
      runArgsInProcess('root', 'default-config', { context: new ActionContext(), onDone });
      await done;
      expect(stdout.text).toBe('a');
      expect(run).toHaveBeenCalledWith('default-config', expect.objectContaining({ argv: [ 'arg' ]}), undefined, {
        mainModulePath: 'root',
      });
      expect(mockProcess.exit).not.toHaveBeenCalled();
    });

    it('uses the config of the environment', async() => {
      mockProcess.env = { COMUNICA_CONFIG: 'env-config' };
      jest.mocked(run).mockResolvedValue([{ stdout: result([]) }]);
      const [ onDone, done ] = exitPromise();
      runArgsInProcess('root', 'default-config', { context: new ActionContext(), onDone });
      await done;
      expect(jest.mocked(run).mock.calls[0][0]).toBe('env-config');
    });

    it('exits the process with other exit codes than 0', async() => {
      jest.mocked(run).mockRejectedValue(new Error('failed'));
      const [ exit, exited ] = exitPromise();
      mockProcess.exit = exit;
      runArgsInProcess('root', 'default-config');
      await expect(exited).resolves.toBe(1);
    });
  });

  describe('runArgsInProcessStatic', () => {
    let actor: { run: jest.Mock };

    beforeEach(() => {
      Object.assign(mockProcess, {
        argv: [ 'node', 'script', 'arg' ],
        env: {},
        stdin: process.stdin,
        stdout,
        stderr,
        exit: jest.fn(),
      });
      actor = { run: jest.fn() };
    });

    describe.each([
      [ 'with', true ],
      [ 'without', false ],
    ])('%s onDone', (_, withOnDone) => {
      let onDone: jest.Mock;
      let options: { context: ActionContext; onDone?: () => void } | undefined;

      beforeEach(() => {
        onDone = jest.fn();
        options = withOnDone ? { context: new ActionContext(), onDone } : undefined;
      });

      it('runs with the arguments and streams of the process, and writes the output', async() => {
        const query = result([ 'a' ]);
        actor.run.mockResolvedValue({ stdout: query });
        // Piping does not end the standard output of the process
        const ended = new Promise(resolve => query.on('end', resolve));
        runArgsInProcessStatic(actor, options);
        await ended;
        await new Promise(setImmediate);
        expect(stdout.text).toBe('a');
        expect(actor.run).toHaveBeenCalledWith({
          argv: [ 'arg' ],
          env: {},
          stdin: process.stdin,
          context: options?.context,
        });
        expect(onDone).toHaveBeenCalledTimes(withOnDone ? 1 : 0);
      });

      it('writes errors and exits with 1 at the end of the error output', async() => {
        actor.run.mockResolvedValue({ stderr: result([ 'error' ]) });
        const [ exit, exited ] = exitPromise();
        mockProcess.exit = exit;
        runArgsInProcessStatic(actor, options);
        await expect(exited).resolves.toBe(1);
        expect(stderr.text).toBe('error');
        expect(onDone).toHaveBeenCalledTimes(withOnDone ? 1 : 0);
      });

      it.each([ 'stdout', 'stderr' ])('exits with 1 if the %s of the result fails', async(name) => {
        const failing = result([], false);
        actor.run.mockResolvedValue({ [name]: failing });
        const [ exit, exited ] = exitPromise();
        mockProcess.exit = exit;
        runArgsInProcessStatic(actor, options);
        await new Promise(setImmediate);
        failing.destroy(new Error('failed'));
        await expect(exited).resolves.toBe(1);
        expect(stderr.text).toBe('failed\n');
        expect(onDone).toHaveBeenCalledTimes(withOnDone ? 1 : 0);
      });

      it('exits with 1 if running fails', async() => {
        actor.run.mockRejectedValue(new Error('failed'));
        const [ exit, exited ] = exitPromise();
        mockProcess.exit = exit;
        runArgsInProcessStatic(actor, options);
        await expect(exited).resolves.toBe(1);
        expect(stderr.text).toBe('failed\n');
        expect(onDone).toHaveBeenCalledTimes(withOnDone ? 1 : 0);
      });

      it('stops the query and exits with 0 once the reader of the output is gone', async() => {
        const query = result([ 'a' ], false);
        actor.run.mockResolvedValue({ stdout: query });
        mockProcess.stdout = output(epipe());
        const [ exit, exited ] = exitPromise();
        mockProcess.exit = exit;
        runArgsInProcessStatic(actor, options);
        await expect(exited).resolves.toBe(0);
        expect(query.destroyed).toBe(true);
        expect(stderr.text).toBe('');
        expect(onDone).toHaveBeenCalledTimes(withOnDone ? 1 : 0);
      });

      it('stops the query and exits with 1 if writing the output fails otherwise', async() => {
        const query = result([ 'a' ], false);
        actor.run.mockResolvedValue({ stdout: query });
        mockProcess.stdout = output(new Error('disk full'));
        const [ exit, exited ] = exitPromise();
        mockProcess.exit = exit;
        runArgsInProcessStatic(actor, options);
        await expect(exited).resolves.toBe(1);
        expect(query.destroyed).toBe(true);
        expect(stderr.text).toBe('disk full\n');
        expect(onDone).toHaveBeenCalledTimes(withOnDone ? 1 : 0);
      });
    });
  });
});
