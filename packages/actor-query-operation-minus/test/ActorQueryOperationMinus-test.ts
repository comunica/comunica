import { ActorQueryOperation } from '@comunica/bus-query-operation';
import { ActionContext, Bus } from '@comunica/core';
import type { IJoinEntry } from '@comunica/types';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { getSafeBindings } from '@comunica/utils-query-operation';
import { ArrayIterator, UnionIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationMinus } from '../lib/ActorQueryOperationMinus';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);

describe('ActorQueryOperationMinus', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorJoin: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('x'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('2') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('3') ]]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({
          cardinality: 3,
          variables: [{ variable: DF.variable('x'), canBeUndef: false }],
        }),
        operated: arg,
        type: 'bindings',
      }),
    };
    mediatorJoin = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new UnionIterator(
          arg.entries.map((entry: IJoinEntry) => entry.output.bindingsStream),
          { autoStart: false },
        ),
        metadata: () => Promise.resolve({
          cardinality: 100,
          variables: [
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('y'), canBeUndef: false },
          ],
        }),
        operated: arg,
        type: 'bindings',
      }),
    };
  });

  describe('The ActorQueryOperationMinus module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationMinus).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationMinus constructor', () => {
      expect(new (<any> ActorQueryOperationMinus)({ name: 'actor', bus, mediatorQueryOperation, mediatorJoin }))
        .toBeInstanceOf(ActorQueryOperationMinus);
      expect(new (<any> ActorQueryOperationMinus)({ name: 'actor', bus, mediatorQueryOperation, mediatorJoin }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationMinus objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperationMinus)();
      }).toThrow(TypeError);
    });
  });

  describe('An ActorQueryOperationMinus instance', () => {
    let actor: ActorQueryOperationMinus;

    beforeEach(() => {
      actor = new ActorQueryOperationMinus({ name: 'actor', bus, mediatorQueryOperation, mediatorJoin });
    });

    it('should test on minus', async() => {
      const op: any = { operation: { type: 'minus' }};
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should not test on non-minus', async() => {
      const op: any = { operation: { type: 'some-other-type' }};
      await expect(actor.test(op)).resolves.toFailTest(`Actor actor only supports minus operations, but got some-other-type`);
    });

    it('should tighten the variables of its inputs with the analysis', async() => {
      const mediateQueryOperation = mediatorQueryOperation.mediate;
      mediatorQueryOperation.mediate = async(arg: any) => ({
        ...await mediateQueryOperation(arg),
        metadata: async() => ({
          cardinality: { type: 'exact', value: 3 },
          variables: [{ variable: DF.variable('x'), canBeUndef: true }],
        }),
      });
      const mediatorAnalyzeQueryOperation: any = {
        mediate: async() => ({ value: [{ variable: DF.variable('x'), canBeUndef: false }]}),
      };
      jest.spyOn(mediatorJoin, 'mediate');
      actor = new ActorQueryOperationMinus({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorJoin,
        mediatorAnalyzeQueryOperation,
      });
      const op: any = { operation: { type: 'minus', input: [{}, {}]}, context: new ActionContext() };
      await actor.run(op, undefined);
      const { entries } = mediatorJoin.mediate.mock.calls[0][0];
      await expect(entries[0].output.metadata()).resolves.toMatchObject({
        variables: [{ variable: DF.variable('x'), canBeUndef: false }],
      });
    });

    it('should run', async() => {
      const op: any = { operation: { type: 'minus', input: [{}, {}, {}]}, context: new ActionContext() };
      const output = getSafeBindings(await actor.run(op, undefined));
      expect(output.type).toBe('bindings');
      await expect(output.metadata()).resolves.toEqual({
        cardinality: 100,
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('y'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('3') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('3') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('3') ]]),
      ]);
    });
  });
});
