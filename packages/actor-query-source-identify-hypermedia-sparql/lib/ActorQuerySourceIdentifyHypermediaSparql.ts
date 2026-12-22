import type { MediatorHttp } from '@comunica/bus-http';
import type { ActorHttpInvalidateListenable, IActionHttpInvalidate } from '@comunica/bus-http-invalidate';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { MediatorQuerySerialize } from '@comunica/bus-query-serialize';
import type {
  IActionQuerySourceIdentifyHypermedia,
  IActorQuerySourceIdentifyHypermediaOutput,
  IActorQuerySourceIdentifyHypermediaArgs,
  IActorQuerySourceIdentifyHypermediaTest,
} from '@comunica/bus-query-source-identify-hypermedia';
import {
  ActorQuerySourceIdentifyHypermedia,
} from '@comunica/bus-query-source-identify-hypermedia';
import { KeysInitQuery } from '@comunica/context-entries';
import type { TestResult } from '@comunica/core';
import { failTest, passTest } from '@comunica/core';
import type { ComunicaDataFactory, IActionContext } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type { ICountAvoidance } from './QuerySourceSparql';
import { QuerySourceSparql } from './QuerySourceSparql';

/**
 * A comunica SPARQL Query Source Identify Hypermedia Actor.
 */
export class ActorQuerySourceIdentifyHypermediaSparql extends ActorQuerySourceIdentifyHypermedia {
  public readonly mediatorHttp: MediatorHttp;
  public readonly mediatorMergeBindingsContext: MediatorMergeBindingsContext;
  public readonly mediatorQuerySerialize: MediatorQuerySerialize;
  public readonly checkUrlSuffix: boolean;
  public readonly forceHttpGet: boolean;
  public readonly cacheSize: number;
  public readonly forceSourceType: boolean;
  public readonly bindMethod: BindMethod;
  public readonly countTimeout: number;
  public readonly cardinalityCountQueries: boolean;
  public readonly cardinalityEstimateConstruction: boolean;
  public readonly forceGetIfUrlLengthBelow: number;
  public readonly sparqlServerSoftwarePatterns: RegExp[];
  public readonly countAvoidDuration: number;
  public readonly resultPageMultiple: number;
  public readonly httpInvalidator?: ActorHttpInvalidateListenable;
  /**
   * For each endpoint of which a COUNT query failed or took too long,
   * the times until which no COUNT queries are sent to each endpoint.
   * Times for patterns and more complex operations are stored separately,
   * since they usually have different costs for endpoints.
   * These are reset when the HTTP cache of the endpoint is invalidated.
   */
  protected readonly countAvoidUntil = new Map<string, { patterns: number; operations: number }>();

  public constructor(args: IActorQuerySourceIdentifyHypermediaSparqlArgs) {
    super(args, 'sparql');
    this.mediatorHttp = args.mediatorHttp;
    this.mediatorMergeBindingsContext = args.mediatorMergeBindingsContext;
    this.mediatorQuerySerialize = args.mediatorQuerySerialize;
    this.checkUrlSuffix = args.checkUrlSuffix;
    this.forceHttpGet = args.forceHttpGet;
    this.cacheSize = args.cacheSize;
    this.forceSourceType = Boolean(args.forceSourceType);
    this.bindMethod = args.bindMethod;
    this.countTimeout = args.countTimeout;
    this.cardinalityCountQueries = args.cardinalityCountQueries;
    this.cardinalityEstimateConstruction = args.cardinalityEstimateConstruction;
    this.forceGetIfUrlLengthBelow = args.forceGetIfUrlLengthBelow;
    this.resultPageMultiple = args.resultPageMultiple ?? 1000;
    this.sparqlServerSoftwarePatterns = (
      args.sparqlServerSoftwarePatterns ?? []
    ).map(pattern => new RegExp(pattern, 'u'));
    this.countAvoidDuration = args.countAvoidDuration ?? 3_600_000;
    this.httpInvalidator = args.httpInvalidator;
    this.httpInvalidator?.addInvalidateListener(({ url }: IActionHttpInvalidate) => {
      if (url) {
        this.countAvoidUntil.delete(url);
      } else {
        this.countAvoidUntil.clear();
      }
    });
  }

  public checkServerSoftware(serverSoftware?: string): boolean {
    if (!serverSoftware) {
      return false;
    }
    for (const regex of this.sparqlServerSoftwarePatterns) {
      if (regex.test(serverSoftware)) {
        return true;
      }
    }
    return false;
  }

  public async testMetadata(
    action: IActionQuerySourceIdentifyHypermedia,
  ): Promise<TestResult<IActorQuerySourceIdentifyHypermediaTest>> {
    if (!action.forceSourceType && !this.forceSourceType && !action.metadata.sparqlService &&
      !(this.checkUrlSuffix && (action.url.endsWith('/sparql') || action.url.endsWith('/sparql/'))) &&
        !this.checkServerSoftware(action.metadata.serverSoftware)) {
      return failTest(`Actor ${this.name} could not detect a SPARQL service description or URL ending on /sparql.`);
    }
    return passTest({ filterFactor: 1 });
  }

  public async run(action: IActionQuerySourceIdentifyHypermedia): Promise<IActorQuerySourceIdentifyHypermediaOutput> {
    const serviceUrl = (action.forceSourceType ?? this.forceSourceType) ?
      action.originalUrl ?? action.url :
      action.metadata.sparqlService || action.url;
    this.logInfo(action.context, `Identified ${action.url} as sparql source with service URL: ${serviceUrl}`);

    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    const source = new QuerySourceSparql(
      serviceUrl,
      // Pass the original URL as backup, as some endpoints misconfigure their endpoint URL in the service description.
      action.url,
      action.context,
      this.mediatorHttp,
      this.mediatorQuerySerialize,
      this.bindMethod,
      dataFactory,
      algebraFactory,
      await BindingsFactory.create(this.mediatorMergeBindingsContext, action.context, dataFactory),
      this.forceHttpGet,
      this.cacheSize,
      this.countTimeout,
      this.cardinalityCountQueries,
      this.cardinalityEstimateConstruction,
      this.forceGetIfUrlLengthBelow,
      Boolean(action.context.get(KeysInitQuery.parseUnsupportedVersions)),
      action.metadata,
      this.createCountAvoidance(action.url, action.context),
      this.resultPageMultiple,
    );
    return { source };
  }

  /**
   * Create the COUNT avoidance of an endpoint.
   * @param url The URL of the endpoint.
   * @param context The context in which the endpoint is identified.
   * @return The COUNT avoidance, or undefined if disabled.
   */
  public createCountAvoidance(url: string, context: IActionContext): ICountAvoidance | undefined {
    if (this.countAvoidDuration <= 0) {
      return undefined;
    }
    // A pattern that can not be counted in time means that other operations can not be either, but not vice versa.
    const isActive = (pattern: boolean): boolean => {
      const until = this.countAvoidUntil.get(url);
      return Boolean(until) && Math.max(until!.patterns, pattern ? 0 : until!.operations) > Date.now();
    };
    return {
      isActive,
      activate: (pattern: boolean) => {
        if (!isActive(pattern)) {
          this.logWarn(context, `Not sending COUNT queries over ${pattern ? 'patterns' : 'operations other than patterns'} to ${url} for ${this.countAvoidDuration} ms, as one failed or took longer than ${this.countTimeout} ms`);
        }
        const until = this.countAvoidUntil.get(url) ?? { patterns: 0, operations: 0 };
        this.countAvoidUntil.set(url, {
          ...until,
          [pattern ? 'patterns' : 'operations']: Date.now() + this.countAvoidDuration,
        });
      },
    };
  }
}

export interface IActorQuerySourceIdentifyHypermediaSparqlArgs extends IActorQuerySourceIdentifyHypermediaArgs {
  /**
   * The HTTP mediator
   */
  mediatorHttp: MediatorHttp;
  /**
   * A mediator for creating binding context merge handlers
   */
  mediatorMergeBindingsContext: MediatorMergeBindingsContext;
  /**
   * Mediator for serializing queries.
   */
  mediatorQuerySerialize: MediatorQuerySerialize;
  /**
   * If URLs ending with '/sparql' should also be considered SPARQL endpoints.
   * @default {true}
   */
  checkUrlSuffix: boolean;
  /**
   * If non-update queries should be sent via HTTP GET instead of POST
   * @default {false}
   */
  forceHttpGet: boolean;
  /**
   * The cache size for COUNT queries.
   * @range {integer}
   * @default {1024}
   */
  cacheSize: number;
  /**
   * If provided, forces the source type of a source.
   * @default {false}
   */
  forceSourceType?: boolean;
  /**
   * The query operation for communicating bindings.
   * @default {values}
   */
  bindMethod: BindMethod;
  /**
   * Timeout in ms of how long count queries are allowed to take.
   * If the timeout is reached, an infinity cardinality is returned.
   * @default {3000}
   */
  countTimeout: number;
  /**
   * If count queries should be sent to obtain the cardinality of (sub)queries.
   * If set to false, resulting cardinalities will always be considered infinity.
   * @default {true}
   */
  cardinalityCountQueries: boolean;
  /**
   * If estimates for queries should be constructed locally from sub-query cardinalities,
   * which come from earlier count queries and from VoID descriptions of the endpoint.
   * If set to false, count queries will used for cardinality estimation at all levels,
   * and VoID descriptions are not used.
   * @default {true}
   */
  cardinalityEstimateConstruction: boolean;
  /**
   * Force an HTTP GET instead of default POST (when forceHttpGet is false)
   * when the url length (including encoded query) is below this number.
   * @default {600}
   */
  forceGetIfUrlLengthBelow: number;
  /**
   * Regexes to match against the server header to identify SPARQL endpoints.
   */
  sparqlServerSoftwarePatterns?: string[];
  // TODO: next/major - make this mandatory
  /**
   * If a COUNT query times out for an endpoint, no further COUNT queries will be sent anymore to
   * that specific endpoint for this duration (in ms), or until its HTTP cache is invalidated.
   * A value of 0 or less disables this.
   * @range {integer}
   * @default {3600000}
   */
  countAvoidDuration?: number;
  // TODO: next/major - make this mandatory
  /**
   * For endpoints that silently limit the number of results,
   * this option ensures that when results are a multiple of
   * this value, that we detect this as a "silent limit", and
   * then we send the same query again paged using OFFSET.
   * @range {integer}
   * @default {1000}
   */
  resultPageMultiple?: number;
  // TODO: next/major - make this mandatory
  /* eslint-disable max-len */
  /**
   * An actor that listens to HTTP invalidation events, which reset the COUNT avoidance of endpoints.
   * If not set, the COUNT avoidance of endpoints is only reset after its duration.
   * @default {<default_invalidator> a <npmd:@comunica/bus-http-invalidate/^5.0.0/components/ActorHttpInvalidateListenable.jsonld#ActorHttpInvalidateListenable>}
   */
  httpInvalidator?: ActorHttpInvalidateListenable;
  /* eslint-enable max-len */
}

export type BindMethod = 'values' | 'union' | 'filter';
