import type { MediatorQuerySourceDereferenceLink } from '@comunica/bus-query-source-dereference-link';
import type { MediatorRdfMetadataAccumulate } from '@comunica/bus-rdf-metadata-accumulate';
import type { MediatorRdfResolveHypermediaLinks } from '@comunica/bus-rdf-resolve-hypermedia-links';
import type { MediatorRdfResolveHypermediaLinksQueue } from '@comunica/bus-rdf-resolve-hypermedia-links-queue';
import { KeysInitQuery } from '@comunica/context-entries';
import type {
  Bindings,
  BindingsStream,
  ComunicaDataFactory,
  FragmentSelectorShape,
  IActionContext,
  IQueryBindingsOptions,
  IQuerySource,
  ILink,
} from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import type { BindingsFactory } from '@comunica/utils-bindings-factory';
import { removeShapeFlags } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { TransformIterator } from 'asynciterator';
import { LRUCache } from 'lru-cache';
import type { ISourceState } from './LinkedRdfSourcesAsyncRdfIterator';
import { MediatedLinkedRdfSourcesAsyncRdfIterator } from './MediatedLinkedRdfSourcesAsyncRdfIterator';

export class QuerySourceHypermedia implements IQuerySource {
  public readonly referenceValue: string;
  public readonly firstLink: ILink;
  public readonly mediators: IMediatorArgs;
  public readonly dataFactory: ComunicaDataFactory;
  public readonly bindingsFactory: BindingsFactory;

  /**
   * A cache for source URLs to source states.
   */
  public sourcesState: LRUCache<string, Promise<ISourceState>>;

  /**
   * The source states that each query uses, indexed by query and URL.
   * A query keeps using the same state of a URL, also when another query fetches it again.
   */
  private readonly querySourcesState: LRUCache<string, IQuerySourceState>;

  private readonly cacheSize: number;
  private readonly maxIterators: number;

  /**
   * The state of the first source that was last found to have no links that can be followed.
   */
  private directSourceState: ISourceState | undefined;
  /**
   * The direct source of the context that was last looked up.
   */
  private directSource: IDirectSource | undefined;

  public constructor(
    cacheSize: number,
    firstUrl: ILink,
    maxIterators: number,
    mediators: IMediatorArgs,
    dataFactory: ComunicaDataFactory,
    bindingsFactory: BindingsFactory,
  ) {
    this.referenceValue = firstUrl.url;
    this.cacheSize = cacheSize;
    this.firstLink = firstUrl;
    this.maxIterators = maxIterators;
    this.mediators = mediators;
    this.dataFactory = dataFactory;
    this.bindingsFactory = bindingsFactory;
    this.sourcesState = new LRUCache<string, Promise<ISourceState>>({ max: this.cacheSize });
    this.querySourcesState = new LRUCache<string, IQuerySourceState>({ max: this.cacheSize });
  }

  public async getSelectorShape(context: IActionContext): Promise<FragmentSelectorShape> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    const shape = await source.source.getSelectorShape(context);
    return removeShapeFlags(shape, await this.hasDirectSourceState(context) ?
        [ 'encodedTerms' ] :
        [ 'encodedTerms', 'synchronous', 'batch' ]);
  }

  /**
   * Check if operations of the query of the given context can be delegated directly to the first source.
   * @param context The action context.
   */
  protected async hasDirectSourceState(context: IActionContext): Promise<boolean> {
    const queryState = this.probeDirectSource(context);
    await queryState.probe;
    return queryState.direct !== undefined;
  }

  public async getFilterFactor(context: IActionContext): Promise<number> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    return source.source.getFilterFactor(context);
  }

  public queryBindings(
    operation: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): BindingsStream {
    const direct = this.getDirectSource(context);
    if (direct) {
      return direct.state.source.queryBindings(operation, direct.context, options);
    }

    // Initialize the sources state on first call
    if (this.sourcesState.size === 0) {
      this.getSourceCached(this.firstLink, {}, context)
        .catch(error => it.destroy(error));
    }
    this.probeDirectSource(context);

    const it: MediatedLinkedRdfSourcesAsyncRdfIterator = new MediatedLinkedRdfSourcesAsyncRdfIterator(
      operation,
      options,
      context,
      this.firstLink,
      this.maxIterators,
      (link, handledDatasets) => this.getSourceCached(link, handledDatasets, context),
      this.mediators.mediatorMetadataAccumulate,
      this.mediators.mediatorRdfResolveHypermediaLinks,
      this.mediators.mediatorRdfResolveHypermediaLinksQueue,
    );

    return it;
  }

  public canContainBlankNodes(): boolean {
    return this.directSourceState?.source.canContainBlankNodes?.() !== false;
  }

  public queryBindingsSynchronous(operation: Algebra.Operation, context: IActionContext): Bindings[] | undefined {
    const direct = this.getDirectSource(context);
    if (!direct) {
      this.probeDirectSource(context);
      return undefined;
    }
    return direct.state.source.queryBindingsSynchronous?.(operation, direct.context);
  }

  public queryBindingsBatch(
    operations: Algebra.Operation[],
    context: IActionContext,
  ): Bindings[][] | Promise<Bindings[][]> | undefined {
    const direct = this.getDirectSource(context);
    if (!direct) {
      this.probeDirectSource(context);
      return undefined;
    }
    return direct.state.source.queryBindingsBatch?.(operations, direct.context);
  }

  /**
   * Check, once per query, if its operations can be delegated directly to the first source.
   * @param context The action context.
   * @return The state of the first source for the query of the given context.
   */
  protected probeDirectSource(context: IActionContext): IQuerySourceState {
    const queryState = this.getQuerySourceState(this.firstLink, {}, context);
    queryState.probe ??= (async() => {
      try {
        const sourceState = await queryState.state;
        if (await this.canDelegateTo(sourceState, context)) {
          queryState.direct = sourceState;
          this.directSourceState = sourceState;
        }
      } catch {
        // Sources that fail are handled by the regular path
      }
    })();
    return queryState;
  }

  /**
   * Check if operations can be delegated directly to the given source.
   * This is the case if no links can be followed from it.
   * @param sourceState The state of a source.
   * @param context The action context.
   */
  protected async canDelegateTo(sourceState: ISourceState, context: IActionContext): Promise<boolean> {
    const metadata: Record<string, any> = sourceState.metadata;
    if (('cardinality' in metadata && !QuerySourceHypermedia.isDefaultGraphCardinality(metadata)) ||
      'pageSize' in metadata) {
      return false;
    }
    sourceState.hasSourceLinks ??= this.mediators.mediatorRdfResolveHypermediaLinks.mediate({ context, metadata })
      .then(({ links }) => links.length > 0, () => false);
    return !await sourceState.hasSourceLinks;
  }

  /**
   * Check if the cardinality in the given metadata is that of the default graph of the source,
   * such as the size of a SPARQL endpoint in its service description.
   * @param metadata The metadata of a source.
   */
  public static isDefaultGraphCardinality(metadata: Record<string, any>): boolean {
    return metadata.cardinality?.dataset !== undefined && metadata.cardinality.dataset === metadata.defaultGraph;
  }

  /**
   * The first source to delegate the operations of the query of the given context to, if it is known.
   * @param context The action context.
   * @return The state of the first source, and the context to query it with, which includes the context of its link.
   */
  protected getDirectSource(context: IActionContext): IDirectSource | undefined {
    if (this.directSource?.contextIn === context) {
      return this.directSource;
    }
    const state = this.querySourcesState.get(this.getQueryKey(this.firstLink, context))?.direct;
    if (!state) {
      return undefined;
    }
    const linkContext = state.link.context;
    this.directSource = { contextIn: context, context: linkContext ? context.merge(linkContext) : context, state };
    return this.directSource;
  }

  public queryQuads(operation: Algebra.Operation, context: IActionContext): AsyncIterator<RDF.Quad> {
    return new TransformIterator(async() => {
      const source = await this.getSourceCached(this.firstLink, {}, context);
      return source.source.queryQuads(operation, context);
    }, { autoStart: false });
  }

  public async queryBoolean(operation: Algebra.Ask, context: IActionContext): Promise<boolean> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    return await source.source.queryBoolean(operation, context);
  }

  public async queryVoid(operation: Algebra.Operation, context: IActionContext): Promise<void> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    return await source.source.queryVoid(operation, context);
  }

  /**
   * Resolve a source for the given URL.
   * @param link A source link.
   * @param handledDatasets A hash of dataset identifiers that have already been handled.
   * @param context The action context.
   */
  public async getSource(
    link: ILink,
    handledDatasets: Record<string, boolean>,
    context: IActionContext,
  ): Promise<ISourceState> {
    const { source, metadata, cachePolicy } = await this.mediators.mediatorQuerySourceDereferenceLink.mediate({
      link,
      handledDatasets,
      context,
    });

    return { link, source, metadata, handledDatasets, cachePolicy };
  }

  /**
   * Resolve a source for the given URL.
   * This will first try to retrieve the source from cache.
   * Within one query, the same URL always resolves to the same source.
   * @param link A source ILink.
   * @param handledDatasets A hash of dataset identifiers that have already been handled.
   * @param context The action context.
   */
  public getSourceCached(
    link: ILink,
    handledDatasets: Record<string, boolean>,
    context: IActionContext,
  ): Promise<ISourceState> {
    return this.getQuerySourceState(link, handledDatasets, context).state;
  }

  /**
   * The key of a URL within the query of the given context.
   * @param link A source ILink.
   * @param context The action context.
   */
  protected getQueryKey(link: ILink, context: IActionContext): string {
    return `${context.get(KeysInitQuery.queryTimestampHighResolution)} ${link.url}`;
  }

  /**
   * Resolve the state of a source for the query of the given context.
   * @param link A source ILink.
   * @param handledDatasets A hash of dataset identifiers that have already been handled.
   * @param context The action context.
   */
  protected getQuerySourceState(
    link: ILink,
    handledDatasets: Record<string, boolean>,
    context: IActionContext,
  ): IQuerySourceState {
    const key = this.getQueryKey(link, context);
    let queryState = this.querySourcesState.get(key);
    if (!queryState) {
      const state = this.getSourceShared(link, handledDatasets, context);
      const newQueryState: IQuerySourceState = { state };
      state.catch(() => {
        if (this.querySourcesState.get(key) === newQueryState) {
          this.querySourcesState.delete(key);
        }
      });
      this.querySourcesState.set(key, newQueryState);
      queryState = newQueryState;
    }
    return queryState;
  }

  /**
   * Resolve a source for the given URL from the cache that is shared across queries, if its cache policy allows it.
   * @param link A source ILink.
   * @param handledDatasets A hash of dataset identifiers that have already been handled.
   * @param context The action context.
   */
  protected getSourceShared(
    link: ILink,
    handledDatasets: Record<string, boolean>,
    context: IActionContext,
  ): Promise<ISourceState> {
    const source = this.sourcesState.get(link.url);
    if (source) {
      return (async() => {
        // Check if cache policy is still valid
        const sourceMaterialized = await source;
        if (sourceMaterialized.cachePolicy &&
          !await sourceMaterialized.cachePolicy?.satisfiesWithoutRevalidation({ link, context })) {
          // If it's not valid, delete cache entry, and re-fetch immediately
          // LIMITATION: we're not sending re-validation requests. So if the server sends a 304, we will perform a new
          // request and re-index the source. If an HTTP-level cache is active, the actual HTTP request will not be
          // sent, so only local re-indexing will happen, which is negligible in most cases.
          this.sourcesState.delete(link.url);
          return this.getSourceShared(link, handledDatasets, context);
        }
        return sourceMaterialized;
      })();
    }
    const sourcePromise = this.getSource(link, handledDatasets, context);
    this.sourcesState.set(link.url, sourcePromise);
    // Remove failed sources from the cache, so that later calls can retry them.
    // Without this, a source that (for example) did not exist yet at the time of the first request
    // would remain unavailable for the lifetime of this query source.
    sourcePromise.catch(() => {
      if (this.sourcesState.get(link.url) === sourcePromise) {
        this.sourcesState.delete(link.url);
      }
    });
    return sourcePromise;
  }

  public toString(): string {
    return `QuerySourceHypermedia(${this.firstLink.url})`;
  }
}

/**
 * The state of a source within one query.
 */
export interface IQuerySourceState {
  state: Promise<ISourceState>;
  /**
   * The check if operations can be delegated directly to this source.
   */
  probe?: Promise<void>;
  /**
   * The state, once it is known that operations can be delegated directly to it.
   */
  direct?: ISourceState;
}

/**
 * A source that operations of a query are delegated to directly.
 */
export interface IDirectSource {
  contextIn: IActionContext;
  /**
   * The context to query the source with.
   */
  context: IActionContext;
  state: ISourceState;
}

export interface IMediatorArgs {
  mediatorMetadataAccumulate: MediatorRdfMetadataAccumulate;
  mediatorQuerySourceDereferenceLink: MediatorQuerySourceDereferenceLink;
  mediatorRdfResolveHypermediaLinks: MediatorRdfResolveHypermediaLinks;
  mediatorRdfResolveHypermediaLinksQueue: MediatorRdfResolveHypermediaLinksQueue;
}
