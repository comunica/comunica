// eslint-disable-next-line import/no-nodejs-modules
import type { EventEmitter } from 'node:events';
import { filterMatchingQuotedQuads, getVariables, quadsToBindings } from '@comunica/bus-query-source-identify';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type {
  Bindings,
  BindingsStream,
  ComunicaDataFactory,
  FragmentSelectorShape,
  IActionContext,
  IQuerySource,
  IQueryBindingsOptions,
  MetadataBindings,
  MetadataVariable,
  QuerySourceReference,
} from '@comunica/types';
import {
  Algebra,
  AlgebraFactory,
  algebraUtils,
  inScopeVariables,
  isKnownOperation,
  TypesComunica,
} from '@comunica/utils-algebra';
import type { BindingsFactory } from '@comunica/utils-bindings-factory';
import { SeekableMappingIterator } from '@comunica/utils-iterator';
import { MetadataValidationState, onFirstMetadataRequest } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator, AsyncIterator, MultiTransformIterator, wrap as wrapAsyncIterator } from 'asynciterator';
import { termsToUniqueKey } from 'rdf-string';
import type { QuadTermName } from 'rdf-terms';
import {
  filterTermsNested,
  mapTermsNested,
  QUAD_TERM_NAMES,
  someTerms,
  someTermsNested,
  uniqTerms,
} from 'rdf-terms';
import type { IRdfJsBindingsOptions, IRdfJsSourceExtended } from './IRdfJsSourceExtended';

/**
 * A bindings scan knows the order of results, and can skip ahead within it.
 * `rdf-stores` produces one of these for a store whose indexes have been ordered.
 */
interface IOrderedBindingsScan {
  resultOrder: QuadTermName[];
  seekTo?: (component: QuadTermName, term: RDF.Term) => void;
  /**
   * If set, the scan is not in the term order, but in an order of the source's own encoding of terms.
   */
  resultOrderComparator?: { scope: object; compare: (left: RDF.Term, right: RDF.Term) => number };
}

/**
 * Get the ordered scan of a stream.
 * @param stream A bindings stream returned by the `matchBindings` method of a source.
 */
function getOrderedScan(stream: EventEmitter & Partial<IOrderedBindingsScan>): IOrderedBindingsScan | undefined {
  if (!Array.isArray(stream.resultOrder)) {
    return undefined;
  }
  return {
    resultOrder: stream.resultOrder,
    seekTo: typeof stream.seekTo === 'function' ? stream.seekTo : undefined,
    resultOrderComparator: stream.resultOrderComparator,
  };
}

/**
 * Determine for every component the variable the pattern binds it to.
 * Components the pattern repeats are dropped, since a variable is only sorted on by its first occurrence.
 * @param resultOrder The components the scan varies over, in the order it produces them.
 * @param operation The pattern being matched.
 * @param unusedVariables The variables of the pattern that are not bound.
 */
function scanOrderToBindingsOrder(
  resultOrder: QuadTermName[],
  operation: Algebra.Pattern,
  unusedVariables: RDF.Variable[],
): [QuadTermName, RDF.Variable][] {
  const order: [QuadTermName, RDF.Variable][] = [];
  const seen = new Set<string>();
  for (const component of resultOrder) {
    const term = operation[component];
    if (term.termType !== 'Variable' || seen.has(term.value) ||
      unusedVariables.some(variable => variable.equals(term))) {
      // A scan only varies over variables, a repeated one adds nothing to the order,
      // and an unused one is not bound, so the bindings are not ordered on anything after it.
      break;
    }
    seen.add(term.value);
    order.push([ component, term ]);
  }
  return order;
}

export class QuerySourceRdfJs implements IQuerySource {
  protected readonly selectorShape: FragmentSelectorShape;
  public referenceValue: QuerySourceReference;
  protected readonly source: IRdfJsSourceExtended | RDF.DatasetCore;
  private readonly dataFactory: ComunicaDataFactory;
  private readonly bindingsFactory: BindingsFactory;
  private readonly dummyDefaultGraph: RDF.Variable;
  private readonly algebraFactory: AlgebraFactory;
  /**
   * If `matchBindings` of the source accepts offsets and limits.
   */
  private readonly offsetLimit: boolean;
  /**
   * Cardinalities of patterns that have already been counted during a query execution.
   * Keyed on the query execution scope from the context, so that entries are dropped as soon as that
   * execution is garbage-collected, and are never reused across query executions.
   */
  private readonly cardinalityCache = new WeakMap<object, Map<string, RDF.QueryResultCardinality>>();

  public constructor(
    source: RDF.Source | RDF.DatasetCore,
    dataFactory: ComunicaDataFactory,
    bindingsFactory: BindingsFactory,
  ) {
    this.source = source;
    this.referenceValue = source;
    this.dataFactory = dataFactory;
    this.bindingsFactory = bindingsFactory;
    this.algebraFactory = new AlgebraFactory(<RDF.DataFactory> this.dataFactory);
    this.offsetLimit = Boolean('features' in this.source && this.source.features?.offsetLimit &&
      'matchBindings' in this.source && this.source.matchBindings);
    let selectorShape: FragmentSelectorShape = {
      type: 'operation',
      operation: {
        operationType: 'pattern',
        pattern: this.algebraFactory.createPattern(
          this.dataFactory.variable('s'),
          this.dataFactory.variable('p'),
          this.dataFactory.variable('o'),
        ),
      },
      variablesOptional: [
        this.dataFactory.variable('s'),
        this.dataFactory.variable('p'),
        this.dataFactory.variable('o'),
      ],
      ...'getBindings' in this.source && this.source.getBindings ? { synchronous: true } : {},
      ...'getBindingsBatch' in this.source && this.source.getBindingsBatch ? { batch: true } : {},
      ...'features' in this.source && this.source.features?.encodedTerms ? { encodedTerms: true } : {},
    };
    const additionalShapes: FragmentSelectorShape[] = [];
    if ('features' in this.source && this.source.features?.indexNodes) {
      additionalShapes.push({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: TypesComunica.NODES,
        },
      });
    }
    if ('features' in this.source && this.source.features?.indexDistinctTerms) {
      additionalShapes.push({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: TypesComunica.DISTINCT_TERMS,
        },
      });
    }
    if (this.offsetLimit) {
      // The source skips to the offset of a slice of a pattern itself
      additionalShapes.push({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.SLICE,
        },
        children: [ selectorShape ],
      });
    }
    if ('features' in this.source && this.source.features?.bgp) {
      // Joins of operations of this shape, of which joins of patterns are evaluated by the source at once
      additionalShapes.push({
        type: 'operation',
        operation: {
          operationType: 'type',
          type: Algebra.Types.JOIN,
        },
      });
    }
    if (additionalShapes.length > 0) {
      selectorShape = {
        type: 'disjunction',
        children: [
          selectorShape,
          ...additionalShapes,
        ],
      };
    }
    this.selectorShape = selectorShape;
    this.dummyDefaultGraph = this.dataFactory.variable('__comunica:defaultGraph');
  }

  public static nullifyVariables(term: RDF.Term | undefined, quotedTripleFiltering: boolean): RDF.Term | undefined {
    return !term || term.termType === 'Variable' || (!quotedTripleFiltering &&
      term.termType === 'Quad' && someTermsNested(term, value => value.termType === 'Variable')) ?
      undefined :
      term;
  }

  public static hasDuplicateVariables(pattern: RDF.BaseQuad): boolean {
    const variables = filterTermsNested(pattern, term => term.termType === 'Variable');
    return variables.length > 1 && uniqTerms(variables).length < variables.length;
  }

  public async getSelectorShape(): Promise<FragmentSelectorShape> {
    return this.selectorShape;
  }

  public async getFilterFactor(): Promise<number> {
    return 0;
  }

  public queryBindings(
    operation: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): BindingsStream {
    if (isKnownOperation(operation, TypesComunica.NODES) &&
      'matchNodes' in this.source && this.source.matchNodes) {
      const rawStream = this.source.matchNodes(operation.graph);
      const isGraphVariable = operation.graph.termType === 'Variable';
      const it: AsyncIterator<[ RDF.Term, RDF.Term ]> = rawStream instanceof AsyncIterator ?
        rawStream :
        wrapAsyncIterator<[ RDF.Term, RDF.Term ]>(rawStream, { autoStart: false });
      const bs = it.map<RDF.Bindings>(tuple => this.bindingsFactory.bindings([
        ...(isGraphVariable ? [ <[RDF.Variable, RDF.Term]> [ <RDF.Variable> operation.graph, tuple[0] ] ] : []),
        [ operation.variable, tuple[1] ],
      ]));
      bs.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality: {
          type: 'exact',
          value: this.source.countNodes!(operation.graph),
        },
        // Force requestTime to zero, since this will be free for future calls, as we're fully indexed at this stage.
        requestTime: 0,
        variables: [
          ...(isGraphVariable ? [{ variable: operation.graph, canBeUndef: false }] : []),
          { variable: operation.variable, canBeUndef: false },
        ],
      });
      return bs;
    }

    if (isKnownOperation(operation, TypesComunica.DISTINCT_TERMS) &&
      'matchDistinctTerms' in this.source && this.source.matchDistinctTerms) {
      // Convert the terms mapping to an array of QuadTermName in the order of variables
      const termNames: any[] = operation.variables.map(variable => operation.terms[variable.value]);
      // Same graph semantics as patterns
      const unionDefaultGraph = Boolean(context.get(KeysQueryOperation.unionDefaultGraph));
      const filters = operation.filters ?
        QUAD_TERM_NAMES.map((name) => {
          const term = operation.filters![name];
          return unionDefaultGraph && term?.termType === 'DefaultGraph' ? undefined : term;
        }) :
        undefined;

      const rawStream = this.source.matchDistinctTerms(termNames, filters);
      let it: AsyncIterator<RDF.Term[]> = rawStream instanceof AsyncIterator ?
        rawStream :
        wrapAsyncIterator<RDF.Term[]>(rawStream, { autoStart: false });
      const graphIndex = termNames.indexOf('graph');
      const onlyNamedGraphs = graphIndex >= 0 && !unionDefaultGraph;
      if (onlyNamedGraphs) {
        it = it.filter(terms => terms[graphIndex].termType !== 'DefaultGraph');
      }
      const bs = it.map<RDF.Bindings>(terms => this.bindingsFactory.bindings(
        operation.variables.map((variable, index) => [ variable, terms[index] ]),
      ));
      bs.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality: {
          type: onlyNamedGraphs ? 'estimate' : 'exact',
          value: this.source.countDistinctTerms!(termNames, filters),
        },
        // Force requestTime to zero, since this will be free for future calls, as we're fully indexed at this stage.
        requestTime: 0,
        variables: operation.variables.map(variable => ({ variable, canBeUndef: false })),
      });
      return bs;
    }

    if (isKnownOperation(operation, Algebra.Types.SLICE)) {
      // Slices are only accepted for sources that skip to offsets themselves
      if (!this.offsetLimit) {
        throw new Error('Attempted to pass slice operation to QuerySourceRdfJs without offsetLimit support');
      }
      if (isKnownOperation(operation.input, Algebra.Types.PATTERN)) {
        return this.queryPattern(operation.input, context, operation, options);
      }
      // Slices of the other operations that this source accepts are applied to their bindings
      return QuerySourceRdfJs.sliceBindings(this.queryBindings(operation.input, context), operation);
    }

    if (isKnownOperation(operation, Algebra.Types.JOIN)) {
      return this.queryJoin(operation, context);
    }

    if (!isKnownOperation(operation, Algebra.Types.PATTERN)) {
      throw new Error(`Attempted to pass non-pattern operation '${operation.type}' to QuerySourceRdfJs`);
    }
    return this.queryPattern(operation, context, undefined, options);
  }

  /**
   * Determine the bindings of a pattern.
   * @param operation A quad pattern.
   * @param context The action context.
   * @param slice A slice of the bindings, only given if the source accepts offsets and limits.
   */
  protected queryPattern(
    operation: Algebra.Pattern,
    context: IActionContext,
    slice?: Algebra.Slice,
    options?: IQueryBindingsOptions,
  ): BindingsStream {
    // Check if we're running in union default graph mode
    const unionDefaultGraph = Boolean(context.get(KeysQueryOperation.unionDefaultGraph));
    const pattern = this.toUnionDefaultGraph(operation, unionDefaultGraph);

    // Get bindings directly if the source allows it
    // This will be more efficient, as it avoids the intermediary quads translation and representation.
    if ('matchBindings' in this.source && this.source.matchBindings) {
      const unusedVariables = this.getUnusedVariables(operation);
      // The source can only skip bindings that are not filtered out afterwards, see below
      const sourceSlice = operation.graph.termType !== 'Variable' || unionDefaultGraph ? slice : undefined;
      const rawStream = this.source.matchBindings(
        this.bindingsFactory,
        pattern.subject,
        pattern.predicate,
        pattern.object,
        pattern.graph,
        ...QuerySourceRdfJs.bindingsOptions(unusedVariables, sourceSlice, this.encodedTerms(options)),
      );
      let it: AsyncIterator<RDF.Bindings> = rawStream instanceof AsyncIterator ?
        rawStream :
        wrapAsyncIterator<RDF.Bindings>(rawStream, { autoStart: false });

      // Check if non-default-graph triples need to be filtered out.
      // SPARQL query semantics allow graph variables to only match with named graphs, excluding the default graph
      // But this is not the case when using union default graph semantics
      let forceEstimateCardinality = false;
      if (operation.graph.termType === 'Variable' && !unionDefaultGraph) {
        forceEstimateCardinality = true;
        const variable = operation.graph;
        it = it.filter(bindings => bindings.get(variable)!.termType !== 'DefaultGraph');
      }

      // Remove bindings to the dummy __comunica:defaultGraph variable if needed
      if (pattern.graph.equals(this.dummyDefaultGraph)) {
        it = it.map(bindings => bindings.delete(this.dummyDefaultGraph));
      }

      // If the stream has a `seekTo` method with a valid order, we make our iterator seekable.
      // Sources do not order bindings that they skip and limit.
      const scan = it === rawStream && !sourceSlice ? getOrderedScan(rawStream) : undefined;
      const order = scan ? scanOrderToBindingsOrder(scan.resultOrder, operation, unusedVariables) : [];
      const seekTo = order.length > 0 ? scan?.seekTo : undefined;
      if (seekTo) {
        // A scan can only skip ahead on one component, so seeks skip on the first one of the order.
        const [ component, variable ] = order[0];
        it = new SeekableMappingIterator(it, bindings => bindings, (target) => {
          const term = target.get(variable);
          if (term) {
            seekTo(component, term);
          }
        });
      }

      // Determine metadata
      if (!it.getProperty('metadata')) {
        const variables = getVariables(operation)
          .filter(variable => !unusedVariables.some(unused => unused.equals(variable)))
          .map(variable => ({ variable, canBeUndef: false }));
        onFirstMetadataRequest(it, () => {
          this.setMetadata(it, pattern, context, forceEstimateCardinality, {
            variables,
            ...order.length > 0 && !scan?.resultOrderComparator && {
              termOrder: order.map(([ , variable ]) => ({ term: variable, direction: <const> 'asc' })),
              canSeek: Boolean(seekTo),
            },
            ...order.length > 0 && scan?.resultOrderComparator && {
              idOrder: {
                scope: scan.resultOrderComparator.scope,
                compare: scan.resultOrderComparator.compare,
                order: order.map(([ , variable ]) => ({ term: variable, direction: <const> 'asc' })),
              },
              canSeek: Boolean(seekTo),
            },
          }, sourceSlice).catch(error => it.destroy(error));
        });
      }

      return slice && !sourceSlice ? QuerySourceRdfJs.sliceBindings(it, slice) : it;
    }

    // Check if the source supports quoted triple filtering
    const quotedTripleFiltering = Boolean('features' in this.source && this.source.features?.quotedTripleFiltering);

    // Create an async iterator from the matched quad stream
    const rawStream = this.source.match(
      QuerySourceRdfJs.nullifyVariables(pattern.subject, quotedTripleFiltering),
      QuerySourceRdfJs.nullifyVariables(pattern.predicate, quotedTripleFiltering),
      QuerySourceRdfJs.nullifyVariables(pattern.object, quotedTripleFiltering),
      QuerySourceRdfJs.nullifyVariables(pattern.graph, quotedTripleFiltering),
    );
    let it: AsyncIterator<RDF.Quad> = rawStream instanceof AsyncIterator ?
      rawStream :
      wrapAsyncIterator<RDF.Quad>(rawStream, { autoStart: false });

    // Perform post-match-filtering if the source does not support quoted triple filtering.
    if (!quotedTripleFiltering) {
      it = filterMatchingQuotedQuads(pattern, it);
    }

    // Determine metadata
    if (!it.getProperty('metadata')) {
      this.setMetadata(it, pattern, context)
        .catch(error => it.destroy(error));
    }

    return quadsToBindings(
      it,
      operation,
      this.dataFactory,
      this.bindingsFactory,
      Boolean(context.get(KeysQueryOperation.unionDefaultGraph)),
    );
  }

  /**
   * Skip and limit bindings as the given slice does, and adjust their metadata accordingly.
   * @param it A bindings stream.
   * @param slice A slice of it.
   */
  public static sliceBindings(it: BindingsStream, slice: Algebra.Slice): BindingsStream {
    const sliced = it.transform<Bindings>({
      offset: slice.start,
      limit: slice.length ?? Number.POSITIVE_INFINITY,
      autoStart: false,
    });
    it.getProperty('metadata', (metadata: MetadataBindings) => {
      sliced.setProperty('metadata', QuerySourceRdfJs.sliceMetadata(metadata, slice));
    });
    return sliced;
  }

  /**
   * Determine the metadata of a slice of bindings with the given metadata.
   * @param metadata The metadata of bindings.
   * @param slice A slice of them.
   */
  public static sliceMetadata(metadata: MetadataBindings, slice: Algebra.Slice): MetadataBindings {
    // A slice keeps the order but can not seek, and can not take more distinct values than it has bindings
    const { canSeek: _canSeek, ...rest } = metadata;
    const count = QuerySourceRdfJs.sliceCount(metadata.cardinality.value, slice);
    return {
      ...rest,
      cardinality: { ...metadata.cardinality, value: count },
      variables: metadata.variables.map(({ distinctValues, ...variable }) => ({
        ...variable,
        ...distinctValues !== undefined && { distinctValues: Math.min(distinctValues, count) },
      })),
    };
  }

  /**
   * The number of items in a slice of the given number of items.
   * @param count A number of items.
   * @param slice A slice of them.
   */
  public static sliceCount(count: number, slice: Algebra.Slice): number {
    const skipped = Math.max(0, count - slice.start);
    return slice.length === undefined ? skipped : Math.min(skipped, slice.length);
  }

  /**
   * Evaluate a join of patterns, as a basic graph pattern by the source if it can,
   * and otherwise operation by operation, binding each to the solutions of the ones before it.
   * Operations other than patterns are evaluated first, and bind the basic graph pattern of the patterns.
   * @param operation A join of operations of this source, possibly nested.
   * @param context The action context.
   */
  protected queryJoin(operation: Algebra.Join, context: IActionContext): BindingsStream {
    const inputs = QuerySourceRdfJs.joinedOperations(operation);
    const patterns = inputs.filter(input => isKnownOperation(input, Algebra.Types.PATTERN));
    if (patterns.length < inputs.length) {
      return this.queryJoinNested([
        ...inputs.filter(input => !isKnownOperation(input, Algebra.Types.PATTERN)),
        ...patterns.length > 0 ? [ this.algebraFactory.createJoin(patterns, false) ] : [],
      ], context);
    }
    const source = <IRdfJsSourceExtended> this.source;
    const variables = QuerySourceRdfJs.getJoinVariables(operation, patterns);
    // The default graph of a source is only the union of its graphs if it has none
    const rawStream = context.get(KeysQueryOperation.unionDefaultGraph) ?
      undefined :
      source.matchBgp?.(patterns, variables);
    if (!rawStream) {
      return this.queryJoinNested(patterns, context);
    }
    const it: AsyncIterator<(RDF.Term | undefined)[]> = rawStream instanceof AsyncIterator ?
      rawStream :
      wrapAsyncIterator<(RDF.Term | undefined)[]>(rawStream, { autoStart: false });
    const bindings = it.map<RDF.Bindings>(row => this.bindingsFactory.bindings(variables
      .flatMap((variable, index) => row[index] ? [ <[RDF.Variable, RDF.Term]> [ variable, row[index] ] ] : [])));
    Promise.resolve(source.countBgp?.(patterns, variables) ?? Number.POSITIVE_INFINITY)
      .then(cardinality => bindings.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality: { type: 'estimate', value: cardinality },
        // The source decides how to evaluate the patterns, and fetches what it needs itself
        requestTime: 0,
        variables: variables.map(variable => ({ variable, canBeUndef: false })),
      }))
      .catch(error => bindings.destroy(error));
    return bindings;
  }

  /**
   * Evaluate operations one by one, binding the patterns among them to the solutions of the operations before.
   * @param operations Operations of this source to join.
   * @param context The action context.
   */
  protected queryJoinNested(operations: Algebra.Operation[], context: IActionContext): BindingsStream {
    const [ first, ...rest ] = operations;
    const firstBindings = this.queryBindings(first, context);
    if (rest.length === 0) {
      return firstBindings;
    }
    const bindings = new MultiTransformIterator<Bindings, Bindings>(firstBindings, {
      multiTransform: binding => this
        .queryJoinNested(rest.map(input => this.bindOperation(input, binding)), context)
        .map(other => binding.merge(other) ?? null),
      autoStart: false,
    });
    const variables = uniqTerms(operations.flatMap(input => inScopeVariables(input)))
      .map(variable => ({ variable, canBeUndef: false }));
    firstBindings.getProperty('metadata', (metadata: Record<string, any>) => bindings.setProperty('metadata', {
      state: new MetadataValidationState(),
      cardinality: { type: 'estimate', value: metadata.cardinality.value },
      requestTime: 0,
      variables,
    }));
    return bindings;
  }

  /**
   * Replace the variables of the patterns of an operation by the terms they are bound to.
   * Operations other than patterns and joins of patterns are left as they are.
   * @param operation An operation.
   * @param bindings Bindings.
   */
  protected bindOperation(operation: Algebra.Operation, bindings: Bindings): Algebra.Operation {
    if (isKnownOperation(operation, Algebra.Types.JOIN)) {
      return Object.assign(
        this.algebraFactory.createJoin(operation.input.map(input => this.bindOperation(input, bindings)), false),
        { metadata: operation.metadata },
      );
    }
    if (!isKnownOperation(operation, Algebra.Types.PATTERN)) {
      return operation;
    }
    const bind = (term: RDF.Term): RDF.Term => {
      if (term.termType === 'Variable') {
        return bindings.get(term) ?? term;
      }
      return term.termType === 'Quad' ? mapTermsNested(term, bind) : term;
    };
    return Object.assign(this.algebraFactory.createPattern(
      bind(operation.subject),
      bind(operation.predicate),
      bind(operation.object),
      bind(operation.graph),
    ), { metadata: operation.metadata });
  }

  /**
   * The operations of a join, with those of nested joins.
   * @param operation A join.
   */
  public static joinedOperations(operation: Algebra.Join): Algebra.Operation[] {
    return operation.input.flatMap(input => isKnownOperation(input, Algebra.Types.JOIN) ?
      QuerySourceRdfJs.joinedOperations(input) :
        [ input ]);
  }

  /**
   * The variables of a join of patterns that the query uses outside of it.
   * These are all variables if the join is not annotated with those that are only used within it.
   * @param operation A join.
   * @param patterns Its patterns.
   */
  public static getJoinVariables(operation: Algebra.Join, patterns: Algebra.Pattern[]): RDF.Variable[] {
    const unused = <string[] | undefined> operation.metadata?.unusedVariables ?? [];
    return uniqTerms(patterns.flatMap(pattern => getVariables(pattern)))
      .filter(variable => !unused.includes(variable.value));
  }

  /**
   * In union default graph mode, the pattern to match for a pattern over the default graph,
   * with a variable graph so that it also matches named graphs.
   * @param operation A quad pattern.
   * @param unionDefaultGraph If union default graph mode is enabled.
   * @return The given pattern, or a new one with a variable graph and the same metadata.
   */
  protected toUnionDefaultGraph(operation: Algebra.Pattern, unionDefaultGraph: boolean): Algebra.Pattern {
    if (unionDefaultGraph && operation.graph.termType === 'DefaultGraph') {
      const { subject, predicate, object } = operation;
      return algebraUtils.copyMetadata(
        this.algebraFactory.createPattern(subject, predicate, object, this.dummyDefaultGraph),
        operation,
      );
    }
    return operation;
  }

  /**
   * The variables of a pattern that the query does not use elsewhere, as annotated in its metadata,
   * if the source supports not binding them.
   * @param operation A pattern.
   */
  protected getUnusedVariables(operation: Algebra.Pattern): RDF.Variable[] {
    const names = <string[] | undefined> operation.metadata?.unusedVariables;
    if (!names || !('features' in this.source) || !this.source.features?.unusedVariables) {
      return [];
    }
    return [ operation.subject, operation.predicate, operation.object ]
      .filter((term): term is RDF.Variable => term.termType === 'Variable' && names.includes(term.value));
  }

  /**
   * The trailing arguments for producing bindings, which are omitted if there are no options.
   * @param unusedVariables The variables of the pattern that need not be bound.
   * @param slice A slice of the bindings, which the source skips to and limits itself.
   * @param encodedTerms If terms may be produced as encoded terms.
   */
  protected static bindingsOptions(
    unusedVariables: RDF.Variable[],
    slice: Algebra.Slice | undefined,
    encodedTerms: boolean,
  ): [ IRdfJsBindingsOptions ] | [] {
    const options: IRdfJsBindingsOptions = {
      ...unusedVariables.length > 0 && { unusedVariables },
      ...slice && { offset: slice.start, ...slice.length !== undefined && { limit: slice.length }},
      ...encodedTerms && { encodedTerms },
    };
    return Object.keys(options).length > 0 ? [ options ] : [];
  }

  /**
   * If encoded terms are requested and the source can produce them.
   */
  protected encodedTerms(options: IQueryBindingsOptions | undefined): boolean {
    const features = 'features' in this.source ? this.source.features : undefined;
    // Terms that decode once their values are read can be produced anywhere
    return Boolean(features?.encodedTerms && (Boolean(options?.encodedTerms) || features.lazyTerms));
  }

  public decodeTerms(terms: RDF.Term[]): Promise<void> | undefined {
    return 'decodeTerms' in this.source && this.source.decodeTerms ? this.source.decodeTerms(terms) : undefined;
  }

  public isEncodedTerm(term: RDF.Term): boolean {
    return 'isEncodedTerm' in this.source && Boolean(this.source.isEncodedTerm?.(term));
  }

  public canContainBlankNodes(): boolean {
    return !('hasBlankNodes' in this.source && this.source.hasBlankNodes === false);
  }

  public queryBindingsSynchronous(
    operation: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): Bindings[] | undefined {
    if (!isKnownOperation(operation, Algebra.Types.PATTERN) || !('getBindings' in this.source) ||
      !this.source.getBindings || QuerySourceRdfJs.hasQuotedVariables(operation)) {
      return undefined;
    }

    // Same graph semantics as queryBindings
    const unionDefaultGraph = Boolean(context.get(KeysQueryOperation.unionDefaultGraph));
    const graph = operation.graph.termType === 'DefaultGraph' && unionDefaultGraph ?
      this.dummyDefaultGraph :
      operation.graph;
    const bindings = this.source.getBindings(
      this.bindingsFactory,
      operation.subject,
      operation.predicate,
      operation.object,
      graph,
      ...QuerySourceRdfJs.bindingsOptions(this.getUnusedVariables(operation), undefined, this.encodedTerms(options)),
    );
    return this.applyGraphSemantics(bindings, graph, unionDefaultGraph);
  }

  protected applyGraphSemantics(bindings: Bindings[], graph: RDF.Term, unionDefaultGraph: boolean): Bindings[] {
    if (graph.termType === 'Variable') {
      if (unionDefaultGraph) {
        if (graph === this.dummyDefaultGraph) {
          return bindings.map(binding => binding.delete(this.dummyDefaultGraph));
        }
      } else {
        return bindings.filter(binding => binding.get(graph)!.termType !== 'DefaultGraph');
      }
    }
    return bindings;
  }

  public queryBindingsBatch(
    operations: Algebra.Operation[],
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): Bindings[][] | Promise<Bindings[][]> | undefined {
    if (!('getBindingsBatch' in this.source) || !this.source.getBindingsBatch || operations.some(operation =>
      !isKnownOperation(operation, Algebra.Types.PATTERN) || QuerySourceRdfJs.hasQuotedVariables(operation))) {
      return undefined;
    }
    const patterns = <Algebra.Pattern[]> operations;
    if (patterns.length === 0) {
      return [];
    }
    // Patterns are only looked up together if they have the same options
    const unusedVariables = patterns.map(pattern => this.getUnusedVariables(pattern));
    if (unusedVariables.some(variables => variables.length !== unusedVariables[0].length ||
      variables.some((variable, i) => !variable.equals(unusedVariables[0][i])))) {
      return undefined;
    }
    const unionDefaultGraph = Boolean(context.get(KeysQueryOperation.unionDefaultGraph));
    const graphs = patterns.map(pattern => pattern.graph.termType === 'DefaultGraph' && unionDefaultGraph ?
      this.dummyDefaultGraph :
      pattern.graph);
    const batches = this.source.getBindingsBatch(
      this.bindingsFactory,
      patterns.map((pattern, i) => [ pattern.subject, pattern.predicate, pattern.object, graphs[i] ]),
      ...QuerySourceRdfJs.bindingsOptions(unusedVariables[0], undefined, this.encodedTerms(options)),
    );
    const finish = (results: RDF.Bindings[][]): Bindings[][] => results
      .map((bindings, i) => this.applyGraphSemantics(bindings, graphs[i], unionDefaultGraph));
    return Array.isArray(batches) ? finish(batches) : batches.then(finish);
  }

  /**
   * Check if the given pattern contains quoted triples with variables,
   * which require post-filtering that sync lookups do not do.
   * @param operation A quad pattern.
   */
  public static hasQuotedVariables(operation: Algebra.Pattern): boolean {
    return operation.subject.termType === 'Quad' || operation.object.termType === 'Quad' ||
      operation.graph.termType === 'Quad';
  }

  /**
   * Check whether counting the given (already nullified) quad pattern is expensive enough to be worth caching.
   *
   * Patterns with at most one wildcard are answered by a direct index lookup, so counting them is cheap.
   * In bind joins those are the materialized patterns, which differ for every binding, so caching them
   * would only add lookup and storage cost.
   * Patterns with more wildcards require an index walk proportional to their cardinality, and are exactly
   * the patterns that a bind join re-evaluates unchanged once per binding.
   * @param terms The quad pattern terms, where undefined represents a wildcard.
   */
  public static isCardinalityCacheable(...terms: (RDF.Term | undefined)[]): boolean {
    let wildcards = 0;
    for (const term of terms) {
      if (!term) {
        wildcards++;
        if (wildcards >= 2) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Obtain the cardinality cache for the query execution that the given context belongs to.
   * Returns undefined if the context carries no query execution scope, in which case nothing is cached.
   * @param context The action context.
   */
  protected getCardinalityCache(context: IActionContext): Map<string, RDF.QueryResultCardinality> | undefined {
    const scope = context.get(KeysInitQuery.queryExecutionScope);
    if (!scope) {
      return undefined;
    }
    let cache = this.cardinalityCache.get(scope);
    if (!cache) {
      cache = new Map();
      this.cardinalityCache.set(scope, cache);
    }
    return cache;
  }

  /**
   * Determine how many distinct values the given variable of the given pattern takes.
   * Only counted when the source can answer it with an index lookup, and left undefined otherwise.
   * @param operation The pattern being evaluated.
   * @param variable A variable of that pattern.
   * @param cardinality The cardinality of that pattern.
   * @param quotedTripleFiltering If the source supports quoted triple filtering.
   */
  protected getDistinctValues(
    operation: Algebra.Pattern,
    variable: RDF.Variable,
    cardinality: number,
    quotedTripleFiltering: boolean,
  ): number | undefined {
    // Values of a variable that occurs multiple times are constrained by all of its positions at once
    let position: string | undefined;
    for (const name of QUAD_TERM_NAMES) {
      const term = operation[name];
      if (term.termType === 'Variable' && term.value === variable.value) {
        if (position !== undefined) {
          return undefined;
        }
        position = name;
      }
    }

    // With only one variable left, every quad of the pattern carries a different value for it
    if (getVariables(operation).length === 1) {
      return cardinality;
    }

    // Only objects are counted, and only by sources that index them per predicate,
    // as counting them otherwise iterates over all quads of the predicate
    if (position !== 'object' || !('features' in this.source) || !this.source.features?.indexDistinctObjectCounts ||
      !this.source.countDistinctTerms) {
      return undefined;
    }
    const predicate = QuerySourceRdfJs.nullifyVariables(operation.predicate, quotedTripleFiltering);
    const graph = QuerySourceRdfJs.nullifyVariables(operation.graph, quotedTripleFiltering);
    if (!predicate || !graph) {
      return undefined;
    }

    return this.source.countDistinctTerms(
      [ 'graph', 'predicate', 'object' ],
      [ undefined, predicate, undefined, graph ],
    );
  }

  /**
   * Determine a cardinality cache key for the given (already nullified) quad pattern terms.
   * Returns undefined for patterns that must not be cached, i.e. those containing quoted triples,
   * as those are matched structurally rather than by value.
   * @param terms The quad pattern terms, where undefined represents a wildcard.
   */
  public static getCardinalityCacheKey(...terms: (RDF.Term | undefined)[]): string | undefined {
    return terms.some(term => term?.termType === 'Quad') ? undefined : termsToUniqueKey(terms);
  }

  protected async setMetadata(
    it: AsyncIterator<any>,
    operation: Algebra.Pattern,
    context: IActionContext,
    forceEstimateCardinality = false,
    extraMetadata: Record<string, any> = {},
    slice?: Algebra.Slice,
  ): Promise<void> {
    // Check if the source supports quoted triple filtering
    const quotedTripleFiltering = Boolean('features' in this.source && this.source.features?.quotedTripleFiltering);

    // Check if we're running in union default graph mode
    operation = this.toUnionDefaultGraph(operation, Boolean(context.get(KeysQueryOperation.unionDefaultGraph)));

    let cardinality: RDF.QueryResultCardinality;
    const counter = (<IRdfJsSourceExtended> this.source).countQuadsCardinality ??
      (<IRdfJsSourceExtended> this.source).countQuads;
    if (counter) {
      // If the source provides a dedicated method for determining cardinality, use that.
      // Bind joins re-evaluate the same patterns once per binding, so identical counts are reused
      // within a query execution instead of being recomputed over the source.
      const subject = QuerySourceRdfJs.nullifyVariables(operation.subject, quotedTripleFiltering);
      const predicate = QuerySourceRdfJs.nullifyVariables(operation.predicate, quotedTripleFiltering);
      const object = QuerySourceRdfJs.nullifyVariables(operation.object, quotedTripleFiltering);
      const graph = QuerySourceRdfJs.nullifyVariables(operation.graph, quotedTripleFiltering);
      const cache = QuerySourceRdfJs.isCardinalityCacheable(subject, predicate, object, graph) ?
        this.getCardinalityCache(context) :
        undefined;
      const cacheKey = cache && QuerySourceRdfJs.getCardinalityCacheKey(subject, predicate, object, graph);
      const cached = cacheKey === undefined ? undefined : cache!.get(cacheKey);
      if (cached === undefined) {
        cardinality = await this.countQuads(subject, predicate, object, graph);
        if (cacheKey !== undefined) {
          cache!.set(cacheKey, cardinality);
        }
      } else {
        cardinality = cached;
      }
    } else {
      // Otherwise, fallback to a sub-optimal alternative where we just call match again to count the quads.
      // WARNING: we can NOT reuse the original data stream here,
      // because we may lose data elements due to things happening async.
      let i = 0;
      const value = await new Promise<number>((resolve, reject) => {
        let matches = this.source.match(
          QuerySourceRdfJs.nullifyVariables(operation.subject, quotedTripleFiltering),
          QuerySourceRdfJs.nullifyVariables(operation.predicate, quotedTripleFiltering),
          QuerySourceRdfJs.nullifyVariables(operation.object, quotedTripleFiltering),
          QuerySourceRdfJs.nullifyVariables(operation.graph, quotedTripleFiltering),
        );

        // If it's not a stream, turn it into one
        if (typeof (<any> matches).on !== 'function') {
          matches = <RDF.Stream>(new ArrayIterator(<RDF.DatasetCore> matches, { autoStart: false }));
        }

        (<RDF.Stream>matches).on('error', reject);
        (<RDF.Stream>matches).on('end', () => resolve(i));
        (<RDF.Stream>matches).on('data', () => {
          i++;
          if (it.destroyed) {
            (<any> matches).destroy?.();
            resolve(i);
          }
        });
      });
      cardinality = { type: 'exact', value };
    }

    // If `match` would require filtering afterwards, our count will be an over-estimate.
    const wouldRequirePostFiltering = (!quotedTripleFiltering &&
        someTerms(operation, term => term.termType === 'Quad')) ||
      QuerySourceRdfJs.hasDuplicateVariables(operation);

    // Annotate the variables with the number of distinct values they take, where the source can tell us
    const variables: MetadataVariable[] | undefined = extraMetadata.variables;
    if (variables) {
      extraMetadata = {
        ...extraMetadata,
        variables: variables.map((variable) => {
          const distinctValues = this
            .getDistinctValues(operation, variable.variable, cardinality.value, quotedTripleFiltering);
          return distinctValues === undefined ? variable : { ...variable, distinctValues };
        }),
      };
    }

    const metadata: Record<string, any> = {
      state: new MetadataValidationState(),
      cardinality: {
        type: wouldRequirePostFiltering || forceEstimateCardinality || cardinality.type === 'estimate' ?
          'estimate' :
          'exact',
        value: cardinality.value,
      },
      // Force requestTime to zero, since this will be free for future calls, as we're fully indexed at this stage.
      requestTime: 0,
      ...extraMetadata,
    };
    it.setProperty('metadata', slice ? QuerySourceRdfJs.sliceMetadata(<MetadataBindings> metadata, slice) : metadata);
  }

  /**
   * Count the quads matching the given pattern with the source, which must have `countQuadsCardinality`
   * or `countQuads`.
   * @param subject   An optional subject.
   * @param predicate An optional predicate.
   * @param object    An optional object.
   * @param graph     An optional graph.
   */
  protected async countQuads(
    subject?: RDF.Term,
    predicate?: RDF.Term,
    object?: RDF.Term,
    graph?: RDF.Term,
  ): Promise<RDF.QueryResultCardinality> {
    const source = <IRdfJsSourceExtended> this.source;
    if (source.countQuadsCardinality) {
      return source.countQuadsCardinality(subject, predicate, object, graph);
    }
    return { type: 'exact', value: await source.countQuads!(subject, predicate, object, graph) };
  }

  public queryQuads(
    operation: Algebra.Operation,
    _context: IActionContext,
  ): AsyncIterator<RDF.Quad> {
    if (isKnownOperation(operation, Algebra.Types.PATTERN)) {
      return wrapAsyncIterator<RDF.Quad>(
        this.source.match(operation.subject, operation.predicate, operation.object, operation.graph),
        { autoStart: false },
      );
    }
    throw new Error('queryQuads is not implemented in QuerySourceRdfJs');
  }

  public queryBoolean(
    _operation: Algebra.Ask,
    _context: IActionContext,
  ): Promise<boolean> {
    throw new Error('queryBoolean is not implemented in QuerySourceRdfJs');
  }

  public queryVoid(
    _operation: Algebra.Operation,
    _context: IActionContext,
  ): Promise<void> {
    throw new Error('queryVoid is not implemented in QuerySourceRdfJs');
  }

  public toString(): string {
    return `QuerySourceRdfJs(${this.source.constructor.name})`;
  }
}
