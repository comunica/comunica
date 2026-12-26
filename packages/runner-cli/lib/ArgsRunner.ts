/* eslint-disable unicorn/no-process-exit */
import type { IActorOutputInit } from '@comunica/bus-init';
import { ActionContext } from '@comunica/core';
import type { ISetupProperties } from '@comunica/runner';
import { run } from '@comunica/runner';
import type { IActionContext } from '@comunica/types';
import type { Readable } from 'readable-stream';

const process: NodeJS.Process = require('process/');

export function runArgs(
  configResourceUrl: string,
  argv: string[],
  stdin: NodeJS.ReadStream,
  stdout: NodeJS.WriteStream,
  stderr: NodeJS.WriteStream,
  exit: (code?: number) => void,
  env: NodeJS.ProcessEnv,
  runnerUri?: string,
  properties?: ISetupProperties,
  context?: IActionContext,
): void {
  run(configResourceUrl, {
    argv,
    env,
    stdin: <Readable><any> stdin,
    context: context ?? new ActionContext(),
  }, runnerUri, properties)
    .then((results: IActorOutputInit[]) => {
      // eslint-disable-next-line unicorn/no-array-for-each
      results.forEach((result: IActorOutputInit) => {
        if (result.stdout) {
          result.stdout.on('error', (error) => {
            stderr.write(errorToString(error, argv));
            exit(1);
          });
          onOutputError(stdout, result.stdout, (error) => {
            stderr.write(errorToString(error, argv));
            exit(1);
          }, () => exit(0));
          result.stdout.pipe(stdout);
          result.stdout.on('end', () => {
            exit(0);
          });
        }
        if (result.stderr) {
          result.stderr.on('error', (error) => {
            stderr.write(errorToString(error, argv));
            exit(1);
          });
          result.stderr.pipe(stderr);
          result.stderr.on('end', () => {
            exit(1);
          });
        }
      });
    }).catch((error: Error) => {
      stderr.write(errorToString(error, argv));
      exit(1);
    });
}

export function runArgsInProcess(
  moduleRootPath: string,
  defaultConfigPath: string,
  options?: { context: IActionContext; onDone?: () => void },
): void {
  const argv = process.argv.slice(2);
  runArgs(
    process.env.COMUNICA_CONFIG ?? defaultConfigPath,
    argv,
    process.stdin,
    process.stdout,
    process.stderr,
    (code?: number) => {
      if (options?.onDone) {
        options?.onDone();
      }
      if (code !== 0) {
        process.exit(code);
      }
    },
    process.env,
    undefined,
    {
      mainModulePath: moduleRootPath,
    },
    options?.context,
  );
}

export function runArgsInProcessStatic(actor: any, options?: { context: IActionContext; onDone?: () => void }): void {
  const argv = process.argv.slice(2);
  actor.run({ argv, env: process.env, stdin: process.stdin, context: options?.context })
    .then((result: IActorOutputInit) => {
      if (result.stdout) {
        result.stdout.on('error', (error) => {
          process.stderr.write(errorToString(error, argv));
          if (options?.onDone) {
            options?.onDone();
          }
          process.exit(1);
        });
        onOutputError(process.stdout, result.stdout, (error) => {
          process.stderr.write(errorToString(error, argv));
          if (options?.onDone) {
            options?.onDone();
          }
          process.exit(1);
        }, () => {
          if (options?.onDone) {
            options?.onDone();
          }
          process.exit(0);
        });
        result.stdout.pipe(process.stdout);
        result.stdout.on('end', () => {
          if (options?.onDone) {
            options?.onDone();
          }
        });
      }
      if (result.stderr) {
        result.stderr.on('error', (error) => {
          process.stderr.write(errorToString(error, argv));
          if (options?.onDone) {
            options?.onDone();
          }
          process.exit(1);
        });
        result.stderr.pipe(process.stderr);
        result.stderr.on('end', () => {
          if (options?.onDone) {
            options?.onDone();
          }
          process.exit(1);
        });
      }
    })
    .catch((error: Error) => {
      process.stderr.write(errorToString(error, argv));
      if (options?.onDone) {
        options?.onDone();
      }
      process.exit(1);
    });
}

/**
 * Handle errors of writing the output of a query.
 * EPIPE means that the reader of the output is gone, such as with `| head`,
 * after which the query is stopped instead of crashing on an unhandled error.
 * @param output The output stream.
 * @param result The stream of the query result that is written to the output.
 * @param onError Called for other errors.
 * @param onClosed Called once the reader is gone.
 */
function onOutputError(
  output: NodeJS.WritableStream,
  result: Readable,
  onError: (error: Error) => void,
  onClosed: () => void,
): void {
  output.on('error', (error: NodeJS.ErrnoException) => {
    // Piping already stopped, but the query would otherwise keep running
    result.destroy();
    if (error.code === 'EPIPE') {
      onClosed();
    } else {
      onError(error);
    }
  });
}

function errorToString(error: Error, argv: string[]): string {
  return argv.includes('--showStackTrace') ? `${error.stack}\n` : `${error.message}\n`;
}

/* eslint-enable unicorn/no-process-exit */
