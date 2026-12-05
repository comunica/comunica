import { ActionContext } from '@comunica/core';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { AskBatch } from '../lib/AskBatch';
import '@comunica/utils-jest';

const AF = new AlgebraFactory();
const DF = new DataFactory();

describe('AskBatch', () => {
  const context = new ActionContext();
  const ask = (predicate: string): Algebra.Ask =>
    AF.createAsk(AF.createPattern(DF.variable('s'), DF.namedNode(predicate), DF.variable('o')));
  const queryA = { operation: ask('a'), context };
  const queryB = { operation: ask('b'), context };
  let batch: AskBatch;
  let send: jest.Mock;

  beforeEach(() => {
    batch = new AskBatch();
    send = jest.fn(async(queries: any[]) => queries.map(({ operation }) => operation.input.predicate.value === 'a'));
  });

  it('should send the queries of all checks in a single request', async() => {
    const checkA = batch.createCheck();
    const checkB = batch.createCheck();
    await expect(Promise.all([
      checkA.batch.add(queryA, send),
      checkB.batch.add(queryB, send),
    ])).resolves.toEqual([ true, false ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([ queryA, queryB ]);
  });

  it('should send the queries once the other checks are done', async() => {
    const checkA = batch.createCheck();
    const checkB = batch.createCheck();
    const answer = checkA.batch.add(queryA, send);
    await new Promise(resolve => setTimeout(resolve));
    expect(send).not.toHaveBeenCalled();
    checkB.done();
    await expect(answer).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith([ queryA ]);
  });

  it('should not send anything if no check adds a query', () => {
    const checkA = batch.createCheck();
    const checkB = batch.createCheck();
    checkA.done();
    checkB.done();
    expect(send).not.toHaveBeenCalled();
  });

  it('should ignore checks that are done after adding their query', async() => {
    const checkA = batch.createCheck();
    const checkB = batch.createCheck();
    const answer = checkA.batch.add(queryA, send);
    checkA.done();
    await new Promise(resolve => setTimeout(resolve));
    expect(send).not.toHaveBeenCalled();
    checkB.done();
    await expect(answer).resolves.toBe(true);
  });

  it('should send further queries of a check on their own', async() => {
    const checkA = batch.createCheck();
    batch.createCheck();
    checkA.done();
    await expect(checkA.batch.add(queryB, send)).resolves.toBe(false);
    expect(send).toHaveBeenCalledWith([ queryB ]);
  });

  it('should reject all queries if sending fails', async() => {
    send = jest.fn(async() => {
      throw new Error('send failed');
    });
    const checkA = batch.createCheck();
    const checkB = batch.createCheck();
    const results = await Promise.allSettled([
      checkA.batch.add(queryA, send),
      checkB.batch.add(queryB, send),
    ]);
    expect(results.map(result => result.status)).toEqual([ 'rejected', 'rejected' ]);
  });
});
