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

  it('should send the queries of all slots in a single request', async() => {
    const slotA = batch.createSlot();
    const slotB = batch.createSlot();
    await expect(Promise.all([
      slotA.fill(queryA, send),
      slotB.fill(queryB, send),
    ])).resolves.toEqual([ true, false ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith([ queryA, queryB ]);
  });

  it('should send the queries once the other slots are released', async() => {
    const slotA = batch.createSlot();
    const slotB = batch.createSlot();
    const answer = slotA.fill(queryA, send);
    await new Promise(resolve => setTimeout(resolve));
    expect(send).not.toHaveBeenCalled();
    slotB.release();
    await expect(answer).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith([ queryA ]);
  });

  it('should not send anything if no slot is filled', () => {
    const slotA = batch.createSlot();
    const slotB = batch.createSlot();
    slotA.release();
    slotB.release();
    expect(send).not.toHaveBeenCalled();
  });

  it('should ignore slots that are released after being filled', async() => {
    const slotA = batch.createSlot();
    const slotB = batch.createSlot();
    const answer = slotA.fill(queryA, send);
    slotA.release();
    await new Promise(resolve => setTimeout(resolve));
    expect(send).not.toHaveBeenCalled();
    slotB.release();
    await expect(answer).resolves.toBe(true);
  });

  it('should send further queries of a slot on their own', async() => {
    const slotA = batch.createSlot();
    batch.createSlot();
    slotA.release();
    await expect(slotA.fill(queryB, send)).resolves.toBe(false);
    expect(send).toHaveBeenCalledWith([ queryB ]);
  });

  it('should reject all queries if sending fails', async() => {
    send = jest.fn(async() => {
      throw new Error('send failed');
    });
    const slotA = batch.createSlot();
    const slotB = batch.createSlot();
    const results = await Promise.allSettled([
      slotA.fill(queryA, send),
      slotB.fill(queryB, send),
    ]);
    expect(results.map(result => result.status)).toEqual([ 'rejected', 'rejected' ]);
  });
});
