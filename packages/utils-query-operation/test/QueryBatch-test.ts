import { ActionContext } from '@comunica/core';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { QueryBatch } from '../lib/QueryBatch';
import '@comunica/utils-jest';

const AF = new AlgebraFactory();
const DF = new DataFactory();

describe('QueryBatch', () => {
  const context = new ActionContext();
  const ask = (predicate: string): Algebra.Ask =>
    AF.createAsk(AF.createPattern(DF.variable('s'), DF.namedNode(predicate), DF.variable('o')));
  const queryA = { operation: ask('a'), context };
  const queryB = { operation: ask('b'), context };
  let batch: QueryBatch<{ operation: Algebra.Ask; context: ActionContext }, boolean>;
  let send: jest.Mock;

  beforeEach(() => {
    batch = new QueryBatch();
    send = jest.fn(async(queries: any[]) => queries.map(({ operation }) => operation.input.predicate.value === 'a'));
  });

  it('should send the queries of all entries in a single request', async() => {
    const entryA = batch.createEntry();
    const entryB = batch.createEntry();
    await expect(Promise.all([
      entryA.fill(queryA, send),
      entryB.fill(queryB, send),
    ])).resolves.toEqual([ true, false ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([ queryA, queryB ]);
  });

  it('should send the queries once the other entries are released', async() => {
    const entryA = batch.createEntry();
    const entryB = batch.createEntry();
    const answer = entryA.fill(queryA, send);
    await new Promise(resolve => setTimeout(resolve));
    expect(send).not.toHaveBeenCalled();
    entryB.release();
    await expect(answer).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith([ queryA ]);
  });

  it('should not send anything if no entry is filled', () => {
    const entryA = batch.createEntry();
    const entryB = batch.createEntry();
    entryA.release();
    entryB.release();
    expect(send).not.toHaveBeenCalled();
  });

  it('should ignore entries that are released after being filled', async() => {
    const entryA = batch.createEntry();
    const entryB = batch.createEntry();
    const answer = entryA.fill(queryA, send);
    entryA.release();
    await new Promise(resolve => setTimeout(resolve));
    expect(send).not.toHaveBeenCalled();
    entryB.release();
    await expect(answer).resolves.toBe(true);
  });

  it('should send further queries of an entry on their own', async() => {
    const entryA = batch.createEntry();
    batch.createEntry();
    entryA.release();
    await expect(entryA.fill(queryB, send)).resolves.toBe(false);
    expect(send).toHaveBeenCalledWith([ queryB ]);
  });

  it('should reject all queries if sending fails', async() => {
    send = jest.fn(async() => {
      throw new Error('send failed');
    });
    const entryA = batch.createEntry();
    const entryB = batch.createEntry();
    const results = await Promise.allSettled([
      entryA.fill(queryA, send),
      entryB.fill(queryB, send),
    ]);
    expect(results.map(result => result.status)).toEqual([ 'rejected', 'rejected' ]);
  });
});
