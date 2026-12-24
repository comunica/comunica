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
  ICountBatchQuery,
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
import { ChunkedIterator } from '@comunica/utils-iterator';
import { MetadataValidationState, onFirstMetadataRequest } from '@comunica/utils-metadata';
import {
  canExpressionBeUndef,
  estimateCardinality,
  getExpressionBoundVariables,
  getOperationEquivalentQueryString,
  getOriginalSparqlQueryString,
} from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { Parser as SparqlParser } from '@traqula/parser-sparql-1-2';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, TransformIterator, UnionIterator, wrap } from 'asynciterator';
import type { ISparqlEndpointFetcherRequestOptions } from 'fetch-sparql-endpoint';
import { LRUCache } from 'lru-cache';
import { uniqTerms } from 'rdf-terms';
import type { BindMethod } from './ActorQuerySourceIdentifyHypermediaSparql';
import { SparqlSolutionsFetcher } from './SparqlSolutionsFetcher';

export class QuerySourceSparql implements IQuerySource {
  /**
   * The query format that endpoints advertise via the `Accept-Query` header when they support HTTP QUERY (RFC 10008).
   */
  public static readonly MEDIATYPE_SPARQL_QUERY = 'application/sparql-query';
  /**
   * The maximum number of bindings to join with in a single HTTP GET request, as URLs are limited in length.
   */
  public static readonly MAX_JOIN_BINDINGS_HTTP_GET = 25;
  private static sparqlQueryParser: SparqlParser | undefined;

  public readonly referenceValue: string;
  private url: string;
  private readonly urlBackup: string;
  private readonly urlInitial: string;
  private readonly context: IActionContext;
  private readonly mediatorHttp: MediatorHttp;
  private readonly mediatorQuerySerialize: MediatorQuerySerialize;
  private readonly bindMethod: BindMethod;
  private readonly forceHttpGet: boolean;
  private readonly countTimeout: number;
  private readonly cardinalityCountQueries: boolean;
  private readonly cardinalityEstimateConstruction: boolean;
  private readonly defaultGraph?: string;
  private readonly unionDefaultGraph: boolean;
  private readonly propertyFeatures?: Set<string>;
  private readonly resultPageMultiple: number;
  private readonly datasets?: IDataset[];
  public readonly extensionFunctions?: string[];
  private readonly dataFactory: ComunicaDataFactory;
  private readonly algebraFactory: AlgebraFactory;
  private readonly bindingsFactory: BindingsFactory;

  private readonly endpointFetcher: SparqlSolutionsFetcher;
  private readonly cache: LRUCache<string, QueryResultCardinality> | undefined;
  private readonly pendingCounts = new Map<string, Promise<QueryResultCardinality>>();

  /**
   * The number of HTTP requests made for each physical query plan node.
   */
  private readonly httpRequestsByPlanNode = new WeakMap<IPhysicalQueryPlanNode, number>();
  private httpQueryMethodRejected = false;
  private readonly countAvoidance?: ICountAvoidance;
  /**
   * If the endpoint failed to answer a batch of COUNT queries, after which they are sent separately.
   */
  private countBatchFailed = false;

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
    resultPageMultiple = 0,
  ) {
    this.referenceValue = urlBackup;
    this.url = url;
    this.urlInitial = url;
    this.urlBackup = urlBackup;
    this.context = context;
    this.mediatorHttp = mediatorHttp;
    this.mediatorQuerySerialize = mediatorQuerySerialize;
    this.bindMethod = bindMethod;
    this.forceHttpGet = forceHttpGet;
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

    this.endpointFetcher = new SparqlSolutionsFetcher({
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
    this.resultPageMultiple = resultPageMultiple;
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

    if (options?.joinBindings && this.forceHttpGet) {
      return this.queryBindingsInChunks(operationIn, context, options.joinBindings);
    }
    return this.queryBindingsAtOnce(operationIn, context, options);
  }

  /**
   * Join an operation with bindings in multiple requests, which each have a limited number of bindings.
   * @param operation The operation.
   * @param context The action context.
   * @param joinBindings The bindings to join with.
   */
  protected queryBindingsInChunks(
    operation: Algebra.Operation,
    context: IActionContext,
    joinBindings: NonNullable<IQueryBindingsOptions['joinBindings']>,
  ): BindingsStream {
    const { bindings, metadata } = joinBindings;
    const chunks = new ChunkedIterator<RDF.Bindings>(
      bindings.clone(),
      QuerySourceSparql.MAX_JOIN_BINDINGS_HTTP_GET,
      { autoStart: false },
    );
    const results: BindingsStream = new UnionIterator<RDF.Bindings>(
      chunks.map(chunk => this
        .queryBindingsAtOnce(operation, context, { joinBindings: { bindings: chunk, metadata }})),
      { autoStart: false },
    );
    onFirstMetadataRequest(results, () => {
      const allBindings = { bindings: bindings.clone(), metadata };
      this.determineMetadata(results, context, QuerySourceSparql
        .addBindingsToOperation(this.algebraFactory, this.bindMethod, operation, allBindings));
    });
    return results;
  }

  protected queryBindingsAtOnce(
    operationIn: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): BindingsStream {
    // If bindings are passed, modify the operations
    let operationPromise: Promise<Algebra.Operation>;
    if (options?.joinBindings) {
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
      // Prepare queries
      const operation = await operationPromise;
      const variables: RDF.Variable[] = algebraUtils.inScopeVariables(operation);
      // Join bindings modify the operation, so it is no longer equivalent to the original query string.
      const queryString = options?.joinBindings ?
        undefined :
        QuerySourceSparql.getQueryStringAsIs(operation, context);
      const selectQuery: string = queryString ??
        await this.operationToSelectQuery(this.algebraFactory, operation, variables);
      const undefVariables = QuerySourceSparql.getOperationUndefs(operation);

      this.reportSourceQuery(context, selectQuery);
      const results = await this.queryBindingsRemote(this.url, selectQuery, variables, context, undefVariables);
      if (queryString !== undefined || this.resultPageMultiple <= 0 ||
        isKnownOperation(operation, Algebra.Types.SLICE)) {
        return results;
      }
      return this.continuePages(results, operation, variables, context, undefVariables, 0);
    }, { autoStart: false });
    this.attachMetadata(bindings, context, operationPromise);

    return bindings;
  }

  /**
   * Continue the given results of an operation with further pages, if they may have been capped by the endpoint.
   *
   * @param page The results of the operation from the given offset.
   * @param operation The operation.
   * @param variables The variables of the operation.
   * @param context The action context.
   * @param undefVariables Variables that may have undefs.
   * @param offset The offset of the given results.
   * @param pageSize The number of results per page, or undefined if the given results are the first ones.
   */
  protected continuePages(
    page: BindingsStream,
    operation: Algebra.Operation,
    variables: RDF.Variable[],
    context: IActionContext,
    undefVariables: RDF.Variable[],
    offset: number,
    pageSize?: number,
  ): BindingsStream {
    let count = 0;
    const counted = page.map((bindings) => {
      // Only the first further page has an offset equal to its page size.
      if (count++ === 0 && offset === pageSize) {
        Actor.getContextLogger(this.context)?.warn(`The endpoint ${this.url} may have capped its results at ${offset}. Requesting further results in pages using OFFSET.`);
      }
      return bindings;
    });
    const next = new TransformIterator<RDF.Bindings>(async() => {
      const capped = pageSize === undefined ? count > 0 && count % this.resultPageMultiple === 0 : count === pageSize;
      if (!capped) {
        return new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      }
      const nextOffset = offset + count;
      const query = await this.operationToQuery(this.algebraFactory.createSlice(
        this.algebraFactory.createProject(operation, variables),
        nextOffset,
        count,
      ));
      this.reportSourceQuery(context, query);
      const results = await this.queryBindingsRemote(this.url, query, variables, context, undefVariables);
      return this.continuePages(results, operation, variables, context, undefVariables, nextOffset, count);
    }, { autoStart: false });
    const pages = counted.append(next);
    next.on('error', (error: Error) => pages.destroy(error));
    return pages;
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
    const query = queryAsIs ?? await this.operationToQuery(operation);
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
    const query = await this.operationToQuery(this.algebraFactory.createProject(operation, variables));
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
   * Create an abort signal that aborts once all given signals have aborted.
   * @param signals Abort signals, of which some may be undefined.
   * @return An abort signal, or undefined if a signal is undefined, as that one is never aborted.
   */
  public static abortSignalOfAll(signals: (AbortSignal | undefined)[]): AbortSignal | undefined {
    // Signals may be shared, and call a listener only once
    const distinctSignals = new Set(signals);
    if (distinctSignals.has(undefined)) {
      return undefined;
    }
    const abortController = new AbortController();
    let pending = distinctSignals.size;
    const onAbort = (): void => {
      if (--pending === 0) {
        abortController.abort();
      }
    };
    for (const signal of <Set<AbortSignal>> distinctSignals) {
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

        // Identical COUNT queries that are still being sent share one request.
        const batchEntry = context.get(KeysQueryOperation.countBatchEntry);
        let pendingCount = this.pendingCounts.get(countQuery);
        if (pendingCount) {
          // The pending COUNT query may be in the same batch, which is only sent once this entry is released.
          batchEntry?.release();
        } else {
          pendingCount = batchEntry ?
            batchEntry.fill({ operation, query: countQuery, context }, queries => this.sendCountQueries(queries)) :
            this.sendCountQuery(context, operation, countQuery);
          this.pendingCounts.set(countQuery, pendingCount);
          const removePendingCount = (): void => {
            this.pendingCounts.delete(countQuery);
          };
          pendingCount.then(removePendingCount, removePendingCount);
        }
        return resolve(await pendingCount);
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
   * Send the given COUNT queries of a batch, in a single SELECT query if there are multiple.
   * COUNT queries that are not answered by that query are sent separately,
   * so that a COUNT query that is too expensive does not influence the others.
   * @param batch The COUNT queries.
   * @return The cardinality for each COUNT query.
   */
  protected async sendCountQueries(batch: ICountBatchQuery[]): Promise<QueryResultCardinality[]> {
    const cardinalities: (QueryResultCardinality | undefined)[] = batch.length > 1 && !this.countBatchFailed ?
      await this.sendCountQueriesAsUnion(batch) :
        [];
    return Promise.all(batch.map(({ context, operation, query }, index) =>
      cardinalities[index] ?? this.sendCountQuery(context, operation, query)));
  }

  /**
   * Send the given COUNT queries in a single SELECT query, which has one solution per COUNT query.
   * @param batch The COUNT queries.
   * @return The cardinality for each COUNT query, or undefined for those that were not answered.
   */
  protected async sendCountQueriesAsUnion(batch: ICountBatchQuery[]): Promise<(QueryResultCardinality | undefined)[]> {
    const variables = batch.map((_, index) => this.dataFactory.variable(`count${index}`));
    const query = await this.operationToQuery(this.algebraFactory.createProject(
      this.algebraFactory.createUnion(batch.map(({ operation }, index) => this.createCountOperation(
        this.dataFactory,
        this.algebraFactory,
        operation,
        variables[index],
      ))),
      variables,
    ));

    // Each COUNT query may be aborted, so only abort the request once all of them are aborted.
    const abortSignal = QuerySourceSparql
      .abortSignalOfAll(batch.map(({ context }) => context.get(KeysHttp.httpAbortSignal)));
    const context = abortSignal ?
      batch[0].context.set(KeysHttp.httpAbortSignal, abortSignal) :
      batch[0].context.delete(KeysHttp.httpAbortSignal);

    const cardinalities: (QueryResultCardinality | undefined)[] = [];
    try {
      const bindingsStream = await this
        .queryBindingsRemote(this.url, query, variables, this.getCountContext(context), variables);
      await new Promise<void>((resolve, reject) => {
        bindingsStream
          .on('data', (bindings: Bindings) => {
            for (const [ index, variable ] of variables.entries()) {
              cardinalities[index] ??= this.getCountCardinality(bindings.get(variable), batch[index].query);
            }
          })
          .on('error', reject)
          .on('end', resolve);
      });
    } catch {
      this.countBatchFailed ||= !abortSignal?.aborted;
    }
    return cardinalities;
  }

  /**
   * Send a COUNT query, and determine the cardinality from its result.
   * If the request fails or the result is invalid, the cardinality is infinite.
   * @param context The context of the query that needs the COUNT.
   * @param operation The operation of the COUNT query.
   * @param countQuery The COUNT query.
   */
  protected async sendCountQuery(
    context: IActionContext,
    operation: Algebra.Operation,
    countQuery: string,
  ): Promise<QueryResultCardinality> {
    const varCount = this.dataFactory.variable('count');
    let bindingsStream: BindingsStream;
    try {
      bindingsStream = await this
        .queryBindingsRemote(this.url, countQuery, [ varCount ], this.getCountContext(context), []);
    } catch {
      this.activateCountAvoidance(context, operation);
      return { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url };
    }
    return new Promise<QueryResultCardinality>((resolve) => {
      bindingsStream
        .on('data', (bindings: Bindings) => {
          resolve(this.getCountCardinality(bindings.get(varCount), countQuery) ??
            { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url });
        })
        .on('error', () => {
          resolve({ type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url });
          this.activateCountAvoidance(context, operation);
        })
        .on('end', () => {
          resolve({ type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: this.url });
        });
    });
  }

  /**
   * Obtain the context for sending a COUNT query.
   * On timeout, the request is aborted, so that it does not keep occupying the endpoint.
   * @param context The context of the query that needs the COUNT.
   */
  protected getCountContext(context: IActionContext): IActionContext {
    const httpTimeout = context.get(KeysHttp.httpTimeout);
    return context
      .set(KeysHttp.httpTimeout, httpTimeout ? Math.min(httpTimeout, this.countTimeout) : this.countTimeout)
      .set(KeysHttp.httpBodyTimeout, true);
  }

  /**
   * Determine the cardinality from the answer to a COUNT query, and cache it.
   * @param count The answer to the COUNT query, if any.
   * @param countQuery The COUNT query.
   * @return The cardinality, or undefined if the answer is not valid.
   */
  protected getCountCardinality(count: RDF.Term | undefined, countQuery: string): QueryResultCardinality | undefined {
    const value = Number.parseInt(count?.value ?? '', 10);
    if (Number.isNaN(value)) {
      return undefined;
    }
    const cardinality: QueryResultCardinality = { type: 'exact', value, dataset: this.url };
    this.cache?.set(countQuery, cardinality);
    return cardinality;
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
    const normalizedOperation = isKnownOperation(operation, Algebra.Types.PATTERN) ?
      this.algebraFactory.createPattern(
        operation.subject.termType === 'Variable' ? this.dataFactory.variable('s') : operation.subject,
        operation.predicate.termType === 'Variable' ? this.dataFactory.variable('p') : operation.predicate,
        operation.object.termType === 'Variable' ? this.dataFactory.variable('o') : operation.object,
        operation.graph.termType === 'Variable' ? this.dataFactory.variable('g') : operation.graph,
      ) :
      operation;
    return await this.operationToCountQuery(
      this.dataFactory,
      this.algebraFactory,
      normalizedOperation,
    );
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
    // A blank node from an earlier result can not match, and can not be passed in VALUES
    const bindings = (await addBindings.bindings.toArray())
      .filter(binding => ![ ...binding ].some(([ , value ]) => value.termType === 'BlankNode'));

    switch (bindMethod) {
      case 'values':
        return QuerySourceSparql.joinValues(algebraFactory, algebraFactory.createValues(
          addBindings.metadata.variables.map(v => v.variable),
          bindings.map(binding => Object.fromEntries([ ...binding ]
            .map(([ key, value ]) => [ key.value, <RDF.Literal | RDF.NamedNode> value ]))),
        ), operation);
      case 'union': { throw new Error('Not implemented yet: "union" case'); }
      case 'filter': { throw new Error('Not implemented yet: "filter" case'); }
    }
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
    return this.operationToQuery(this
      .createCountOperation(dataFactory, algebraFactory, operation, dataFactory.variable('count')));
  }

  /**
   * Create an operation that counts the number of results of the given operation.
   * @param dataFactory The data factory.
   * @param algebraFactory The algebra factory.
   * @param operation A query operation.
   * @param variable The variable to bind the count to.
   */
  protected createCountOperation(
    dataFactory: ComunicaDataFactory,
    algebraFactory: AlgebraFactory,
    operation: Algebra.Operation,
    variable: RDF.Variable,
  ): Algebra.Operation {
    return algebraFactory.createProject(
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
        variable,
        algebraFactory.createTermExpression(dataFactory.variable('var0')),
      ),
      [ variable ],
    );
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
      [Algebra.Types.FILTER]: { preVisitor: (filter) => {
        const boundVariables = getExpressionBoundVariables(filter.expression);
        variables.push(...QuerySourceSparql.getOperationUndefs(filter.input)
          .filter(variable => !boundVariables.some(boundVariable => boundVariable.equals(variable))));
        return { continue: false };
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
    return this.endpointFetcher.fetchSolutions<RDF.Bindings>(
      endpoint,
      query,
      this.getRequestOptions(QuerySourceSparql.withAbortSignal(context, abortController.signal)),
      (getTerm) => {
        const bindings: [RDF.Variable, RDF.Term][] = [];
        for (const variable of variables) {
          const term = getTerm(variable.value);
          if (term) {
            bindings.push([ variable, term ]);
          } else if (!undefVariablesSet.has(variable.value)) {
            Actor.getContextLogger(this.context)?.warn(`The endpoint ${endpoint} failed to provide a binding for ${variable.value}.`);
          }
        }
        return this.bindingsFactory.bindings(bindings);
      },
      () => abortController.abort(),
    );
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
