import type {
  BindingsStream,
  IIdOrder,
  IMetadata,
  MetadataBindings,
  MetadataQuads,
  TermsOrder,
} from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';

/**
 * Return a cached callback to the metadata from the given quad stream as a promise.
 * @param data A quad stream.
 */
export function getMetadataQuads(data: AsyncIterator<RDF.Quad>): () => Promise<MetadataQuads> {
  return cachifyMetadata(() => new Promise<Record<string, any>>((resolve, reject) => {
    data.getProperty('metadata', (metadata: Record<string, any>) => resolve(metadata));
    data.on('error', reject);
  }).then(metadataRaw => validateMetadataQuads(metadataRaw)));
}

/**
 * Return a cached callback to the metadata from the given bindings stream as a promise.
 * @param data A bindings stream.
 */
export function getMetadataBindings(data: BindingsStream): () => Promise<MetadataBindings> {
  return cachifyMetadata(() => new Promise<Record<string, any>>((resolve, reject) => {
    data.getProperty('metadata', (metadata: Record<string, any>) => resolve(metadata));
    data.on('error', reject);
  }).then(metadataRaw => validateMetadataBindings(metadataRaw)));
}

/**
 * Ensure that the given raw metadata object contains all required metadata entries.
 * @param metadataRaw A raw metadata object.
 */
export function validateMetadataQuads(metadataRaw: Record<string, any>): MetadataQuads {
  for (const key of [ 'cardinality' ]) {
    if (!(key in metadataRaw)) {
      throw new Error(`Invalid metadata: missing ${key} in ${JSON.stringify(metadataRaw)}`);
    }
  }
  return <MetadataQuads> metadataRaw;
}

/**
 * Ensure that the given raw metadata object contains all required metadata entries.
 * @param metadataRaw A raw metadata object.
 */
export function validateMetadataBindings(metadataRaw: Record<string, any>): MetadataBindings {
  for (const key of [ 'cardinality', 'variables' ]) {
    if (!(key in metadataRaw)) {
      throw new Error(`Invalid metadata: missing ${key} in ${JSON.stringify(metadataRaw)}`);
    }
  }
  return <MetadataBindings> metadataRaw;
}

/**
 * Convert a metadata callback to a lazy callback where the response value is cached.
 * @param {() => Promise<IMetadata>} metadata A metadata callback
 * @return {() => Promise<{[p: string]: any}>} The callback where the response will be cached.
 */
export function cachifyMetadata<M extends IMetadata<T>, T extends RDF.Variable | RDF.QuadTermName>(
  metadata: () => Promise<M>,
): () => Promise<M> {
  let lastReturn: Promise<M> | undefined;
  return () => {
    if (!lastReturn) {
      lastReturn = metadata();
      lastReturn
        .then(lastReturnValue => lastReturnValue.state.addInvalidateListener(() => {
          lastReturn = undefined;
        }))
        .catch(() => {
        // Ignore error
        });
    }
    return lastReturn;
  };
}

/**
 * Call the given function once the metadata of the given iterator is requested for the first time.
 * This allows metadata that is expensive to obtain, such as a cardinality that requires a COUNT query,
 * to only be determined when it is needed.
 * @param iterator An iterator.
 * @param onRequest The function to call, once.
 */
export function onFirstMetadataRequest(iterator: AsyncIterator<any>, onRequest: () => void): void {
  const getProperty = iterator.getProperty.bind(iterator);
  let requested = false;
  iterator.getProperty = <P>(propertyName: string, callback?: (value: P) => void): P | undefined => {
    if (!requested && propertyName === 'metadata') {
      requested = true;
      onRequest();
    }
    return getProperty(propertyName, callback);
  };
}

/**
 * Set the type of the cardinality of the given metadata.
 * Exact cardinalities of zero always always remains exact,
 * even if it is set to estimate, as emptiness is guaranteed.
 * @param metadata The metadata.
 * @param type The type of cardinality.
 * @return The metadata with a cardinality of the given type.
 */
export function setCardinalityType<M extends { cardinality: RDF.QueryResultCardinality }>(
  metadata: M,
  type: RDF.QueryResultCardinality['type'],
): M {
  if (metadata.cardinality.type === type) {
    return metadata;
  }
  if (type === 'estimate' && metadata.cardinality.value === 0) {
    return metadata;
  }
  return { ...metadata, cardinality: { ...metadata.cardinality, type }};
}

/**
 * Withdraw all claims about the order of a stream, and with it the ability to skip within that order.
 * @param metadata The metadata.
 * @return The metadata without order entries.
 */
export function dropOrder<M extends IMetadata<any>>(
  metadata: M,
): M & Record<'order' | 'availableOrders' | 'termOrder' | 'idOrder' | 'canSeek', undefined> {
  return {
    ...metadata,
    order: undefined,
    availableOrders: undefined,
    termOrder: undefined,
    idOrder: undefined,
    canSeek: undefined,
  };
}

/**
 * Determine the part of a term order that still holds when only the order on the given terms is kept.
 * @param termOrder The term order.
 * @param terms The terms to keep.
 * @return The longest prefix of the term order that only contains the given terms, or undefined if it is empty.
 */
export function projectTermOrder(
  termOrder: TermsOrder<RDF.Variable> | undefined,
  terms: RDF.Term[],
): TermsOrder<RDF.Variable> | undefined {
  const end = termOrder?.findIndex(entry => !terms.some(term => term.equals(entry.term)));
  if (end === 0) {
    return undefined;
  }
  return end === -1 ? termOrder : termOrder?.slice(0, end);
}

/**
 * Determine the part of an id order that still holds when only the order on the given terms is kept.
 * @param idOrder The id order.
 * @param terms The terms to keep.
 * @return The id order on the longest prefix of its order that only contains the given terms,
 *   or undefined if it is empty.
 */
export function projectIdOrder(
  idOrder: IIdOrder<RDF.Variable> | undefined,
  terms: RDF.Term[],
): IIdOrder<RDF.Variable> | undefined {
  const order = projectTermOrder(idOrder?.order, terms);
  return order === idOrder?.order ? idOrder : order && { ...idOrder!, order };
}
