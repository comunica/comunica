import type { MediatorHttp } from '@comunica/bus-http';
import type { MediatorQuerySerialize } from '@comunica/bus-query-serialize';
import { KeysHttp, KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { Actor } from '@comunica/core';
import type {
  Bindings,
  BindingsStream,
  ComunicaDataFactory,
  FragmentSelectorShape,
  IActionContext,
  IAskBatchQuery,
  IDataset,
  IPhysicalQueryPlanNode,
  IQueryBindingsOptions,
  IQuerySource,
  MetadataBindings,
  MetadataVariable,
  QueryResultCardinality,
} from '@comunica/types';
import type { AlgebraFactory } from '@comunica/utils-algebra';
import { Algebra, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';
import type { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState, onFirstMetadataRequest } from '@comunica/utils-metadata';
import {
  canExpressionBeUndef,
  estimateCardinality,
  getOperationEquivalentQueryString,
  getOriginalSparqlQueryString,
} from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { Parser as SparqlParser } from '@traqula/parser-sparql-1-2';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, TransformIterator, wrap } from 'asynciterator';
import type { ISparqlEndpointFetcherRequestOptions } from 'fetch-sparql-endpoint';
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint';
import { LRUCache } from 'lru-cache';
import { uniqTerms } from 'rdf-terms';
import type { BindMethod } from './ActorQuerySourceIdentifyHypermediaSparql';

export class QuerySourceSparql implements IQuerySource {
  /**
   * The query format that endpoints advertise via the `Accept-Query` header when they support HTTP QUERY (RFC 10008).
   */
  public static readonly MEDIATYPE_SPARQL_QUERY = 'application/sparql-query';
  private static sparqlQueryParser: SparqlParser | undefined;
  /**
   * Placeholder IRI prefix for the VALUES rows of bound query templates.
   */
  public static readonly TEMPLATE_PLACEHOLDER = 'urn:comunica:sparql-template:';

  public readonly referenceValue: string;
  private url: string;
  private readonly urlBackup: string;
  private readonly urlInitial: string;
  private readonly context: IActionContext;
  private readonly mediatorHttp: MediatorHttp;
  private readonly mediatorQuerySerialize: MediatorQuerySerialize;
  private readonly bindMethod: BindMethod;
  private readonly countTimeout: number;
  private readonly cardinalityCountQueries: boolean;
  private readonly cardinalityEstimateConstruction: boolean;
  private readonly defaultGraph?: string;
  private readonly unionDefaultGraph: boolean;
  private readonly propertyFeatures?: Set<string>;
  private readonly datasets?: IDataset[];
  public readonly extensionFunctions?: string[];
  private readonly dataFactory: ComunicaDataFactory;
  private readonly algebraFactory: AlgebraFactory;
  private readonly bindingsFactory: BindingsFactory;

  private readonly endpointFetcher: SparqlEndpointFetcher;
  private readonly cache: LRUCache<string, QueryResultCardinality> | undefined;

  /**
   * The number of HTTP requests made for each physical query plan node.
   */
  private readonly httpRequestsByPlanNode = new WeakMap<IPhysicalQueryPlanNode, number>();
  private httpQueryMethodRejected = false;
  private readonly countAvoidance?: ICountAvoidance;
  /**
   * Query templates for operations with join bindings, per operation and joined variable names.
   */
  private readonly boundQueryTemplates =
    new WeakMap<Algebra.Operation, Map<string, Promise<IBoundQueryTemplate | undefined>>>();

  public constructor(
    url: string,
    urlBackup: string,
    context: IActionContext,
    mediatorHttp: MediatorHttp,
    mediatorQuerySerialize: MediatorQuerySerialize,
    bindMethod: BindMethod,
    dataFactory: ComunicaDataFactory,
    algebraFactory: AlgebraFactory,
    bindingsFactory: BindingsFactory,
    forceHttpGet: boolean,
    cacheSize: number,
    countTimeout: number,
    cardinalityCountQueries: boolean,
    cardinalityEstimateConstruction: boolean,
    forceGetIfUrlLengthBelow: number,
    parseUnsupportedVersions: boolean,
    metadata: Record<string, any>,
    countAvoidance?: ICountAvoidance,
  ) {
    this.referenceValue = urlBackup;
    this.url = url;
    this.urlInitial = url;
    this.urlBackup = urlBackup;
    this.context = context;
    this.mediatorHttp = mediatorHttp;
    this.mediatorQuerySerialize = mediatorQuerySerialize;
    this.bindMethod = bindMethod;
    this.dataFactory = dataFactory;
    this.algebraFactory = algebraFactory;
    this.bindingsFactory = bindingsFactory;

    // Endpoints advertise support for the HTTP QUERY method (RFC 10008) via the Accept-Query header,
    // which lets us send the query in the request body without the side effects of a POST.
    let method: 'GET' | 'POST' | 'QUERY' = 'POST';
    if (forceHttpGet) {
      method = 'GET';
    } else if (metadata.queryAccepted?.includes(QuerySourceSparql.MEDIATYPE_SPARQL_QUERY)) {
      method = 'QUERY';
    }

    this.endpointFetcher = new SparqlEndpointFetcher({
      method,
      prefixVariableQuestionMark: true,
      dataFactory,
      forceGetIfUrlLengthBelow,
      directPost: metadata.postAccepted && !metadata.postAccepted.includes('application/x-www-form-urlencoded'),
      parseUnsupportedVersions,
      sparqlQueryParser: QuerySourceSparql.getSparqlQueryParser(),
    });
    this.cache = cacheSize > 0 ?
      new LRUCache<string, QueryResultCardinality>({ max: cacheSize }) :
      undefined;
    this.countTimeout = countTimeout;
    this.cardinalityCountQueries = cardinalityCountQueries;
    this.cardinalityEstimateConstruction = cardinalityEstimateConstruction;
    this.defaultGraph = metadata.defaultGraph;
    this.unionDefaultGraph = metadata.unionDefaultGraph ?? false;
    this.datasets = metadata.datasets;
    this.extensionFunctions = metadata.extensionFunctions;
    this.propertyFeatures = metadata.propertyFeatures ? new Set(metadata.propertyFeatures) : undefined;
    this.countAvoidance = countAvoidance;
  }

  /**
   * Create the options for requests to the endpoint on behalf of the given context,
   * so that each request is sent with the context of the query that issued it.
   * @param context The context of the query operation for which requests are sent.
   */
  protected getRequestOptions(context: IActionContext): ISparqlEndpointFetcherRequestOptions {
    return { fetch: (input: Request | string, init?: RequestInit) => this.fetch(input, init, context) };
  }

  /**
   * Send an HTTP request to the endpoint.
   * @param input The request input.
   * @param init The request options.
   * @param context The context of the query operation for which the request is sent.
   */
  protected async fetch(input: Request | string, init: RequestInit | undefined, context: IActionContext):
  Promise<Response> {
    // The advertisement may be stale, or an intermediary may not know the method,
    // in which case we permanently fall back to a direct POST, which carries an identical body.
    if (this.httpQueryMethodRejected && init?.method === 'QUERY') {
      init = { ...init, method: 'POST' };
    }

    this.countHttpRequest(context);
    let response = await this.mediatorHttp.mediate({ input, init, context });
    // If we encounter a 404, try our backup URL.
    // After retrying the request with the new URL, we replace the URL for future requests.
    if (response.status === 404 && this.urlInitial !== this.urlBackup &&
      typeof input === 'string' && input.startsWith(this.urlInitial)) {
      Actor.getContextLogger(this.context)?.warn(`Encountered a 404 when requesting ${this.urlInitial} according to the service description of ${this.urlBackup}. This is a server configuration issue. Retrying the current and modifying future requests to ${this.urlBackup} instead.`);
      input = `${this.urlBackup}${input.slice(this.urlInitial.length)}`;
      this.url = this.urlBackup;
      this.countHttpRequest(context);
      response = await this.mediatorHttp.mediate({ input, init, context });
    }

    if (init?.method === 'QUERY' && (response.status === 405 || response.status === 501)) {
      Actor.getContextLogger(this.context)?.warn(`Encountered a ${response.status} for an HTTP QUERY request to ${this.url}, even though it advertises support for it via the Accept-Query header. Retrying the current and modifying future requests to use POST instead.`);
      this.httpQueryMethodRejected = true;
      this.countHttpRequest(context);
      response = await this.mediatorHttp.mediate({ input, init: { ...init, method: 'POST' }, context });
    }

    return response;
  }

  public async getFilterFactor(): Promise<number> {
    return 1;
  }

  /**
   * Get the SPARQL query parser that is shared by all endpoint fetchers.
   */
  public static getSparqlQueryParser(): SparqlParser {
    QuerySourceSparql.sparqlQueryParser ??= new SparqlParser({ lexerConfig: { positionTracking: 'onlyOffset' }});
    return QuerySourceSparql.sparqlQueryParser;
  }

  public async getSelectorShape(): Promise<FragmentSelectorShape> {
    const innerDisjunction: FragmentSelectorShape = {
      type: 'disjunction',
      children: [
        {
          type: 'operation',
          operation: { operationType: 'wildcard' },
          joinBindings: true,
        },
      ],
    };
    if (this.extensionFunctions) {
      innerDisjunction.children.push({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.EXPRESSION,
          extensionFunctions: this.extensionFunctions,
        },
        joinBindings: true,
      });
    }
    return {
      type: 'conjunction',
      children: [
        innerDisjunction,
        {
          // DISTINCT CONSTRUCT is not allowed in SPARQL 1.1, so we explicitly disallowed it.
          type: 'negation',
          child: {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.DISTINCT },
            children: [
              {
                type: 'operation',
                operation: { operationType: 'type', type: Algebra.Types.CONSTRUCT },
                children: [
                  {
                    type: 'operation',
                    operation: { operationType: 'wildcard' },
                    joinBindings: true,
                  },
                ],
              },
            ],
          },
        },
      ],
    };
  }

  /**
   * Report the query that is sent to the endpoint to the physical query plan, if one is being logged.
   * @param context The context of the current operation.
   * @param query The query that is sent to the endpoint.
   */
  protected reportSourceQuery(context: IActionContext, query: string): void {
    context.get(KeysInitQuery.physicalQueryPlanNode)?.appendMetadata({ sourceQuery: query });
  }

  /**
   * Count an HTTP request against the physical query plan node of the operation it is made on behalf of.
   * @param context The context of the operation for which the request is sent.
   */
  protected countHttpRequest(context: IActionContext): void {
    const planNode = context.get(KeysInitQuery.physicalQueryPlanNode);
    if (planNode) {
      const httpRequests = (this.httpRequestsByPlanNode.get(planNode) ?? 0) + 1;
      this.httpRequestsByPlanNode.set(planNode, httpRequests);
      planNode.appendMetadata({ httpRequests });
    }
  }

  public queryBindings(
    operationIn: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): BindingsStream {
    // A blank node in a SPARQL query is a variable, so a bound blank node from an earlier result can not match
    if (QuerySourceSparql.hasBlankNodeTerms(operationIn)) {
      const empty = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      empty.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality: { type: 'exact', value: 0, dataset: this.url },
        variables: algebraUtils.inScopeVariables(operationIn).map(variable => ({ variable, canBeUndef: false })),
      });
      return empty;
    }

    // If bindings are passed, modify the operations
    let operationPromise: Promise<Algebra.Operation>;
    let valuesPromise: Promise<Algebra.Values> | undefined;
    if (options?.joinBindings && this.bindMethod === 'values') {
      valuesPromise = QuerySourceSparql.bindingsToValues(this.algebraFactory, options.joinBindings);
      operationPromise = valuesPromise
        .then(values => QuerySourceSparql.joinValues(this.algebraFactory, values, operationIn));
    } else if (options?.joinBindings) {
      operationPromise = QuerySourceSparql.addBindingsToOperation(
        this.algebraFactory,
        this.bindMethod,
        operationIn,
        options.joinBindings,
      );
    } else {
      operationPromise = Promise.resolve(operationIn);
    }

    const bindings: BindingsStream = new EndedErrorIgnoringIterator(async() => {
      const operation = await operationPromise;

      // Avoid serializing the whole query for each block of join bindings
      if (valuesPromise) {
        const values = await valuesPromise;
        const template = await this.getBoundQueryTemplate(operationIn, values.variables);
        const rows = template && QuerySourceSparql.valuesRowsToString(values, template.multiple);
        if (rows !== undefined) {
          const selectQuery = `${template!.prefix} ${rows} ${template!.suffix}`;
          const undefVariables = uniqTerms([
            ...template!.undefVariables,
            ...values.variables.filter(variable => values.bindings.some(row => !(variable.value in row))),
          ]);
          this.reportSourceQuery(context, selectQuery);
          return this.queryBindingsRemote(this.url, selectQuery, template!.variables, context, undefVariables);
        }
      }

      // Prepare queries
      const variables: RDF.Variable[] = algebraUtils.inScopeVariables(operation);
      // Join bindings modify the operation, so it is no longer equivalent to the original query string.
      const queryString = options?.joinBindings ?
        undefined :
        QuerySourceSparql.getQueryStringAsIs(operation, context);
      const selectQuery: string = queryString ??
        await this.operationToSelectQuery(this.algebraFactory, operation, variables);
      const undefVariables = QuerySourceSparql.getOperationUndefs(operation);

      this.reportSourceQuery(context, selectQuery);
      return this.queryBindingsRemote(this.url, selectQuery, variables, context, undefVariables);
    }, { autoStart: false });
    this.attachMetadata(bindings, context, operationPromise);

    return bindings;
  }

  public queryQuads(operation: Algebra.Operation, context: IActionContext): AsyncIterator<RDF.Quad> {
    const request = (async() => {
      const query: string = QuerySourceSparql.getQueryStringAsIs(operation, context) ??
        await this.operationToQuery(operation);
      this.reportSourceQuery(context, query);
      return wrap<RDF.Quad>(await this.endpointFetcher.fetchTriples(this.url, query, this.getRequestOptions(context)));
    })();
    request.catch(() => {
      // Errors are emitted by the stream
    });
    const quads: AsyncIterator<RDF.Quad> = new EndedErrorIgnoringIterator<RDF.Quad>(() => request, {
      autoStart: false,
      maxBufferSize: Number.POSITIVE_INFINITY,
    });
    this.attachMetadata(quads, context, Promise.resolve((<Algebra.Operation & { input: any }>operation).input));
    return quads;
  }

  public async queryBoolean(operation: Algebra.Ask, context: IActionContext): Promise<boolean> {
    // Shortcut the ASK query to return true when supported propertyFeature predicates are used in it.
    if (this.operationUsesPropertyFeatures(operation)) {
      return true;
    }
    if (QuerySourceSparql.hasBlankNodeTerms(operation)) {
      return false;
    }
    // Without propertyFeature overlap, perform the actual ASK query.
    const queryAsIs = QuerySourceSparql.getQueryStringAsIs(operation, context);
    const batchEntry = context.get(KeysQueryOperation.askBatchEntry);
    if (batchEntry && !queryAsIs) {
      return batchEntry.fill({ operation, context }, queries => this.sendAskQueries(queries));
    }
    return this.sendAsk(operation, context, queryAsIs);
  }

  protected async sendAsk(operation: Algebra.Ask, context: IActionContext, queryAsIs?: string): Promise<boolean> {
    const triples = queryAsIs ? undefined : QuerySourceSparql.triplesToString(operation.input);
    const query = queryAsIs ?? (triples ? `ASK WHERE { ${triples} }` : await this.operationToQuery(operation));
    this.reportSourceQuery(context, query);
    return this.endpointFetcher.fetchAsk(this.url, query, this.getRequestOptions(context));
  }

  /**
   * Send the given ASK queries of a batch, in a single SELECT query if there are multiple.
   * @param queries The ASK queries.
   * @return The answer to each ASK query.
   */
  protected async sendAskQueries(queries: IAskBatchQuery[]): Promise<boolean[]> {
    if (queries.length === 1) {
      return [ await this.sendAsk(queries[0].operation, queries[0].context) ];
    }
    return this.sendAskQueriesAsSelect(queries);
  }

  /**
   * Send the given ASK queries in a single SELECT query,
   * which binds one variable per ASK query to whether its operation has results.
   * @param batch The ASK queries.
   * @return The answer to each ASK query.
   */
  protected async sendAskQueriesAsSelect(batch: IAskBatchQuery[]): Promise<boolean[]> {
    const variables = batch.map((_, index) => this.dataFactory.variable(`ask${index}`));
    let query = QuerySourceSparql.askQueriesToSelectQuery(batch);
    if (!query) {
      let operation: Algebra.Operation = this.algebraFactory.createBgp([]);
      for (const [ index, entry ] of batch.entries()) {
        // Some endpoints correlate equally named variables of different EXISTS expressions,
        // so we make the variables of each ASK query unique.
        const input = algebraUtils.renameVariables(
          entry.operation.input,
          variable => this.dataFactory.variable(`${variable.value}_b${index}`),
        );
        operation = this.algebraFactory.createExtend(
          operation,
          variables[index],
          this.algebraFactory.createExistenceExpression(false, input),
        );
      }
      query = await this.operationToQuery(this.algebraFactory.createProject(operation, variables));
    }
    for (const entry of batch) {
      this.reportSourceQuery(entry.context, query);
    }

    // Each ASK query may be aborted, e.g., on a timeout, so only abort the request once all of them are aborted.
    const abortSignal = QuerySourceSparql
      .abortSignalOfAll(batch.map(entry => entry.context.get(KeysHttp.httpAbortSignal)));
    const context = abortSignal ?
      batch[0].context.set(KeysHttp.httpAbortSignal, abortSignal) :
      batch[0].context.delete(KeysHttp.httpAbortSignal);
    const bindings = await (await this.queryBindingsRemote(this.url, query, variables, context, [])).toArray();
    return variables.map((variable) => {
      // Without a valid answer, assume that the operation has results, so that it is not pruned.
      const value = bindings[0]?.get(variable)?.value;
      return value !== 'false' && value !== '0';
    });
  }

  /**
   * Serialize ASK queries over patterns or BGPs in the default graph directly as the SELECT query of
   * sendAskQueriesAsSelect, as the query serializer is slow for the many ASK queries of a federated query.
   * @param batch The ASK queries.
   * @return The query, or undefined if an ASK query cannot be serialized directly.
   */
  public static askQueriesToSelectQuery(batch: IAskBatchQuery[]): string | undefined {
    const projections: string[] = [];
    for (const [ index, entry ] of batch.entries()) {
      const triples = QuerySourceSparql.triplesToString(entry.operation.input, `_b${index}`);
      if (!triples) {
        return undefined;
      }
      projections.push(`( EXISTS { ${triples} } AS ?ask${index} )`);
    }
    return `SELECT ${projections.join(' ')} WHERE { }`;
  }

  /**
   * Create an abort signal that aborts once all given signals have aborted.
   * @param signals Abort signals, of which some may be undefined.
   * @return An abort signal, or undefined if a signal is undefined, as that one is never aborted.
   */
  public static abortSignalOfAll(signals: (AbortSignal | undefined)[]): AbortSignal | undefined {
    if (signals.some(signal => !signal)) {
      return undefined;
    }
    const abortController = new AbortController();
    let pending = signals.length;
    const onAbort = (): void => {
      if (--pending === 0) {
        abortController.abort();
      }
    };
    for (const signal of <AbortSignal[]> signals) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }
    return abortController.signal;
  }

  public async queryVoid(operation: Algebra.Operation, context: IActionContext): Promise<void> {
    const query: string = QuerySourceSparql.getQueryStringAsIs(operation, context) ??
      await this.operationToQuery(operation);
    this.reportSourceQuery(context, query);
    const promise = this.endpointFetcher.fetchUpdate(this.url, query, this.getRequestOptions(context));
    return promise;
  }

  protected attachMetadata(
    target: AsyncIterator<any>,
    context: IActionContext,
    operationPromise: Promise<Algebra.Operation>,
  ): void {
    // This may require an expensive COUNT, so it is determined lazily once metadata is requested.
    onFirstMetadataRequest(target, () => this.determineMetadata(target, context, operationPromise));
  }

  protected determineMetadata(
    target: AsyncIterator<any>,
    context: IActionContext,
    operationPromise: Promise<Algebra.Operation>,
  ): void {
    // Emit metadata containing the estimated count
    let variablesCount: MetadataVariable[] = [];
    // eslint-disable-next-line no-async-promise-executor,ts/no-misused-promises
    new Promise<QueryResultCardinality>(async(resolve, reject) => {
      try {
        const operation = await operationPromise;
        const countQuery = await this.operationToNormalizedCountQuery(operation);

        variablesCount = QuerySourceSparql.getOperationMetadataVariables(operation);

        const cachedCardinality = this.cache?.get(countQuery);
        if (cachedCardinality) {
          return resolve(cachedCardinality);
        }

        // Attempt to estimate locally prior to sending a COUNT request, as this should be much faster.
        // The estimates may be off by varying amounts, so this is set behind a configuration flag.
        if (this.cardinalityEstimateConstruction) {
          const localEstimate = await this.estimateOperationCardinality(operation);
          if (Number.isFinite(localEstimate.value)) {
            this.cache?.set(countQuery, localEstimate);
            return resolve(localEstimate);
          }
        }

        // Don't send count queries if disabled, if this is the only source of the query,
        // for patterns that match all triples (unless an exact count is needed),
        // or if the endpoint did not answer one in time recently.
        if (!this.cardinalityCountQueries || context.get(KeysQueryOperation.querySources)?.length === 1 ||
          (QuerySourceSparql.isUnboundPattern(operation) &&
            !context.get(KeysQueryOperation.exactCardinalityIndicator)) ||
          this.countAvoidance?.isActive(isKnownOperation(operation, Algebra.Types.PATTERN))) {
          return resolve({ type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url });
        }

        // On timeout, the request is aborted, so that it does not keep occupying the endpoint.
        const httpTimeout = context.get(KeysHttp.httpTimeout);
        const countContext = context
          .set(KeysHttp.httpTimeout, httpTimeout ? Math.min(httpTimeout, this.countTimeout) : this.countTimeout)
          .set(KeysHttp.httpBodyTimeout, true);
        const varCount = this.dataFactory.variable('count');
        let bindingsStream: BindingsStream;
        try {
          bindingsStream = await this.queryBindingsRemote(this.url, countQuery, [ varCount ], countContext, []);
        } catch {
          this.activateCountAvoidance(context, operation);
          return resolve({ type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url });
        }
        bindingsStream
          .on('data', (bindings: Bindings) => {
            const count = bindings.get(varCount);
            const cardinality: QueryResultCardinality = {
              type: 'estimate',
              value: Number.POSITIVE_INFINITY,
              dataset: this.url,
            };
            if (count) {
              const cardinalityValue: number = Number.parseInt(count.value, 10);
              if (!Number.isNaN(cardinalityValue)) {
                cardinality.type = 'exact';
                cardinality.value = cardinalityValue;
                this.cache?.set(countQuery, cardinality);
              }
            }
            return resolve(cardinality);
          })
          .on('error', () => {
            resolve({ type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url });
            this.activateCountAvoidance(context, operation);
          })
          .on('end', () => {
            resolve({ type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url });
          });
      } catch (error: unknown) {
        reject(error);
      }
    })
      .then(cardinality => target.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality,
        variables: variablesCount,
      }))
      .catch(() => target.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url },
        variables: variablesCount,
      }));
  }

  /**
   * Stop sending COUNT queries to the endpoint for a while, after one failed or took too long,
   * unless the query that sent it was aborted.
   * @param context The context of the query that sent the COUNT query.
   * @param operation The operation of the COUNT query.
   */
  protected activateCountAvoidance(context: IActionContext, operation: Algebra.Operation): void {
    if (!context.get(KeysHttp.httpAbortSignal)?.aborted) {
      this.countAvoidance?.activate(isKnownOperation(operation, Algebra.Types.PATTERN));
    }
  }

  /**
   * Convert an algebra operation into a query string, and if the operation is a simple triple pattern,
   * then also replace any variables with s, p, and o to increase the chance of cache hits.
   * @param {Algebra.Operation} operation The operation to convert into a query string.
   * @returns {string} Query string for a COUNT query over the operation.
   */
  public async operationToNormalizedCountQuery(operation: Algebra.Operation): Promise<string> {
    // Patterns are serialized directly, as the query serializer is slow for the many COUNT queries and
    // cache keys of a federated query.
    if (isKnownOperation(operation, Algebra.Types.PATTERN)) {
      const countQuery = QuerySourceSparql.patternToNormalizedCountQuery(operation);
      if (countQuery) {
        return countQuery;
      }
    }
    const normalizedOperation = isKnownOperation(operation, Algebra.Types.PATTERN) ?
      this.algebraFactory.createPattern(
        operation.subject.termType === 'Variable' ? this.dataFactory.variable('s') : operation.subject,
        operation.predicate.termType === 'Variable' ? this.dataFactory.variable('p') : operation.predicate,
        operation.object.termType === 'Variable' ? this.dataFactory.variable('o') : operation.object,
      ) :
      operation;
    return await this.operationToCountQuery(
      this.dataFactory,
      this.algebraFactory,
      normalizedOperation,
    );
  }

  /**
   * Serialize a COUNT query over a pattern in the default graph, with its variables named s, p and o,
   * as operationToNormalizedCountQuery does with the query serializer, except for xsd:string literals,
   * which are written without their datatype.
   * @param pattern A pattern.
   * @return The query, or undefined if the pattern is not in the default graph or has terms that cannot be
   *         serialized directly.
   */
  public static patternToNormalizedCountQuery(pattern: Algebra.Pattern): string | undefined {
    const triple = QuerySourceSparql.patternToString(pattern, (_, index) => NORMALIZED_VARIABLES[index]);
    return triple && `SELECT ( COUNT( * ) AS ?count ) WHERE { ${triple} }`;
  }

  /**
   * Serialize the triples of a pattern or BGP in the default graph, as the query serializer does,
   * except for xsd:string literals, which are written without their datatype.
   * @param operation An operation.
   * @param variableSuffix A suffix for the name of each variable.
   * @return The triples, or undefined if the operation is not such a pattern or non-empty BGP,
   *         or has terms that cannot be serialized directly.
   */
  public static triplesToString(operation: Algebra.Operation, variableSuffix = ''): string | undefined {
    const patterns = isKnownOperation(operation, Algebra.Types.BGP) ? operation.patterns : [ operation ];
    const triples: string[] = [];
    for (const pattern of patterns) {
      const triple = isKnownOperation(pattern, Algebra.Types.PATTERN) && QuerySourceSparql.patternToString(
        pattern,
        variable => /^\w+$/u.test(variable.value) ? `?${variable.value}${variableSuffix}` : undefined,
      );
      if (!triple) {
        return undefined;
      }
      triples.push(triple);
    }
    return triples.length > 0 ? triples.join(' ') : undefined;
  }

  /**
   * Serialize a pattern in the default graph as a triple, as the query serializer does,
   * except for xsd:string literals, which are written without their datatype.
   * @param pattern A pattern.
   * @param variableToString Serializes the variable at the given index in the pattern.
   * @return The triple, or undefined if the pattern is not in the default graph, or has terms that cannot be
   *         serialized directly.
   */
  public static patternToString(
    pattern: Algebra.Pattern,
    variableToString: (variable: RDF.Variable, index: number) => string | undefined,
  ): string | undefined {
    if (pattern.graph.termType !== 'DefaultGraph') {
      return undefined;
    }
    const terms: string[] = [];
    for (const [ index, term ] of [ pattern.subject, pattern.predicate, pattern.object ].entries()) {
      const value = term.termType === 'Variable' ?
        variableToString(term, index) :
        QuerySourceSparql.termToString(term);
      if (!value) {
        return undefined;
      }
      terms.push(value);
    }
    return `${terms.join(' ')} .`;
  }

  /**
   * Performs local cardinality estimation for the specified SPARQL algebra operation, which should
   * result in better estimation performance at the expense of accuracy.
   * @param {Algebra.Operation} operation A query operation.
   */
  public async estimateOperationCardinality(operation: Algebra.Operation): Promise<QueryResultCardinality> {
    if (this.operationUsesPropertyFeatures(operation)) {
      return { type: 'estimate', value: 1, dataset: this.url };
    }

    const dataset: IDataset = {
      getCardinality: async(operation: Algebra.Operation): Promise<QueryResultCardinality | undefined> => {
        const queryString = await this.operationToNormalizedCountQuery(operation);

        const cachedCardinality = this.cache?.get(queryString);
        if (cachedCardinality) {
          return cachedCardinality;
        }

        if (this.datasets) {
          const cardinalities = await Promise.all(this.datasets
            .filter(ds => this.unionDefaultGraph || (this.defaultGraph && ds.uri.endsWith(this.defaultGraph)))
            .map(ds => estimateCardinality(operation, ds)));

          const cardinality: QueryResultCardinality = {
            type: cardinalities.some(card => card.type === 'estimate') ? 'estimate' : 'exact',
            value: cardinalities.length > 0 ? cardinalities.reduce((acc, card) => acc + card.value, 0) : 0,
            dataset: this.url,
          };

          return cardinality;
        }
      },
      source: this.url,
      uri: this.url,
    };

    return estimateCardinality(operation, dataset);
  }

  /**
   * Checks whether the provided operation makes use of this endpoint's property features,
   * if the endpoint has property features detected.
   * @param {Algebra.Operation} operation The operation to check.
   * @returns {boolean} Whether the operation makes use of property features.
   */
  public operationUsesPropertyFeatures(operation: Algebra.Operation): boolean {
    let propertyFeaturesUsed = false;
    if (this.propertyFeatures) {
      algebraUtils.visitOperation(operation, {
        [Algebra.Types.PATTERN]: {
          visitor: (subOp) => {
            if (subOp.predicate.termType === 'NamedNode' && this.propertyFeatures!.has(subOp.predicate.value)) {
              propertyFeaturesUsed = true;
            }
            return false;
          },
        },
        [Algebra.Types.LINK]: {
          visitor: (subOp) => {
            if (this.propertyFeatures!.has(subOp.iri.value)) {
              propertyFeaturesUsed = true;
            }
            return false;
          },
        },
        [Algebra.Types.NPS]: {
          visitor: (subOp) => {
            if (subOp.iris.some(iri => this.propertyFeatures!.has(iri.value))) {
              propertyFeaturesUsed = true;
            }
            return false;
          },
        },
      });
    }
    return propertyFeaturesUsed;
  }

  /**
   * Create an operation that includes the bindings from the given bindings stream.
   * @param algebraFactory The algebra factory.
   * @param bindMethod A method for adding bindings to an operation.
   * @param operation The operation to bind to.
   * @param addBindings The bindings to add.
   * @param addBindings.bindings The bindings stream.
   * @param addBindings.metadata The bindings metadata.
   */
  public static async addBindingsToOperation(
    algebraFactory: AlgebraFactory,
    bindMethod: BindMethod,
    operation: Algebra.Operation,
    addBindings: { bindings: BindingsStream; metadata: MetadataBindings },
  ): Promise<Algebra.Operation> {
    switch (bindMethod) {
      case 'values':
        return QuerySourceSparql.joinValues(
          algebraFactory,
          await QuerySourceSparql.bindingsToValues(algebraFactory, addBindings),
          operation,
        );
      case 'union': { throw new Error('Not implemented yet: "union" case'); }
      case 'filter': { throw new Error('Not implemented yet: "filter" case'); }
    }
  }

  /**
   * Create a VALUES operation from the given bindings stream.
   * @param algebraFactory The algebra factory.
   * @param addBindings The bindings to add.
   * @param addBindings.bindings The bindings stream.
   * @param addBindings.metadata The bindings metadata.
   */
  public static async bindingsToValues(
    algebraFactory: AlgebraFactory,
    addBindings: { bindings: BindingsStream; metadata: MetadataBindings },
  ): Promise<Algebra.Values> {
    // A blank node from an earlier result can not match, and can not be passed in VALUES
    const bindings = (await addBindings.bindings.toArray())
      .filter(binding => ![ ...binding ].some(([ , value ]) => value.termType === 'BlankNode'));
    return algebraFactory.createValues(
      addBindings.metadata.variables.map(v => v.variable),
      bindings.map(binding => Object.fromEntries([ ...binding ]
        .map(([ key, value ]) => [ key.value, <RDF.Literal | RDF.NamedNode> value ]))),
    );
  }

  /**
   * Obtain the query template for the given operation joined with VALUES over the given variables.
   * @param operation The operation that is joined with VALUES.
   * @param variables The variables of the VALUES.
   * @return The template, or undefined if the query can not be split around its VALUES rows.
   */
  public getBoundQueryTemplate(
    operation: Algebra.Operation,
    variables: RDF.Variable[],
  ): Promise<IBoundQueryTemplate | undefined> {
    let templates = this.boundQueryTemplates.get(operation);
    if (!templates) {
      templates = new Map();
      this.boundQueryTemplates.set(operation, templates);
    }
    const key = variables.map(variable => variable.value).join(' ');
    let template = templates.get(key);
    if (!template) {
      template = this.createBoundQueryTemplate(operation, variables);
      templates.set(key, template);
    }
    return template;
  }

  /**
   * Create a query template by serializing the operation joined with one VALUES row of placeholders.
   * @param operation The operation that is joined with VALUES.
   * @param variables The variables of the VALUES.
   * @return The template, or undefined if the query can not be split around its VALUES rows.
   */
  public async createBoundQueryTemplate(
    operation: Algebra.Operation,
    variables: RDF.Variable[],
  ): Promise<IBoundQueryTemplate | undefined> {
    if (variables.length === 0) {
      return undefined;
    }
    const placeholders = variables.map((_, index) => `<${QuerySourceSparql.TEMPLATE_PLACEHOLDER}${index}>`);
    const joined = QuerySourceSparql.joinValues(this.algebraFactory, this.algebraFactory.createValues(
      variables,
      [ Object.fromEntries(variables.map((variable, index) => [
        variable.value,
        this.dataFactory.namedNode(`${QuerySourceSparql.TEMPLATE_PLACEHOLDER}${index}`),
      ])) ],
    ), operation);
    const joinedVariables = algebraUtils.inScopeVariables(joined);
    let query: string;
    try {
      query = await this.operationToSelectQuery(this.algebraFactory, joined, joinedVariables);
    } catch {
      return undefined;
    }

    // Split the query around the single VALUES row
    if (placeholders.some(placeholder => query.indexOf(placeholder) !== query.lastIndexOf(placeholder))) {
      return undefined;
    }
    const start = query.lastIndexOf('{', query.indexOf(placeholders[0]));
    const end = query.indexOf('}', query.indexOf(placeholders.at(-1)!));
    if (start < 0 || end < 0) {
      return undefined;
    }
    const tokens = query.slice(start + 1, end).replaceAll(/([()])/gu, ' $1 ').trim().split(/\s+/u);
    const multiple = tokens[0] === '(';
    const expected = multiple ? [ '(', ...placeholders, ')' ] : placeholders;
    if (tokens.length !== expected.length || tokens.some((token, index) => token !== expected[index])) {
      return undefined;
    }

    return {
      prefix: query.slice(0, start + 1),
      suffix: query.slice(end),
      multiple,
      variables: joinedVariables,
      undefVariables: QuerySourceSparql.getOperationUndefs(joined),
    };
  }

  /**
   * Serialize the rows of the given VALUES operation.
   * @param values A VALUES operation.
   * @param multiple If rows must be wrapped in parentheses.
   * @return The serialized rows, or undefined if a term can not be serialized.
   */
  public static valuesRowsToString(values: Algebra.Values, multiple: boolean): string | undefined {
    const rows: string[] = [];
    for (const row of values.bindings) {
      const terms: string[] = [];
      for (const variable of values.variables) {
        const term = QuerySourceSparql.termToString(row[variable.value]);
        if (term === undefined) {
          return undefined;
        }
        terms.push(term);
      }
      rows.push(multiple ? `(${terms.join(' ')})` : terms[0]);
    }
    return rows.join(' ');
  }

  /**
   * Serialize a term in a VALUES row.
   * @param term An IRI, a literal, or undefined.
   * @return The serialized term, or undefined if the term can not be serialized.
   */
  public static termToString(term: RDF.Term | undefined): string | undefined {
    if (!term) {
      return 'UNDEF';
    }
    if (term.termType === 'NamedNode') {
      return QuerySourceSparql.iriToString(term.value);
    }
    if (term.termType !== 'Literal' || term.direction) {
      return undefined;
    }
    const value = `"${term.value.replaceAll(/["\\\n\r]/gu, char => LITERAL_ESCAPES[char])}"`;
    if (term.language) {
      return /^[a-z]+(?:-[\da-z]+)*$/iu.test(term.language) ? `${value}@${term.language}` : undefined;
    }
    if (term.datatype.value === XSD_STRING) {
      return value;
    }
    const datatype = QuerySourceSparql.iriToString(term.datatype.value);
    return datatype && `${value}^^${datatype}`;
  }

  /**
   * Serialize an IRI.
   * @param iri An IRI.
   * @return The serialized IRI, or undefined if it contains characters that are not allowed in an IRI reference.
   */
  public static iriToString(iri: string): string | undefined {
    // eslint-disable-next-line no-control-regex
    return /[\u0000-\u0020<>"{}|^`\\]/u.test(iri) ? undefined : `<${iri}>`;
  }

  /**
   * Join values with an operation.
   * @param algebraFactory The algebra factory.
   * @param values The values.
   * @param operation The operation to join with.
   */
  public static joinValues(
    algebraFactory: AlgebraFactory,
    values: Algebra.Values,
    operation: Algebra.Operation,
  ): Algebra.Operation {
    switch (operation.type) {
      case Algebra.Types.FILTER: {
        const filter = <Algebra.Filter> operation;
        if (!QuerySourceSparql.usesVariables(filter.expression, values.variables)) {
          return algebraFactory.createFilter(
            QuerySourceSparql.joinValues(algebraFactory, values, filter.input),
            filter.expression,
          );
        }
        break;
      }
      case Algebra.Types.EXTEND: {
        const extend = <Algebra.Extend> operation;
        if (!QuerySourceSparql.usesVariables([ extend.variable, extend.expression ], values.variables)) {
          return algebraFactory.createExtend(
            QuerySourceSparql.joinValues(algebraFactory, values, extend.input),
            extend.variable,
            extend.expression,
          );
        }
        break;
      }
      case Algebra.Types.JOIN: {
        const hoisted = QuerySourceSparql.hoistJoinFilters(algebraFactory, <Algebra.Join> operation, values.variables);
        if (hoisted) {
          return QuerySourceSparql.joinValues(algebraFactory, values, hoisted);
        }
        break;
      }
    }
    return algebraFactory.createJoin([ values, operation ], false);
  }

  /**
   * Check if any of the given variables occurs in the given value.
   * @param value A value, such as an operation, an expression, or an array of these.
   * @param variables The variables to look for.
   */
  public static usesVariables(value: object, variables: RDF.Variable[]): boolean {
    const names = algebraUtils.getVariableNames(value);
    return variables.some(variable => names.has(variable.value));
  }

  /**
   * Move filters out of the entries of a join, so that they apply to the whole join.
   * @param algebraFactory The algebra factory.
   * @param join The join.
   * @param variables Variables that the moved filters may not use.
   * @return The join wrapped in the moved filters, or undefined if no filters were moved.
   */
  public static hoistJoinFilters(
    algebraFactory: AlgebraFactory,
    join: Algebra.Join,
    variables: RDF.Variable[],
  ): Algebra.Operation | undefined {
    const expressions: Algebra.Expression[] = [];
    const inputs = join.input.map((entry, index) => {
      const otherVariables = new Set(join.input
        .filter((_, otherIndex) => otherIndex !== index)
        .flatMap(other => algebraUtils.inScopeVariables(other).map(variable => variable.value)));
      const boundVariables = algebraUtils.getBoundVariableNames(entry);
      let input = entry;
      while (input.type === Algebra.Types.FILTER) {
        const expression = (<Algebra.Filter> input).expression;
        if (QuerySourceSparql.usesVariables(expression, variables) || [ ...algebraUtils.getVariableNames(expression) ]
          .some(name => otherVariables.has(name) && !boundVariables.has(name))) {
          break;
        }
        expressions.push(expression);
        input = (<Algebra.Filter> input).input;
      }
      return input;
    });
    if (expressions.length === 0) {
      return undefined;
    }
    // Keep nested filters of an entry in their original order
    return expressions.reduceRight<Algebra.Operation>(
      (operation, expression) => algebraFactory.createFilter(operation, expression),
      algebraFactory.createJoin(inputs, false),
    );
  }

  /**
   * Convert an operation to a select query for this pattern.
   * @param algebraFactory The algebra factory.
   * @param {Algebra.Operation} operation A query operation.
   * @param {RDF.Variable[]} variables The variables in scope for the operation.
   * @return {string} A select query string.
   */
  public operationToSelectQuery(
    algebraFactory: AlgebraFactory,
    operation: Algebra.Operation,
    variables: RDF.Variable[],
  ): Promise<string> {
    return this.operationToQuery(algebraFactory.createProject(operation, variables));
  }

  /**
   * Convert an operation to a count query for the number of matching triples for this pattern.
   * @param dataFactory The data factory.
   * @param algebraFactory The algebra factory.
   * @param {Algebra.Operation} operation A query operation.
   * @return {string} A count query string.
   */
  public operationToCountQuery(
    dataFactory: ComunicaDataFactory,
    algebraFactory: AlgebraFactory,
    operation: Algebra.Operation,
  ): Promise<string> {
    return this.operationToQuery(algebraFactory.createProject(
      algebraFactory.createExtend(
        algebraFactory.createGroup(
          operation,
          [],
          [ algebraFactory.createBoundAggregate(
            dataFactory.variable('var0'),
            'count',
            algebraFactory.createWildcardExpression(),
            false,
          ) ],
        ),
        dataFactory.variable('count'),
        algebraFactory.createTermExpression(dataFactory.variable('var0')),
      ),
      [ dataFactory.variable('count') ],
    ));
  }

  /**
   * Convert an operation to a query for this pattern.
   * @param {Algebra.Operation} operation A query operation.
   * @return {string} A query string.
   */
  public async operationToQuery(operation: Algebra.Operation): Promise<string> {
    return (await this.mediatorQuerySerialize.mediate({
      queryFormat: { language: 'sparql', version: '1.2' },
      operation,
      newlines: false,
      indentWidth: 0,
      context: this.context,
    })).query;
  }

  /**
   * Obtain the SPARQL query string that may be sent as-is for the given operation.
   * @param operation A query operation.
   * @param context The action context.
   * @return The query string to send as-is, or undefined if the operation must be serialized.
   */
  public static getQueryStringAsIs(operation: Algebra.Operation, context: IActionContext): string | undefined {
    // TODO: next/major - remove the fallback to the original query string, see KeysInitQuery.queryString.
    return getOperationEquivalentQueryString(operation) ?? getOriginalSparqlQueryString(context);
  }

  /**
   * Check if the given operation contains blank nodes as terms.
   * @param operation An operation.
   */
  public static hasBlankNodeTerms(operation: Algebra.Operation): boolean {
    let found = false;
    const check = (terms: RDF.Term[]): void => {
      found ||= terms.some(term => term.termType === 'BlankNode');
    };
    algebraUtils.visitOperation(operation, {
      [Algebra.Types.PATTERN]: { preVisitor: (pattern) => {
        check([ pattern.subject, pattern.predicate, pattern.object, pattern.graph ]);
        return { continue: false };
      } },
      [Algebra.Types.PATH]: { preVisitor: (path) => {
        check([ path.subject, path.object, path.graph ]);
        return { continue: false };
      } },
      [Algebra.Types.EXPRESSION]: { preVisitor: (expression) => {
        if (expression.subType === Algebra.ExpressionTypes.TERM) {
          check([ expression.term ]);
        }
        return { continue: !found };
      } },
    });
    return found;
  }

  /**
   * Check if the given operation is a pattern of only variables, in the default graph or a variable graph.
   * @param operation An operation.
   */
  public static isUnboundPattern(operation: Algebra.Operation): boolean {
    return isKnownOperation(operation, Algebra.Types.PATTERN) &&
      operation.subject.termType === 'Variable' &&
      operation.predicate.termType === 'Variable' &&
      operation.object.termType === 'Variable' &&
      (operation.graph.termType === 'Variable' || operation.graph.termType === 'DefaultGraph');
  }

  /**
   * Obtain the in-scope variables of the given operation, annotated with whether they may be undefined.
   * @param operation A query operation.
   * @return The metadata variables of the operation.
   */
  public static getOperationMetadataVariables(operation: Algebra.Operation): MetadataVariable[] {
    const undefVariables = QuerySourceSparql.getOperationUndefs(operation);
    return algebraUtils.inScopeVariables(operation).map(variable => ({
      variable,
      canBeUndef: undefVariables.some(undefVariable => undefVariable.equals(variable)),
    }));
  }

  /**
   * Check if the given operation may produce undefined values.
   * @param operation
   */
  public static getOperationUndefs(operation: Algebra.Operation): RDF.Variable[] {
    const variables: RDF.Variable[] = [];
    algebraUtils.visitOperation(operation, {
      [Algebra.Types.EXTEND]: { preVisitor: (extend) => {
        if (canExpressionBeUndef(
          extend.expression,
          () => QuerySourceSparql.getOperationMetadataVariables(extend.input),
        )) {
          variables.push(extend.variable);
        }
        return {};
      } },
      [Algebra.Types.LEFT_JOIN]: { preVisitor: (subOperation) => {
        variables.push(...QuerySourceSparql.getOperationUndefs(subOperation.input[0]));
        variables.push(...QuerySourceSparql.getVariablesOutOfScope(
          algebraUtils.inScopeVariables(subOperation.input[1]),
          subOperation.input[0],
        ));
        return { continue: false };
      } },
      [Algebra.Types.VALUES]: { preVisitor: (values) => {
        for (const variable of values.variables) {
          if (values.bindings.some(bindings => !(variable.value in bindings))) {
            variables.push(variable);
          }
        }
        return { continue: false };
      } },
      [Algebra.Types.UNION]: { preVisitor: (union) => {
        // Determine variables in scope of the union branches that are not occurring in every branch
        const scopedVariables = union.input.map(op => algebraUtils.inScopeVariables(op));
        for (const variable of uniqTerms(scopedVariables.flat())) {
          if (!scopedVariables.every(input => input.some(inputVar => inputVar.equals(variable)))) {
            variables.push(variable);
          }
        }
        return {};
      } },
      [Algebra.Types.PROJECT]: { preVisitor: (project) => {
        // Projected variables that the input does not bind are always undefined.
        variables.push(...QuerySourceSparql.getVariablesOutOfScope(project.variables, project.input));
        return {};
      } },
    });
    return uniqTerms(variables);
  }

  /**
   * Obtain the given variables that are not in scope of the given operation.
   * @param variables The variables to filter.
   * @param operation The operation whose in-scope variables are excluded.
   * @return The variables that are not in scope of the operation.
   */
  private static getVariablesOutOfScope(variables: RDF.Variable[], operation: Algebra.Operation): RDF.Variable[] {
    const scopedVariables = algebraUtils.inScopeVariables(operation);
    return variables.filter(variable => !scopedVariables.some(scopedVariable => scopedVariable.equals(variable)));
  }

  /**
   * Send a SPARQL query to a SPARQL endpoint and retrieve its bindings as a stream.
   * @param {string} endpoint A SPARQL endpoint URL.
   * @param {string} query A SPARQL query string.
   * @param {RDF.Variable[]} variables The expected variables.
   * @param {IActionContext} context The source context.
   * @param undefVariables Variables that may have undefs.
   * @return {BindingsStream} A stream of bindings.
   */
  public async queryBindingsRemote(
    endpoint: string,
    query: string,
    variables: RDF.Variable[],
    context: IActionContext,
    undefVariables: RDF.Variable[],
  ): Promise<BindingsStream> {
    // Index undef variables
    const undefVariablesSet = new Set(undefVariables.map(v => v.value));

    // Abort request if its results are not fully consumed (e.g., with a LIMIT)
    const abortController = new AbortController();
    const rawStream = await this.endpointFetcher.fetchBindings(
      endpoint,
      query,
      this.getRequestOptions(QuerySourceSparql.withAbortSignal(context, abortController.signal)),
    );
    let ended = false;
    rawStream.on('end', () => {
      ended = true;
    });
    rawStream.on('close', () => {
      if (!ended) {
        rawStream.on('error', () => {
          // Do nothing
        });
        abortController.abort();
      }
    });

    const wrapped = wrap<any>(rawStream, { autoStart: false, maxBufferSize: Number.POSITIVE_INFINITY });
    return wrapped.map<RDF.Bindings>((rawData: Record<string, RDF.Term>) => {
      const bindings = variables.map((variable) => {
        const value = rawData[`?${variable.value}`];
        if (!undefVariablesSet.has(variable.value) && !value) {
          Actor.getContextLogger(this.context)?.warn(`The endpoint ${endpoint} failed to provide a binding for ${variable.value}.`);
        }
        return <[RDF.Variable, RDF.Term]>[ variable, value ];
      }).filter(([ _, v ]) => Boolean(v));
      return this.bindingsFactory.bindings(bindings);
    });
  }

  /**
   * Add an abort signal to a context, in addition to its existing abort signal, if any.
   * @param context A context.
   * @param signal An abort signal.
   */
  public static withAbortSignal(context: IActionContext, signal: AbortSignal): IActionContext {
    const existingAbortSignal = context.get(KeysHttp.httpAbortSignal);
    return context.set(
      KeysHttp.httpAbortSignal,
      existingAbortSignal ? AbortSignal.any([ existingAbortSignal, signal ]) : signal,
    );
  }

  public toString(): string {
    return `QuerySourceSparql(${this.url})`;
  }
}

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const NORMALIZED_VARIABLES = [ '?s', '?p', '?o' ];
const LITERAL_ESCAPES: Record<string, string> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r' };

/**
 * A query with a VALUES clause, split around its rows.
 */
export interface IBoundQueryTemplate {
  /**
   * The query up to and including the opening brace of the VALUES rows.
   */
  prefix: string;
  /**
   * The query from the closing brace of the VALUES rows.
   */
  suffix: string;
  /**
   * If VALUES rows are wrapped in parentheses.
   */
  multiple: boolean;
  /**
   * The variables in scope of the query.
   */
  variables: RDF.Variable[];
  /**
   * The variables that may be undefined, apart from undefined values in VALUES rows.
   */
  undefVariables: RDF.Variable[];
}

/**
 * Determines if COUNT queries should not be sent to an endpoint.
 */
export interface ICountAvoidance {
  /**
   * If no COUNT queries should be sent to an endpoint.
   * @param pattern If the COUNT query is over a single pattern.
   */
  isActive: (pattern: boolean) => boolean;
  /**
   * Stop sending COUNT queries to the endpoint for a while.
   * @param pattern If the COUNT query was over a single pattern.
   */
  activate: (pattern: boolean) => void;
}

/**
 * A transform iterator that emits no errors once it has ended or was destroyed.
 */
class EndedErrorIgnoringIterator<S, D = S> extends TransformIterator<S, D> {
  public override emit(event: string | symbol, ...args: any[]): boolean {
    if (event === 'error' && this.done) {
      return false;
    }
    return super.emit(event, ...args);
  }
}
