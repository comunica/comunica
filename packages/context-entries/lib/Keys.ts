import { ActionContextKey, CONTEXT_KEY_LOGGER } from '@comunica/core';
import type {
  AsyncExtensionFunctionCreator,
  Bindings,
  ExistenceResolver,
  ExtensionAggregator,
  ExtensionAggregatorCreator,
  FunctionArgumentsCache,
  IActionContext,
  IAskBatchEntry,
  ICliArgsHandler,
  IDataDestination,
  IJoinFilter,
  IPhysicalQueryPlanLogger,
  IPhysicalQueryPlanNode,
  IProxyHandler,
  IQuerySourceWrapper,
  ISuperTypeProvider,
  ITimeZoneRepresentation,
  IUpdateTransaction,
  MetadataBindings,
  QueryExplainMode,
  QuerySourceReference,
  QuerySourceUnidentified,
  ComunicaDataFactory,
  IStatisticBase,
  IDiscoverEventData,
  IServiceExecutor,
  ServiceExecutorCreator,
  PartialResult,
  ILink,
  DereferenceFromNamedConflictModeResolver,
  RdfVariant,
} from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import type { IDocumentLoader } from 'jsonld-context-parser';

/**
 * When adding entries to this file, also add a shortcut for them in the contextKeyShortcuts TSDoc comment in
 * ActorContextPreprocessConvertShortcuts in @comunica/actor-init-query if it makes sense to use this entry externally.
 * Also, add this shortcut to IQueryContextCommon in @comunica/types,
 * and possibly the CliArgsHandlers in @comunica/actor-init-query.
 */

export const KeysCore = {
  // We create the core context keys in @comunica/core to avoid a cyclic dependency
  /**
   * A logger instance.
   */
  log: CONTEXT_KEY_LOGGER,
};

export const KeysHttp = {
  /**
   * Include credentials flags.
   */
  includeCredentials: new ActionContextKey<boolean>('@comunica/bus-http:include-credentials'),
  /**
   * Authentication for a source as a "username:password"-pair.
   */
  auth: new ActionContextKey<string>('@comunica/bus-http:auth'),
  /**
   * Fetch function implementation.
   */
  fetch: new ActionContextKey<typeof fetch>('@comunica/bus-http:fetch'),
  /**
   * HTTP request timeout in milliseconds.
   */
  httpTimeout: new ActionContextKey<number>('@comunica/bus-http:http-timeout'),
  /**
   * Makes the HTTP timeout not only apply until the response starts streaming in
   * but until the response is fully consumed.
   */
  httpBodyTimeout: new ActionContextKey<boolean>('@comunica/bus-http:http-body-timeout'),
  /**
   * Number of retries to make on failed network calls. This only takes effect
   * on errors thrown during the initial fetch() call and not while streaming the body.
   */
  httpRetryCount: new ActionContextKey<number>('@comunica/bus-http:http-retry-count'),
  /**
   * The fallback retry delay in milliseconds. This value is used when a server does not
   * send a delay value in the Retry-After header or if the header value is incorrectly formatted.
   */
  httpRetryDelayFallback: new ActionContextKey<number>('@comunica/bus-http:http-retry-delay-fallback'),
  /**
   * The upper limit for the retry delay in milliseconds. When a server requests a delay larger than this,
   * the engine will consider it unavailable until the specified timestamp is close enough.
   */
  httpRetryDelayLimit: new ActionContextKey<number>('@comunica/bus-http:http-retry-delay-limit'),
  /**
   * HTTP status codes that should always trigger a retry, regardless of the default behaviour.
   * This can be used to, for example, force retries on server-side errors in the 500 range.
   */
  httpRetryStatusCodes: new ActionContextKey<number[]>('@comunica/bus-http:http-retry-status-codes'),
  /**
   * Number of retries to make when the response body stream errors mid-read.
   * Response bodies are buffered per attempt (unless disabled by `httpRetryBodyMaxBytes`)
   * to avoid emitting partial data to downstream parsers.
   */
  httpRetryBodyCount: new ActionContextKey<number>('@comunica/bus-http:http-retry-body-count'),
  /**
   * The fallback retry delay in milliseconds between body retries.
   */
  httpRetryBodyDelayFallback: new ActionContextKey<number>('@comunica/bus-http:http-retry-body-delay-fallback'),
  /**
   * Allow body retries for non-idempotent methods or non-replayable request bodies.
   */
  httpRetryBodyAllowUnsafe: new ActionContextKey<boolean>('@comunica/bus-http:http-retry-body-allow-unsafe'),
  /**
   * Maximum number of bytes to buffer when retrying response body streams.
   * When exceeded, body retries are disabled and the response will continue streaming as-is.
   */
  httpRetryBodyMaxBytes: new ActionContextKey<number>('@comunica/bus-http:http-retry-body-max-bytes'),
  /**
   * An abort signal for aborting pending HTTP requests.
   */
  httpAbortSignal: new ActionContextKey<AbortSignal>('@comunica/bus-http:http-abort-controller'),
  /**
   * If the HTTP-level cache must be enabled.
   * When enabled, HTTP responses will be stored within the cache, and/or responses can be read from the cache.
   * This only will only do something outside a browser environment, as browsers take care of caching internally.
   */
  httpCache: new ActionContextKey<boolean>('@comunica/bus-http:httpCache'),
};

export const KeysHttpWayback = {
  /**
   * Use the WayBack machine to get the most recent representation of a file if a link is broken.
   * @default false
   */
  recoverBrokenLinks: new ActionContextKey<boolean>('@comunica/bus-http:recover-broken-links'),
};

export const KeysHttpMemento = {
  /**
   * The desired datetime for Memento datetime-negotiation.
   */
  datetime: new ActionContextKey<Date>('@comunica/actor-http-memento:datetime'),
};

export const KeysHttpProxy = {
  /**
   * Interface.
   */
  httpProxyHandler: new ActionContextKey<IProxyHandler>('@comunica/actor-http-proxy:httpProxyHandler'),
};

export const KeysInitQuery = {
  /**
   * The unidentified sources to query over.
   */
  querySourcesUnidentified: new ActionContextKey<QuerySourceUnidentified[]>(
    '@comunica/actor-init-query:querySourcesUnidentified',
  ),
  /**
   * Variables that have to be pre-bound to values in the query.
   */
  initialBindings: new ActionContextKey<RDF.Bindings>('@comunica/actor-init-query:initialBindings'),
  /**
   * The provided query's format.
   * Defaults to { language: 'sparql', version: '1.1' }
   */
  queryFormat: new ActionContextKey<RDF.QueryFormat>('@comunica/actor-init-query:queryFormat'),
  /**
   * Which GraphQL bindings should be singularized.
   */
  graphqlSingularizeVariables: new ActionContextKey<any>('@comunica/actor-init-query:singularizeVariables'),
  /**
   * If HTTP and parsing failures are ignored.
   */
  lenient: new ActionContextKey<boolean>('@comunica/actor-init-query:lenient'),
  /**
   * If SERVICE clauses are allowed to target local files.
   * This is disabled by default, as queries could otherwise read arbitrary local files,
   * which is problematic when queries originate from untrusted parties.
   */
  serviceAllowFileTargets: new ActionContextKey<boolean>('@comunica/actor-init-query:serviceAllowFileTargets'),
  /**
   * If SERVICE clauses are allowed to have a variable as target.
   * This is disabled by default, as the targets are then determined by the queried data,
   * which would allow queries from untrusted parties to dereference arbitrary sources.
   */
  serviceAllowVariableTargets: new ActionContextKey<boolean>(
    '@comunica/actor-init-query:serviceAllowVariableTargets',
  ),
  /**
   * By default, errors will be emitted if parsers encounter unsupported versions.
   * Setting this flag to true will silence those checks.
   * Errors may still be emitted if unsupported grammar is encountered.
   */
  parseUnsupportedVersions: new ActionContextKey<boolean>('@comunica/actor-init-query:parseUnsupportedVersions'),
  /**
   * The original query string.
   */
  // TODO: next/major - stop sending this queryString as-is to sources, and only rely on the equivalent query string
  //  that is attached to operations (getOperationEquivalentQueryString in @comunica/utils-query-operation):
  //  - QuerySourceSparql#getQueryStringAsIs: remove the fallback to this queryString.
  //  - ActorOptimizeQueryOperationAssignSourcesExhaustive#run: stop deleting this queryString.
  //  - ActorQueryProcessSequential#parse: stop deleting this queryString after applying initial bindings.
  //  - ActorOptimizeQueryOperationAssignSourcesExhaustive#run: do not attach this queryString to the operation
  //    if initial bindings are set, as these change the operation.
  //  - Actors that change the meaning of an operation with an equivalent query string must drop it,
  //    as mapOperation copies the operation metadata.
  //  - Document in the changelog that sources must use getOperationEquivalentQueryString instead of this queryString.
  queryString: new ActionContextKey<string>('@comunica/actor-init-query:queryString'),
  /**
   * The original parsed query.
   */
  query: new ActionContextKey<Algebra.Operation>('@comunica/actor-init-query:query'),
  /**
   * The query's base IRI.
   */
  baseIRI: new ActionContextKey<string>('@comunica/actor-init-query:baseIRI'),
  /**
   * The file's base IRI.
   */
  fileBaseIRI: new ActionContextKey<string>('@comunica/actor-init-query:fileBaseIRI'),
  /**
   * Object to cache function argument overload resolutions.
   * Defaults to an object that is reused across query executions.
   * Resolutions depend on the `superTypeProvider` they were made under,
   * so a different super-type provider requires a fresh cache.
   */
  functionArgumentsCache: new ActionContextKey<FunctionArgumentsCache>(
    '@comunica/actor-init-query:functionArgumentsCache',
  ),
  /**
   * A timestamp representing the current time.
   * This is required for certain SPARQL operations such as NOW().
   */
  queryTimestamp: new ActionContextKey<Date>('@comunica/actor-init-query:queryTimestamp'),
  /**
   * A high resolution timestamp representing the time elapsed since Performance.timeOrigin`.
   * It can be used to precisely measure durations from the start of query execution.
   */
  queryTimestampHighResolution: new ActionContextKey<DOMHighResTimeStamp>(
    '@comunica/actor-init-query:queryTimestampHighResolution',
  ),
  /**
   * @range {functionNamedNode: RDF.NamedNode) => ((args: RDF.Term[]) => Promise<RDF.Term>) | undefined}
   * Extension function creator for a given function IRI.
   * Returned value should be an async function implementation.
   * Undefined may be returned if no implementation exists for the given function IRI.
   *
   * The dictionary-based extensionFunctions context entry may be used instead, but not simultaneously.
   */
  extensionFunctionCreator: new ActionContextKey<AsyncExtensionFunctionCreator>(
    '@comunica/actor-init-query:extensionFunctionCreator',
  ),
  /**
   * Dictionary of extension functions.
   * Key is the IRI of the function, and value is the async function implementation.
   *
   * The callback-based extensionFunctionCreator context entry may be used instead, but not simultaneously.
   */
  extensionFunctions: new ActionContextKey<
  Record<string, (args: RDF.Term[]) => Promise<RDF.Term>>
    >('@comunica/actor-init-query:extensionFunctions'),
  /**
   * If extension functions must always be pushed down to sources that support expressions,
   * even if those sources to not explicitly declare support for these extension functions.
   */
  extensionFunctionsAlwaysPushdown: new ActionContextKey<boolean>(
    '@comunica/actor-init-query:extensionFunctionsAlwaysPushdown',
  ),
  /**
   * @range {(aggregateNamedNode: RDF.NamedNode) => ExtensionAggregator | undefined}
   * Synchronous extension aggregate creator for a given aggregate IRI, see ExtensionAggregatorCreator.
   * Function calls with an IRI for which an extension aggregate is returned are evaluated as aggregates.
   * It must be synchronous, as parsing and algebra translation look up synchronously whether a function call
   * is an aggregate.
   *
   * The dictionary-based extensionAggregators context entry may be used instead, but not simultaneously.
   */
  extensionAggregatorCreator: new ActionContextKey<ExtensionAggregatorCreator>(
    '@comunica/actor-init-query:extensionAggregatorCreator',
  ),
  /**
   * Dictionary of extension aggregates.
   * Key is the IRI of the aggregate, and value is the extension aggregate.
   *
   * The callback-based extensionAggregatorCreator context entry may be used instead, but not simultaneously.
   */
  extensionAggregators: new ActionContextKey<Record<string, ExtensionAggregator>>(
    '@comunica/actor-init-query:extensionAggregators',
  ),
  /**
   * Dictionary of custom SERVICE executors.
   * Key is the IRI of the SERVICE target, and value is the executor implementation.
   * SERVICE clauses with such a target are evaluated by the executor, instead of by querying the target.
   *
   * The callback-based serviceExecutorCreator context entry may be used instead, but not simultaneously.
   */
  serviceExecutors: new ActionContextKey<Record<string, IServiceExecutor>>(
    '@comunica/actor-init-query:serviceExecutors',
  ),
  /**
   * Creator of custom SERVICE executors for a given SERVICE target IRI.
   * Undefined must be returned for targets that must be queried as regular sources.
   *
   * The dictionary-based serviceExecutors context entry may be used instead, but not simultaneously.
   */
  serviceExecutorCreator: new ActionContextKey<ServiceExecutorCreator>(
    '@comunica/actor-init-query:serviceExecutorCreator',
  ),
  /**
   * Enables manipulation of the CLI arguments and their processing.
   */
  cliArgsHandlers: new ActionContextKey<ICliArgsHandler[]>('@comunica/actor-init-query:cliArgsHandlers'),
  /**
   * Explain mode of the query. Can be 'parsed', 'logical', 'query', 'physical', 'physical-stats',
   * or 'physical-json'.
   */
  explain: new ActionContextKey<QueryExplainMode>('@comunica/actor-init-query:explain'),
  /**
   * Logs the used physical operators
   */
  physicalQueryPlanLogger: new ActionContextKey<IPhysicalQueryPlanLogger>(
    '@comunica/actor-init-query:physicalQueryPlanLogger',
  ),
  /**
   * The current node within the query plan.
   * This is used to pass parent-child relationships for invoking the query plan logger.
   */
  physicalQueryPlanNode: new ActionContextKey<IPhysicalQueryPlanNode>(
    '@comunica/actor-init-query:physicalQueryPlanNode',
  ),
  /**
   * A JSON-LD context
   */
  jsonLdContext: new ActionContextKey<any>('@context'),
  /**
   * A boolean value denoting whether caching is disabled or not.
   */
  invalidateCache: new ActionContextKey<boolean>('@comunica/actor-init-query:invalidateCache'),
  /**
   * An opaque object that is unique to a single query execution.
   * Actors can use it as a key into a `WeakMap` to hold state that may be reused within one query execution,
   * but must never be reused across query executions, such as cached source cardinalities.
   */
  queryExecutionScope: new ActionContextKey<object>('@comunica/actor-init-query:queryExecutionScope'),
  /**
   * The data factory for creating terms and quads.
   */
  dataFactory: new ActionContextKey<ComunicaDataFactory>('@comunica/actor-init-query:dataFactory'),
  /**
   * A boolean value denoting whether results should be deduplicated or not.
   */
  distinctConstruct: new ActionContextKey<boolean>('@comunica/actor-init-query:distinctConstruct'),
  /**
   * If the IRIs within FROM (NAMED) clauses must be dereferenced,
   * and added as sources to the query. (default: false)
   */
  dereferenceFromNamed: new ActionContextKey<boolean>('@comunica/actor-init-query:dereferenceFromNamed'),
  /**
   * Resolves, per named graph that a FROM NAMED source already contains of its own,
   * whether to error (default), rewrite it into the FROM NAMED graph, or keep it as-is.
   * This only has an effect when `dereferenceFromNamed` is enabled.
   */
  dereferenceFromNamedConflictMode: new ActionContextKey<DereferenceFromNamedConflictModeResolver>(
    '@comunica/actor-init-query:dereferenceFromNamedConflictMode',
  ),
  /**
   * The RDF variant the engine operates in https://www.w3.org/TR/rdf12-concepts/#section-generalizations-of-rdf.
   * Can be undefined or 'rdf' (default), 'symmetricRdf' (also literals and triple terms as subject),
   * or 'generalizedRdf' (any term in any position).
   */
  rdfVariant: new ActionContextKey<RdfVariant>('@comunica/actor-init-query:rdfVariant'),
};

export const KeysExpressionEvaluator = {
  extensionFunctionCreator: new ActionContextKey<AsyncExtensionFunctionCreator>(
    '@comunica/utils-expression-evaluator:extensionFunctionCreator',
  ),
  /**
   * Discovers the super type of a type unknown to the system.
   * Changing this between evaluations requires a fresh `functionArgumentsCache`,
   * as overload resolutions are cached without it.
   */
  superTypeProvider: new ActionContextKey<ISuperTypeProvider>('@comunica/utils-expression-evaluator:superTypeProvider'),
  /**
   * Resolves `EXISTS` and `NOT EXISTS` expressions.
   * When absent, the expression evaluator falls back to its query operation mediator.
   */
  existenceResolver: new ActionContextKey<ExistenceResolver>(
    '@comunica/utils-expression-evaluator:existenceResolver',
  ),
  defaultTimeZone: new ActionContextKey<ITimeZoneRepresentation>(
    '@comunica/utils-expression-evaluator:defaultTimeZone',
  ),
  actionContext: new ActionContextKey<IActionContext>('@comunica/utils-expression-evaluator:actionContext'),
  /**
   * A boolean denoting the behaviour of comparators (e.g. <, >, <=, >=) when used with non-lexical literal operands.
   * Non-lexical literal are literals whose value does not belong in the space of it's datatype,
   * e.g. "not-a-number"^^xsd:int
   *
   * true: compares both operands by datatypes first and if they're equal, their string values are compared.
   * false: throws an error (default).
   */
  nonLexicalComparison: new ActionContextKey<boolean>(
    '@comunica/utils-expression-evaluator:nonLexicalComparison',
  ),
  /**
   * A boolean denoting the behaviour of comparators (e.g. <, >, <=, >=) when used with non-literal and mixed operands.
   * Such non-literals are IRIs, blank nodes, languageStrings and triple terms.
   * Their comparison is not required by default in SPARQL.
   *
   * true: compares them. (follows the relative ordering of https://www.w3.org/TR/sparql12-query/#modOrderBy)
   * false: throws an error (default).
   */
  fullTermComparison: new ActionContextKey<boolean>(
    '@comunica/utils-expression-evaluator:fullTermComparison',
  ),
};

export const KeysQueryOperation = {
  /**
   * Context entry for the current query operation.
   */
  operation: new ActionContextKey<Algebra.Operation>('@comunica/bus-query-operation:operation'),
  /**
   * @type {any} The metadata from the left streams within a join operation.
   */
  joinLeftMetadata: new ActionContextKey<MetadataBindings>('@comunica/bus-query-operation:joinLeftMetadata'),
  /**
   * An array of metadata from the right streams within a join operation.
   */
  joinRightMetadatas: new ActionContextKey<MetadataBindings[]>('@comunica/bus-query-operation:joinRightMetadatas'),
  /**
   * Indicates the bindings that were used to bind the operation.
   */
  joinBindings: new ActionContextKey<Bindings>('@comunica/bus-query-operation:joinBindings'),
  /**
   * Flag for indicating that only read operations are allowed, defaults to false.
   */
  readOnly: new ActionContextKey<boolean>('@comunica/bus-query-operation:readOnly'),
  /**
   * Flag on a query source context indicating that this source is the target of a `SERVICE SILENT` clause.
   * Errors from such a source must be swallowed, and replaced by a single empty solution,
   * as mandated by SPARQL 1.1 Federated Query.
   */
  silent: new ActionContextKey<boolean>('@comunica/bus-query-operation:silent'),
  /**
   * An internal context entry to mark that a property path with arbitrary length and a distinct key is being processed.
   */
  isPathArbitraryLengthDistinctKey: new ActionContextKey<boolean>(
    '@comunica/bus-query-operation:isPathArbitraryLengthDistinct',
  ),
  /**
   * An indicator that the stream will be limited to the given number of elements afterwards.
   */
  limitIndicator: new ActionContextKey<number>('@comunica/bus-query-operation:limitIndicator'),
  /**
   * Filters over the results of joins, which these joins may already apply to their intermediate results.
   * The filters are applied to the results of the joins afterwards in any case.
   */
  joinFilters: new ActionContextKey<IJoinFilter[]>('@comunica/bus-query-operation:joinFilters'),
  /**
   * An indicator that an exact cardinality of the stream is needed, so sources should not skip determining it.
   */
  exactCardinalityIndicator: new ActionContextKey<boolean>('@comunica/bus-query-operation:exactCardinalityIndicator'),
  /**
   * If the default graph should also contain the union of all named graphs.
   */
  unionDefaultGraph: new ActionContextKey<boolean>('@comunica/bus-query-operation:unionDefaultGraph'),
  /**
   * The sources to query over.
   */
  querySources: new ActionContextKey<IQuerySourceWrapper[]>('@comunica/bus-query-operation:querySources'),
  /**
   * A mapping of SERVICE targets to sources.
   */
  serviceSources: new ActionContextKey<Record<string, IQuerySourceWrapper>>(
    '@comunica/bus-query-operation:serviceSources',
  ),
  /**
   * If set on a query source's own context, that source's dereferenced quads should have their
   * graph component rewritten to this term.
   */
  sourceAsNamedGraph: new ActionContextKey<RDF.NamedNode>(
    '@comunica/bus-query-operation:sourceAsNamedGraph',
  ),
  /**
   * The entry for an ASK query in a batch of ASK queries to send together.
   */
  askBatchEntry: new ActionContextKey<IAskBatchEntry>('@comunica/bus-query-operation:askBatchEntry'),
};

export const KeysRdfParseJsonLd = {
  /**
   * @range {IDocumentLoader}
   */
  documentLoader: new ActionContextKey<IDocumentLoader>('@comunica/actor-rdf-parse-jsonld:documentLoader'),
  /**
   * @range {boolean}
   */
  strictValues: new ActionContextKey<boolean>('@comunica/actor-rdf-parse-jsonld:strictValues'),
  /**
   * @range {Record<string, any>}
   */
  parserOptions: new ActionContextKey<Record<string, any>>('@comunica/actor-rdf-parse-jsonld:parserOptions'),
};

export const KeysRdfParseHtmlScript = {
  /**
   * An internal context flag to determine if the engine is already processing an HTML script tag.
   */
  processingHtmlScript: new ActionContextKey<boolean>('@comunica/actor-rdf-parse-html-script:processingHtmlScript'),
  /**
   * If all HTML script tags must be considered.
   */
  extractAllScripts: new ActionContextKey<boolean>('extractAllScripts'),
};

export const KeysRdfSerialize = {
  /**
   * Prefixes that will be used by RDF serializers.
   */
  rdfSerializationPrefixes: new ActionContextKey<Record<string, string>>(
    '@comunica/bus-rdf-serialize:rdfSerializationPrefixes',
  ),
};

export const KeysQuerySourceIdentify = {
  /**
   * A map containing unique IDs for each source
   */
  sourceIds: new ActionContextKey<Map<QuerySourceReference, string>>(
    '@comunica/bus-query-source-identify:sourceIds',
  ),
  /**
   * If links may be traversed from this source.
   * This means that sources annotated with this flag are considered incomplete until all links have been traversed.
   */
  traverse: new ActionContextKey<boolean>('@comunica/bus-query-source-identify:traverse'),
};

export const KeysDereference = {
  /**
   * If local files may not be dereferenced within the current scope.
   * This is for example set when dereferencing SERVICE targets,
   * to avoid exposing local files to queries from untrusted parties.
   */
  blockFileAccess: new ActionContextKey<boolean>('@comunica/bus-dereference:blockFileAccess'),
};

export const KeysRdfUpdateQuads = {
  /**
   * A data destination.
   */
  destination: new ActionContextKey<IDataDestination>('@comunica/bus-rdf-update-quads:destination'),
  /**
   * The transactions of the destinations that an update request changes,
   * which are committed together once all its operations succeed.
   */
  transaction: new ActionContextKey<IUpdateTransaction>('@comunica/bus-rdf-update-quads:transaction'),
};

export const KeysMergeBindingsContext = {
  /**
   * The data sources required to produce the binding
   */
  sourcesBinding: new ActionContextKey<string[]>('@comunica/bus-merge-bindings-context:sourcesBinding'),
};

export const KeysRdfJoin = {
  /**
   * The last physical join actor that was executed.
   */
  lastPhysicalJoin: new ActionContextKey<string>('@comunica/bus-rdf-join:lastPhysicalJoin'),
};

export const KeysStatistics = {
  /**
   * All discovered links during query execution. Not all of them will necessarily be dereferenced.
   */
  discoveredLinks: new ActionContextKey<IStatisticBase<IDiscoverEventData>>(
    '@comunica/statistic:discoveredLinks',
  ),
  /**
   * Information about what links are dereferenced and when
   */
  dereferencedLinks: new ActionContextKey<IStatisticBase<ILink>>(
    '@comunica/statistic:dereferencedLinks',
  ),
  /**
   * Intermediate results produced during query execution
   */
  intermediateResults: new ActionContextKey<IStatisticBase<PartialResult>>(
    '@comunica/statistic:intermediateResults',
  ),
};

/**
 * Context keys that need their values different during source caching.
 */
export const CONTEXT_KEYS_QUERY_SOURCE_CACHE: ActionContextKey<any>[] = [
  // Sources that are exposed under a named graph contain different data than the plain source.
  KeysQueryOperation.sourceAsNamedGraph,
  // Sources may not be used by queries that do not have the same credentials, or the same way of sending requests.
  KeysHttp.auth,
  KeysHttp.fetch,
  KeysHttp.includeCredentials,
  KeysHttpProxy.httpProxyHandler,
  // Sources that may not read local files (such as SERVICE targets) must not be shared with sources that may.
  KeysDereference.blockFileAccess,
  // Sources that are dereferenced at another time contain different data.
  KeysHttpMemento.datetime,
  // Sources that do not follow links contain different data than sources that do.
  KeysQuerySourceIdentify.traverse,
];
