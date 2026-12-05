import type { ICliArgsHandler } from '@comunica/types';
import type { Argv } from 'yargs';

/**
 * CLI arguments handler that handles options for HTTP servers.
 */
export class CliArgsHandlerHttp implements ICliArgsHandler {
  public populateYargs(argumentsBuilder: Argv<any>): Argv<any> {
    return argumentsBuilder
      .usage('$0 exposes a SPARQL endpoint')
      .example([
        [ `$0 https://fragments.dbpedia.org/2016-04/en`, '' ],
        [ `$0 https://fragments.dbpedia.org/2016-04/en https://query.wikidata.org/sparql`, '' ],
        [ `$0 qpf@https://fragments.dbpedia.org/2016-04/en sparql@https://query.wikidata.org/sparql`, '' ],
      ])
      .options({
        port: {
          alias: 'p',
          type: 'number',
          describe: 'HTTP port to run on',
          default: 3_000,
          group: 'Recommended options:',
        },
        workers: {
          alias: 'w',
          type: 'number',
          describe: 'Number of worker threads',
          default: 1,
          group: 'Recommended options:',
        },
        timeout: {
          alias: 't',
          type: 'number',
          describe: 'Query execution timeout in seconds',
          default: 60,
          group: 'Recommended options:',
        },
        stoppedQueryTimeout: {
          type: 'number',
          describe: 'Restart a worker that stays busy without requests for this many seconds after stopping a query ' +
            '(0 to never restart)',
          default: 30,
        },
        update: {
          alias: 'u',
          type: 'boolean',
          describe: 'Enable update queries (otherwise, only read queries are enabled)',
          group: 'Recommended options:',
        },
        invalidateCache: {
          alias: 'i',
          type: 'boolean',
          describe: 'Enable cache invalidation before each query execution',
        },
        freshWorker: {
          type: 'boolean',
          describe: 'Kills the worker after each query execution',
        },
        contextOverride: {
          type: 'boolean',
          describe: 'If the query context can be overridden through POST requests',
        },
        emitVoid: {
          type: 'boolean',
          describe: 'Generate VoID descriptions and include them in the service description',
        },
        warmup: {
          type: 'number',
          describe: 'Number of warmup queries a worker warms up with before it accepts requests',
          default: 0,
        },
        graphStore: {
          type: 'boolean',
          describe: 'Expose the SPARQL Graph Store HTTP Protocol, which reads and writes whole RDF graphs',
        },
      })
      .check((args) => {
        if (args.version) {
          return true;
        }
        if (args.context && args.sources.length > 0) {
          throw new Error('When a context is provided, the sources should be contained within said context');
        }
        if (!args.context && args.sources.length === 0) {
          throw new Error('At least one source must be provided');
        }
        return true;
      });
  }

  public async handleArgs(_args: Record<string, any>, _context: Record<string, any>): Promise<void> {
    // Do nothing
  }
}
