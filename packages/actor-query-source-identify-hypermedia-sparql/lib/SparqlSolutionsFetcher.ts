import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { wrap } from 'asynciterator';
import type { ISparqlEndpointFetcherRequestOptions } from 'fetch-sparql-endpoint';
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint';
import { SparqlJsonBindingsIterator } from './SparqlJsonBindingsIterator';

/**
 * A SPARQL endpoint fetcher that can directly convert solutions, without creating intermediary bindings objects.
 */
export class SparqlSolutionsFetcher extends SparqlEndpointFetcher {
  /**
   * Send a SELECT query to an endpoint, and convert each solution in the response.
   * @param endpoint A SPARQL endpoint URL.
   * @param query A SPARQL query string.
   * @param options The request options.
   * @param map A function that converts a solution, given a function to obtain the term that is bound to a variable.
   * @param onAbort Called when the returned iterator ends before the whole response was received.
   * @return The converted solutions.
   */
  public async fetchSolutions<T>(
    endpoint: string,
    query: string,
    options: ISparqlEndpointFetcherRequestOptions,
    map: (getTerm: (variableName: string) => RDF.Term | undefined) => T,
    onAbort: () => void,
  ): Promise<AsyncIterator<T>> {
    const [ contentType, version, response ] = await this
      .fetchRawStream(endpoint, query, SparqlEndpointFetcher.CONTENTTYPE_SPARQL, options);

    if (contentType === SparqlEndpointFetcher.CONTENTTYPE_SPARQL_JSON) {
      if (version && !this.sparqlJsonParser.isValidVersion(version)) {
        SparqlEndpointFetcher.closeResponseStream(response);
        throw new Error(`Detected unsupported version as media type parameter: ${version}`);
      }
      return new SparqlJsonBindingsIterator<T>(response, {
        map: solution => map(variableName => solution[variableName] ?
          this.sparqlJsonParser.parseJsonValue(solution[variableName]) :
          undefined),
        isValidVersion: value => this.sparqlJsonParser.isValidVersion(value),
        onAbort,
      });
    }

    const parser = this.sparqlParsers[contentType];
    if (!parser) {
      SparqlEndpointFetcher.closeResponseStream(response);
      throw new Error(`Unknown SPARQL results content type: ${contentType}`);
    }
    const stream = parser.parseResultsStream(response, version);
    let ended = false;
    stream.on('end', () => {
      ended = true;
    });
    stream.on('close', () => {
      if (!ended) {
        stream.on('error', () => {
          // Do nothing
        });
        onAbort();
      }
    });
    return wrap<Record<string, RDF.Term>>(<any> stream, { autoStart: false, maxBufferSize: Number.POSITIVE_INFINITY })
      .map(solution => map(variableName => solution[`?${variableName}`]));
  }
}
