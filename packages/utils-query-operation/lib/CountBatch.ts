import type { ICountBatchQuery, QueryResultCardinality } from '@comunica/types';
import { QueryBatch } from './QueryBatch';

/**
 * A batch of COUNT queries to the same source.
 */
export class CountBatch extends QueryBatch<ICountBatchQuery, QueryResultCardinality> {}
