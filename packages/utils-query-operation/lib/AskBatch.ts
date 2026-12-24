import type { IAskBatchQuery } from '@comunica/types';
import { QueryBatch } from './QueryBatch';

/**
 * A batch of ASK queries to the same source.
 */
export class AskBatch extends QueryBatch<IAskBatchQuery, boolean> {}
