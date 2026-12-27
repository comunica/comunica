import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import type * as Algebra from './Algebra';
import type { Bindings, BindingsStream } from './Bindings';
import type { IActionContext } from './IActionContext';
import type { ILink } from './ILink';
import type { MetadataBindings } from './IMetadata';
import type { TypesComunica } from './TypesComunica';

export interface IQuerySourceSerialized extends IQuerySourceUnidentifiedExpanded {
  type?: 'serialized';
  value: string;
  mediaType: string;
  baseIRI?: string;
  version?: string;
}

export interface IQuerySourceUnidentifiedExpanded {
  type?: string;
  value: string | RDF.Source | RDF.Store | RDF.DatasetCore;
  context?: IActionContext;
}

export interface IQuerySourceUnidentifiedExpandedRawContext {
  type?: string;
  value: string | RDF.Source | RDF.Store | RDF.DatasetCore;
  context?: Record<string, any>;
}

export interface IQuerySourceTraverse {
  type: 'traverse';
  value: ILink[];
  context?: IActionContext | Record<string, any>;
}

/**
 * A composite file source that combines multiple file URLs or sources into a single queryable source.
 * All files are loaded and merged into one in-memory RDF store before querying.
 */
export interface IQuerySourceCompositeFile {
  type: 'compositefile';
  value: (string | IQuerySourceWrapper)[];
  context?: IActionContext;
}

export type QuerySourceUnidentifiedExpanded =
  IQuerySourceUnidentifiedExpanded | IQuerySourceSerialized | IQuerySourceCompositeFile;
export type QuerySourceUnidentified = string | RDF.Source | RDF.Store | RDF.DatasetCore |
QuerySourceUnidentifiedExpanded | IQuerySourceUnidentifiedExpandedRawContext | IQuerySourceTraverse;

/**
 * Attaches a context to a query target.
 */
export interface IQuerySourceWrapper<Q extends IQuerySource = IQuerySource> {
  source: Q;
  context?: IActionContext;
}

export type QuerySourceReference = string | RDF.Source | RDF.DatasetCore;

/**
 * A lazy query source.
 */
export interface IQuerySource {
  /**
   * The URL of RDF source of this source.
   */
  referenceValue: QuerySourceReference;

  /**
   * @return A value from 0 to 1 indicating to what respect a source type is
   * able to pre-filter the source based on the pattern.
   * 1 indicates that the source can apply the whole pattern,
   * and 0 indicates that the source can not apply the pattern at all (and local filtering must happen).
   * Plain RDF documents for example have a filter factor of 0,
   * while SPARQL endpoints have a filter factor of 1.
   */
  getFilterFactor: (context: IActionContext) => Promise<number>;

  /**
   * Get the selector type that is supported by this source.
   * @param context The action context.
   */
  getSelectorShape: (context: IActionContext) => Promise<FragmentSelectorShape>;

  /**
   * Returns a (possibly lazy) stream that returns all bindings matching the operation.
   *
   * Passed operations MUST conform to the query shape exposed by the selector type returned from `getSelectorShape`.
   * The given operation represents a Linked Data Fragments selector.
   *
   * The returned stream MUST expose the property 'metadata' of type `MetadataBindings`.
   * The implementor is reponsible for handling cases where 'metadata'
   * is being called without the stream being in flow-mode.
   * This metadata object can become invalidated (see `metadata.state`),
   * in which case the 'metadata' property must and will be updated.
   *
   * @param {Algebra.Operation} operation The query operation to execute.
   * @param {IActionContext} context      The query context.
   * @param {BindingsStream} options      Options for querying bindings
   * @return {AsyncIterator<RDF.Quad>} The resulting bindings stream.
   *
   * @see https://linkeddatafragments.org/specification/linked-data-fragments/#selectors
   */
  queryBindings: (
    operation: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ) => BindingsStream;

  /**
   * Synchronously returns all bindings of the given operation.
   *
   * This is optional, and only meant for sources that can answer lookups without I/O.
   * When present, `synchronous` should be `true` in the selector shape, for the operations that can be passed here.
   *
   * @param {Algebra.Operation} operation The operation to evaluate.
   * @param {IActionContext} context      The query context.
   * @return The resulting bindings, or undefined if the operation can not be evaluated synchronously,
   *         in which case `queryBindings` must be used instead.
   */
  queryBindingsSynchronous?: (
    operation: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ) => Bindings[] | undefined;

  /**
   * Returns the bindings of several operations, so that the source can load the data they need together.
   *
   * This is optional. All operations must be the same operation bound to different bindings.
   * When present, `batch` should be `true` in the selector shape, for the operations that can be passed here.
   *
   * @param {Algebra.Operation[]} operations The operations to evaluate.
   * @param {IActionContext} context        The query context.
   * @return The bindings of each operation, without waiting if no data had to be loaded,
   *         or undefined if the operations can not be evaluated together.
   */
  queryBindingsBatch?: (
    operations: Algebra.Operation[],
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ) => Bindings[][] | Promise<Bindings[][]> | undefined;

  /**
   * Decodes the given terms of this source that were produced with the `encodedTerms` option,
   * so that their values can be read. Other terms are ignored.
   *
   * This is optional, for sources that can produce encoded terms.
   *
   * @param terms The terms to decode.
   * @return A promise if data had to be loaded, or undefined.
   */
  decodeTerms?: (terms: RDF.Term[]) => Promise<void> | undefined;

  /**
   * If the given term is an encoded term of this source, of which the value is not read without decoding it.
   * Encoded terms of a source are never skolemized.
   */
  isEncodedTerm?: (term: RDF.Term) => boolean;

  /**
   * If this source may currently return blank nodes.
   * Sources that do not implement this, or that can not know it, must be assumed to return blank nodes.
   * @return False if the source certainly returns no blank nodes, true otherwise.
   */
  canContainBlankNodes?: () => boolean;

  /**
   * Returns a (possibly lazy) stream that returns all quads matching the operation.
   *
   * This method should only be supported if the selector type returned from `getSelectorShape`
   * supports construct queries.
   *
   * @param {Algebra.Operation} operation The query operation to execute.
   * @param {IActionContext} context      The query context.
   * @return {AsyncIterator<RDF.Quad>}    The resulting quads stream.
   */
  queryQuads: (
    operation: Algebra.Operation,
    context: IActionContext,
  ) => AsyncIterator<RDF.Quad>;

  /**
   * Returns a promise resolving to the ask response of the given operation.
   *
   * This method should only be supported if the selector type returned from `getSelectorShape`
   * supports ask queries.
   *
   * @param {Algebra.Operation} operation The query operation to execute.
   * @param {IActionContext} context      The query context.
   * @return {Promise<boolean>}           The resulting ask reply.
   */
  queryBoolean: (
    operation: Algebra.Ask,
    context: IActionContext,
  ) => Promise<boolean>;

  /**
   * Returns a promise resolving when the given update operation succeeds.
   *
   * This method should only be supported if the selector type returned from `getSelectorShape`
   * supports update queries.
   *
   * @param {Algebra.Operation} operation The query operation to execute.
   * @param {IActionContext} context      The query context.
   * @return {Promise<boolean>}           The void response.
   */
  queryVoid: (
    operation: Algebra.Operation,
    context: IActionContext,
  ) => Promise<void>;

  /**
   * Returns a string representation of this source.
   */
  toString: () => string;
}

/**
 * An entry for an ASK query in a batch of ASK queries to send to a source.
 * When such an entry is sent to a source, the source can store an ASK query
 * within it, together with the logic to execute it, or the source could release the entry.
 */
export interface IAskBatchEntry {
  /**
   * Fill the entry with an ASK query.
   * Once the batch is complete, the function of the first filled entry sends all queries of the batch.
   * If the entry was already filled or released, the query is sent on its own.
   * @param query The ASK query.
   * @param send A function that sends the given queries, and returns their answers in the same order.
   * @return The answer to the ASK query.
   */
  fill: (query: IAskBatchQuery, send: (queries: IAskBatchQuery[]) => Promise<boolean[]>) => Promise<boolean>;
  /**
   * Release the entry without a query.
   */
  release: () => void;
}

export interface IAskBatchQuery {
  operation: Algebra.Ask;
  context: IActionContext;
}

export interface IQueryBindingsOptions {
  /**
   * Bindings that must be joined by the source together with the operation.
   * This can only be done if the source accepts joinBindings in the selector shape.
   *
   * The passed bindings may optionally apply to different variables than the query.
   * If this is not the case, then `filterBindings` should be used instead.
   */
  joinBindings?: { bindings: BindingsStream; metadata: MetadataBindings };
  /**
   * Bindings to filter the query operation's result by.
   * This can only be done if the source accepts filterBindings in the selector shape.
   *
   * The caller of this function should ensure that only bindings are being passed that are applicable to the query,
   * which means that a projection and filtering step might be needed beforehand.
   */
  filterBindings?: { bindings: BindingsStream; metadata: MetadataBindings };
  /**
   * If the source may produce encoded terms, which are compared by their ids in the source,
   * and of which values can only be read once they are passed to `decodeTerms`.
   * Encoded terms can be bound in operations of the same source without being decoded.
   * This can only be done if the source accepts encodedTerms in the selector shape.
   */
  encodedTerms?: boolean;
}

/**
 * A fragment selector shape determines the shape of selectors that can be executed by a query source.
 * Selectors conforming to this shape represent boolean functions to decide if triples belong to a query response.
 * @see https://linkeddatafragments.org/specification/linked-data-fragments/#selectors
 */
export type FragmentSelectorShape = {
  type: 'operation';
  /**
   * The supported operation.
   */
  operation: {
    operationType: 'type';
    type: Algebra.Types | TypesComunica;
  } | {
    operationType: 'pattern';
    pattern: Algebra.Operation;
  } | {
    operationType: 'type';
    type: Algebra.Types.EXPRESSION;
    /**
     * The extension functions this source supports.
     */
    extensionFunctions?: string[];
  } | {
    /**
     * All possible operations are accepted by this shape.
     * As exception, extension functions are not accepted through wildcards, and must be
     * explicitly listed via `extensionFunctions`.
     * Neither are Comunica's internal operations (`TypesComunica`), which must be explicitly listed by type.
     */
    operationType: 'wildcard';
  };
  /**
   * Variables that are in-scope in this operation and its children.
   */
  scopedVariables?: RDF.Variable[];
  /**
   * Variables that must be passed to the selector when instantiated.
   */
  variablesRequired?: RDF.Variable[];
  /**
   * Variables that may be passed to the selector when instantiated.
   */
  variablesOptional?: RDF.Variable[];
  /**
   * Children of this operation.
   * If this field is not set, then all operations defined at the top level of the shape are allowed as children.
   */
  children?: FragmentSelectorShape[];
  /**
   * If bindings can be passed into the source as a join.
   */
  joinBindings?: true;
  /**
   * If bindings can be passed into the source as a filter.
   */
  filterBindings?: true;
  /**
   * If operations of this shape can be passed to `queryBindingsSynchronous`.
   */
  synchronous?: true;
  /**
   * If operations of this shape can be passed to `queryBindingsBatch`.
   */
  batch?: true;
  /**
   * If operations of this shape can be passed with the `encodedTerms` option.
   */
  encodedTerms?: true;
} | {
  type: 'conjunction';
  children: FragmentSelectorShape[];
} | {
  type: 'disjunction';
  children: FragmentSelectorShape[];
} | {
  type: 'negation';
  child: FragmentSelectorShape;
} | {
  type: 'arity';
  min?: number;
  max?: number;
  child: FragmentSelectorShape;
};

// ----- Examples of FragmentSelectorShapes -----
// const AF = new Factory();
// const DF = new DataFactory();
// const shapeTpf: FragmentSelectorShape = {
//   type: 'operation',
//   operation: { pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')) },
//   variablesOptional: [
//     DF.variable('s'),
//     DF.variable('p'),
//     DF.variable('o'),
//   ],
// };
//
// const shapeQpf: FragmentSelectorShape = {
//   type: 'operation',
//   operation: { pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g')) },
//   variablesOptional: [
//     DF.variable('s'),
//     DF.variable('p'),
//     DF.variable('o'),
//     DF.variable('g'),
//   ],
// };
//
// const shapeBrTpf: FragmentSelectorShape = {
//   type: 'operation',
//   operation: { pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')) },
//   variablesOptional: [
//     DF.variable('s'),
//     DF.variable('p'),
//     DF.variable('o'),
//   ],
//   addBindings: true,
// };
//
// const shapeSparqlEp: FragmentSelectorShape = { // Same as SaGe
//   type: 'disjunction',
//   children: [
//     {
//       type: 'operation',
//       operation: { type: Algebra.Types.PROJECT },
//     },
//     {
//       type: 'operation',
//       operation: { type: Algebra.Types.CONSTRUCT },
//     },
//     {
//       type: 'operation',
//       operation: { type: Algebra.Types.DESCRIBE },
//     },
//     {
//       type: 'operation',
//       operation: { type: Algebra.Types.ASK },
//     },
//     {
//       type: 'operation',
//       operation: { type: Algebra.Types.COMPOSITE_UPDATE },
//     },
//   ],
// };
//
// // Example of request:
// //   Find ?s matching "?s dbo:country dbr:norway. ?s dbo:award ?o2. ?s dbo:birthDate ?o3."
// const shapeSpf: FragmentSelectorShape = {
//   type: 'operation',
//   operation: { type: Algebra.Types.BGP },
//   scopedVariables: [
//     DF.variable('s'),
//   ],
//   children: [
//     {
//       type: 'arity',
//       min: 1,
//       max: Number.POSITIVE_INFINITY,
//       child: {
//         type: 'operation',
//         operation: { pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')) },
//         variablesOptional: [
//           DF.variable('p'),
//           DF.variable('o'),
//         ],
//       },
//     },
//   ],
//   addBindings: true,
// };
//
// // Example of requests:
// //   - brTPF
// //   - Find all ?s and ?o matching "?s db:country ?o"
// const shapeSmartKg: FragmentSelectorShape = {
//   type: 'disjunction',
//   children: [
//     {
//       type: 'operation',
//       operation: { pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')) },
//       variablesOptional: [
//         DF.variable('s'),
//         DF.variable('p'),
//         DF.variable('o'),
//       ],
//       addBindings: true,
//     },
//     {
//       type: 'operation',
//       operation: { type: Algebra.Types.BGP },
//       children: [
//         {
//           type: 'arity',
//           min: 1,
//           max: Number.POSITIVE_INFINITY,
//           child: {
//             type: 'operation',
//             operation: { pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')) },
//             variablesRequired: [
//               DF.variable('p'),
//             ],
//           },
//         },
//       ],
//     },
//   ],
// };
