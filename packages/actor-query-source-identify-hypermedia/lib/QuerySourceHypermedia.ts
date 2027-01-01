import type { MediatorQuerySourceDereferenceLink } from '@comunica/bus-query-source-dereference-link';
import type { MediatorRdfMetadataAccumulate } from '@comunica/bus-rdf-metadata-accumulate';
import type { MediatorRdfResolveHypermediaLinks } from '@comunica/bus-rdf-resolve-hypermedia-links';
import type { MediatorRdfResolveHypermediaLinksQueue } from '@comunica/bus-rdf-resolve-hypermedia-links-queue';
import { KeysQuerySourceIdentify } from '@comunica/context-entries';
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
import { removeShapeFlag } from '@comunica/utils-query-operation';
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
   * A cache for source URLs to source states, shared by all queries over this source.
   */
  public sourcesState: LRUCache<string, Promise<ISourceState>>;

  private readonly cacheSize: number;
  private readonly maxIterators: number;

  /**
   * The view for contexts without per-query source states, shared by all of them.
   */
  private readonly sharedView: IQueryView = { sourcesState: undefined };
  /**
   * The state of the first source after its latest probe, if operations can be delegated to it.
   */
  private lastDirectSourceState: ISourceState | undefined;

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
  }

  /**
   * What the query execution of the given context has seen of this source.
   * This source can be shared by concurrent queries,
   * which may each fetch a document again if its cache policy does not let them reuse it.
   * A query must still see a single state per document,
   * as the blank nodes of two fetches of the same document differ.
   * @param context The action context.
   */
  protected getQueryView(context: IActionContext): IQueryView {
    const querySourceStates = context.get(KeysQuerySourceIdentify.querySourceStates);
    if (!querySourceStates) {
      return this.sharedView;
    }
    let view = <IQueryView | undefined> querySourceStates.get(this);
    if (!view) {
      view = { sourcesState: new LRUCache<string, Promise<ISourceState>>({ max: this.cacheSize }) };
      querySourceStates.set(this, view);
    }
    return view;
  }

  /**
   * The context to pass to sources and mediators, without the source states of this query.
   * Source states are shared by queries, and may keep the contexts they were given beyond their query.
   * @param view The view of the query execution.
   * @param context The action context.
   */
  protected getSourceContext(view: IQueryView, context: IActionContext): IActionContext {
    if (!view.sourcesState) {
      return context;
    }
    if (view.sourceContextIn !== context) {
      view.sourceContextIn = context;
      view.sourceContextOut = context.delete(KeysQuerySourceIdentify.querySourceStates);
    }
    return view.sourceContextOut!;
  }

  public async getSelectorShape(context: IActionContext): Promise<FragmentSelectorShape> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    const shape = await source.source.getSelectorShape(this.getSourceContext(this.getQueryView(context), context));
    return await this.hasDirectSourceState(source, context) ? shape : removeShapeFlag(shape, 'synchronous');
  }

  /**
   * Check if operations can be delegated directly to the first source.
   * @param sourceState The current state of the first source.
   * @param context The action context.
   */
  protected async hasDirectSourceState(sourceState: ISourceState, context: IActionContext): Promise<boolean> {
    const view = this.getQueryView(context);
    // A first source that was fetched again, e.g. because its cache policy expired, is probed again.
    if (view.directSourceProbe && await view.directSourceProbe !== sourceState) {
      view.directSourceState = undefined;
      view.directSourceProbe = undefined;
    }
    this.probeDirectSource(view, context);
    await view.directSourceProbe;
    return view.directSourceState !== undefined;
  }

  public async getFilterFactor(context: IActionContext): Promise<number> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    return source.source.getFilterFactor(this.getSourceContext(this.getQueryView(context), context));
  }

  public queryBindings(
    operation: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): BindingsStream {
    const view = this.getQueryView(context);
    const sourceContext = this.getSourceContext(view, context);
    if (view.directSourceState) {
      return view.directSourceState.source
        .queryBindings(operation, this.getDirectContext(view, sourceContext), options);
    }

    // Initialize the sources state on first call
    if (this.sourcesState.size === 0) {
      this.getSourceCached(this.firstLink, {}, context)
        .catch(error => it.destroy(error));
    }
    this.probeDirectSource(view, context);

    const it: MediatedLinkedRdfSourcesAsyncRdfIterator = new MediatedLinkedRdfSourcesAsyncRdfIterator(
      operation,
      options,
      sourceContext,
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
    return this.lastDirectSourceState?.source.canContainBlankNodes?.() !== false;
  }

  public queryBindingsSynchronous(operation: Algebra.Operation, context: IActionContext): Bindings[] | undefined {
    const view = this.getQueryView(context);
    if (!view.directSourceState) {
      this.probeDirectSource(view, context);
      return undefined;
    }
    return view.directSourceState.source
      .queryBindingsSynchronous?.(operation, this.getDirectContext(view, this.getSourceContext(view, context)));
  }

  /**
   * Check, once per query view, if operations can be delegated directly to the first source.
   * Its promise resolves to the probed state of the first source, if it could be fetched.
   * @param view The view of the query execution.
   * @param context The action context.
   */
  protected probeDirectSource(view: IQueryView, context: IActionContext): void {
    view.directSourceProbe ??= (async() => {
      try {
        const sourceState = await this.getSourceCached(this.firstLink, {}, context);
        if (await this.canDelegateTo(sourceState, this.getSourceContext(view, context))) {
          view.directSourceState = sourceState;
        }
        this.lastDirectSourceState = view.directSourceState;
        return sourceState;
      } catch {
        // Sources that fail are handled by the regular path
      }
    })();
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
   * The context for querying the direct source, which includes the context of its link.
   * @param view The view of the query execution.
   * @param context The action context.
   */
  protected getDirectContext(view: IQueryView, context: IActionContext): IActionContext {
    const linkContext = view.directSourceState!.link.context;
    if (!linkContext) {
      return context;
    }
    if (view.directContextIn !== context) {
      view.directContextIn = context;
      view.directContextOut = context.merge(linkContext);
    }
    return view.directContextOut!;
  }

  public queryQuads(operation: Algebra.Operation, context: IActionContext): AsyncIterator<RDF.Quad> {
    return new TransformIterator(async() => {
      const source = await this.getSourceCached(this.firstLink, {}, context);
      return source.source.queryQuads(operation, this.getSourceContext(this.getQueryView(context), context));
    }, { autoStart: false });
  }

  public async queryBoolean(operation: Algebra.Ask, context: IActionContext): Promise<boolean> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    return await source.source.queryBoolean(operation, this.getSourceContext(this.getQueryView(context), context));
  }

  public async queryVoid(operation: Algebra.Operation, context: IActionContext): Promise<void> {
    const source = await this.getSourceCached(this.firstLink, {}, context);
    return await source.source.queryVoid(operation, this.getSourceContext(this.getQueryView(context), context));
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
    // Source states are shared by queries, so they must not keep the source states of this query alive.
    const { source, metadata, cachePolicy } = await this.mediators.mediatorQuerySourceDereferenceLink.mediate({
      link,
      handledDatasets,
      context: context.delete(KeysQuerySourceIdentify.querySourceStates),
    });

    return { link, source, metadata, handledDatasets, cachePolicy };
  }

  /**
   * Resolve a source for the given URL.
   * Within one query execution, this always resolves to the same source state for the same URL.
   * Otherwise, it will first try to retrieve the source from the cache shared by all queries.
   * @param link A source ILink.
   * @param handledDatasets A hash of dataset identifiers that have already been handled.
   * @param context The action context.
   */
  public getSourceCached(
    link: ILink,
    handledDatasets: Record<string, boolean>,
    context: IActionContext,
  ): Promise<ISourceState> {
    const querySourcesState = this.getQueryView(context).sourcesState;
    if (!querySourcesState) {
      return this.getSourceCachedShared(link, handledDatasets, context);
    }
    return querySourcesState.get(link.url) ?? QuerySourceHypermedia
      .cacheUnlessFailed(querySourcesState, link.url, this.getSourceCachedShared(link, handledDatasets, context));
  }

  /**
   * Resolve a source for the given URL from the cache shared by all queries,
   * or fetch it if it is not cached or if its cache policy does not allow it to be reused.
   * @param link A source ILink.
   * @param handledDatasets A hash of dataset identifiers that have already been handled.
   * @param context The action context.
   */
  protected getSourceCachedShared(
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
          return this.getSourceCachedShared(link, handledDatasets, context);
        }
        return sourceMaterialized;
      })();
    }
    return QuerySourceHypermedia
      .cacheUnlessFailed(this.sourcesState, link.url, this.getSource(link, handledDatasets, context));
  }

  /**
   * Cache a source, and remove it from the cache again if it fails, so that later calls can retry it.
   * Without this, a source that (for example) did not exist yet at the time of the first request
   * would remain unavailable for the lifetime of the cache.
   * @param cache A cache of source states by URL.
   * @param url The URL of the source.
   * @param sourcePromise The source state.
   */
  protected static cacheUnlessFailed(
    cache: LRUCache<string, Promise<ISourceState>>,
    url: string,
    sourcePromise: Promise<ISourceState>,
  ): Promise<ISourceState> {
    cache.set(url, sourcePromise);
    sourcePromise.catch(() => {
      if (cache.get(url) === sourcePromise) {
        cache.delete(url);
      }
    });
    return sourcePromise;
  }

  public toString(): string {
    return `QuerySourceHypermedia(${this.firstLink.url})`;
  }
}

/**
 * What one query execution has seen of a hypermedia source.
 */
export interface IQueryView {
  /**
   * The source states the query already used, by URL.
   * Undefined for contexts without per-query source states.
   */
  sourcesState: LRUCache<string, Promise<ISourceState>> | undefined;
  /**
   * The state of the first source, once it is known that no links can be followed from it.
   * Operations are then delegated to that source directly.
   */
  directSourceState?: ISourceState;
  directSourceProbe?: Promise<ISourceState | undefined>;
  directContextIn?: IActionContext;
  directContextOut?: IActionContext;
  sourceContextIn?: IActionContext;
  sourceContextOut?: IActionContext;
}

export interface IMediatorArgs {
  mediatorMetadataAccumulate: MediatorRdfMetadataAccumulate;
  mediatorQuerySourceDereferenceLink: MediatorQuerySourceDereferenceLink;
  mediatorRdfResolveHypermediaLinks: MediatorRdfResolveHypermediaLinks;
  mediatorRdfResolveHypermediaLinksQueue: MediatorRdfResolveHypermediaLinksQueue;
}
