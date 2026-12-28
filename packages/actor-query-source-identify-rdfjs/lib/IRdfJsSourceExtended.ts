// eslint-disable-next-line import/no-nodejs-modules
import type { EventEmitter } from 'node:events';
import type * as RDF from '@rdfjs/types';
import type { QuadTermName } from 'rdf-terms';

/**
 * Options for producing bindings, which sources only receive if they declare the corresponding feature.
 */
export interface IRdfJsBindingsOptions {
  /**
   * Variables of the pattern of which their values must not be bound.
   * Only passed if the source declares the `unusedVariables` feature.
   */
  unusedVariables?: RDF.Variable[];
  /**
   * The number of bindings to skip.
   * Only passed if the source declares the `offsetLimit` feature.
   */
  offset?: number;
  /**
   * The maximum number of bindings to produce.
   * Only passed if the source declares the `offsetLimit` feature.
   */
  limit?: number;
  /**
   * If terms may be produced as encoded terms.
   * This should only be used if the source declares the `encodedTerms` feature.
   */
  encodedTerms?: boolean;
}

export interface IRdfJsSourceExtended extends RDF.Source {
  /**
   * If false, this source certainly contains no blank nodes.
   * If true or `undefined`, it may contain blank nodes.
   */
  hasBlankNodes?: boolean;
  /**
   * A record indicating supported features of this source.
   */
  features?: {
    /**
     * If true, this source supports passing quad patterns with quoted quad patterns in the `match` method.
     * If false (or if `features` is `undefined`), such quoted quad patterns can not be passed,
     * and must be replaced by `undefined` and filtered by the caller afterwards.
     */
    quotedTripleFiltering?: boolean;
    /**
     * If this is true, matchNodes and countNodes must be available.
     */
    indexNodes?: boolean;
    /**
     * If this is true, matchDistinctTerms and countDistinctTerms must be available.
     */
    indexDistinctTerms?: boolean;
    /**
     * If this is true, countDistinctTerms can cheaply count the distinct objects of a predicate in a graph,
     * Sources that would need to iterate over all quads of the predicate should not set this.
     */
    indexDistinctObjectCounts?: boolean;
    /**
     * If this is true, `matchBindings` accepts the `offset` and `limit` options.
     */
    offsetLimit?: boolean;
    /**
     * If this is true, `matchBindings` and `getBindings` accept the `unusedVariables` option,
     * and do not bind those variables.
     */
    unusedVariables?: boolean;
    /**
     * If this is true, `matchBindings`, `getBindings` and `getBindingsBatch` accept the `encodedTerms` option.
     */
    encodedTerms?: boolean;
    /**
     * If this is true, encoded terms are lazy: they decode themselves once their values are read.
     */
    lazyTerms?: boolean;
    /**
     * If this is true, `matchBgp` and `countBgp` must be available,
     * and joins of patterns are passed to them instead of their patterns separately.
     */
    bgp?: boolean;
  };

  /**
   * Decodes the given encoded terms of this source.
   * @return A promise if data had to be loaded, or undefined.
   */
  decodeTerms?: (terms: RDF.Term[]) => Promise<void> | undefined;

  /**
   * If the given term is an encoded term of this source.
   */
  isEncodedTerm?: (term: RDF.Term) => boolean;

  /**
   * Return the number of quads matching the given pattern.
   *
   * This count is taken to be exact, and may be used as the result of COUNT queries.
   * Sources of which counts may be estimates must implement `countQuadsCardinality` instead.
   *
   * @param subject   An optional subject.
   * @param predicate An optional predicate.
   * @param object    An optional object.
   * @param graph     An optional graph.
   */
  countQuads?: (
    subject?: RDF.Term,
    predicate?: RDF.Term,
    object?: RDF.Term,
    graph?: RDF.Term,
  ) => Promise<number> | number;

  /**
   * Return the number of quads matching the given pattern, and whether that number is exact or an estimate.
   * If available, this is used instead of `countQuads`.
   *
   * Exact counts may be used as the result of COUNT queries.
   * For estimates, the better the estimate, the better the query engine will be able to optimize the query.
   *
   * @param subject   An optional subject.
   * @param predicate An optional predicate.
   * @param object    An optional object.
   * @param graph     An optional graph.
   */
  countQuadsCardinality?: (
    subject?: RDF.Term,
    predicate?: RDF.Term,
    object?: RDF.Term,
    graph?: RDF.Term,
  ) => Promise<RDF.QueryResultCardinality> | RDF.QueryResultCardinality;

  /**
   * Returns a stream that produces all bindings matching the pattern.
   * @param bindingsFactory The factory that will be used to create bindings.
   * @param subject The subject, which can be a variable.
   * @param predicate The predicate, which can be a variable.
   * @param object The object, which can be a variable.
   * @param graph The graph, which can be a variable.
   * @param options Options, which are only passed if the source declares the corresponding feature.
   */
  matchBindings?: (
    bindingsFactory: RDF.BindingsFactory,
    subject: RDF.Term,
    predicate: RDF.Term,
    object: RDF.Term,
    graph: RDF.Term,
    options?: IRdfJsBindingsOptions,
  ) => EventEmitter;

  /**
   * Returns a stream that produces all nodes as terms in the given graph.
   * Nodes are all terms that are either a subject or object within the graph.
   *
   * This will only be used if `features.indexNodes` is true.
   */
  /**
   * Synchronously returns all bindings matching the given quad pattern.
   * @param bindingsFactory The factory that will be used to create bindings.
   * @param subject The subject, which can be a variable.
   * @param predicate The predicate, which can be a variable.
   * @param object The object, which can be a variable.
   * @param graph The graph, which can be a variable.
   * @param options Options, which are only passed if the source declares the corresponding feature.
   */
  getBindings?: (
    bindingsFactory: RDF.BindingsFactory,
    subject: RDF.Term,
    predicate: RDF.Term,
    object: RDF.Term,
    graph: RDF.Term,
    options?: IRdfJsBindingsOptions,
  ) => RDF.Bindings[];

  /**
   * Returns the batch of bindings matching the given quad patterns.
   * @param bindingsFactory The factory that will be used to create bindings.
   * @param patterns The subject, predicate, object and graph of each pattern.
   * @param options Options for all patterns, which are only passed if the source declares the corresponding feature.
   * @return The bindings of each pattern.
   */
  getBindingsBatch?: (
    bindingsFactory: RDF.BindingsFactory,
    patterns: RDF.Term[][],
    options?: IRdfJsBindingsOptions,
  ) => RDF.Bindings[][] | Promise<RDF.Bindings[][]>;

  matchNodes?: (graph: RDF.Term) => EventEmitter;
  /**
   * Returns a stream that produces the solutions of a basic graph pattern,
   * as arrays of the terms of the given variables, with undefined for unbound variables.
   * Returns undefined if the source can not evaluate the patterns,
   * in which case they are evaluated as separate patterns.
   *
   * This will only be used if `features.bgp` is true.
   *
   * @param patterns The quad patterns, of which variables are joined.
   * @param variables The variables to produce, which may be fewer than those of the patterns.
   */
  matchBgp?: (patterns: RDF.BaseQuad[], variables: RDF.Variable[]) => EventEmitter | undefined;
  /**
   * Returns an estimate of the number of solutions of a basic graph pattern that `matchBgp` can evaluate.
   *
   * This will only be used if `features.bgp` is true.
   *
   * @param patterns The quad patterns, of which variables are joined.
   * @param variables The variables that will be produced.
   */
  countBgp?: (patterns: RDF.BaseQuad[], variables: RDF.Variable[]) => Promise<number> | number;

  /**
   * Returns the number of nodes in the given graph.
   * Nodes are all terms that are either a subject or object within the graph.
   *
   * This will only be used if `features.indexNodes` is true.
   */
  countNodes?: (graph: RDF.Term) => number;

  /**
   * Returns a stream that produces all distinct combinations of the specified terms.
   * The stream produces arrays where each element corresponds to a term in the termNames array.
   *
   * This will only be used if `features.indexDistinctTerms` is true.
   *
   * @param termNames The term names to retrieve.
   * @param filters Optional term names that are bound to specific terms, acting as filters.
   */
  matchDistinctTerms?: (termNames: QuadTermName[], filters?: (RDF.Term | undefined)[]) => EventEmitter;

  /**
   * Returns the number of distinct combinations of the specified terms.
   *
   * This will only be used if `features.indexDistinctTerms` is true.
   *
   * @param termNames The term names to count combinations of.
   * @param filters Optional term names that are bound to specific terms, acting as filters.
   */
  countDistinctTerms?: (termNames: QuadTermName[], filters?: (RDF.Term | undefined)[]) => number;
}
