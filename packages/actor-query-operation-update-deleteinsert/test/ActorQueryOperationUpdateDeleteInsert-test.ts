import { ActorQueryOperation } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IQueryOperationResultVoid } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import arrayifyStream from 'arrayify-stream';
import { ArrayIterator, TransformIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationUpdateDeleteInsert } from '../lib/ActorQueryOperationUpdateDeleteInsert';
import 'jest-rdf';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory(DF);

const mediatorMergeBindingsContext: any = {
  mediate: () => ({}),
};

describe('ActorQueryOperationUpdateDeleteInsert', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorUpdateQuads: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };
    mediatorUpdateQuads = {
      mediate: jest.fn(() => Promise.resolve({
        execute: () => Promise.resolve(),
      })),
    };
  });

  describe('The ActorQueryOperationUpdateDeleteInsert module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationUpdateDeleteInsert).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationUpdateDeleteInsert constructor', () => {
      expect(new (<any> ActorQueryOperationUpdateDeleteInsert)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperationUpdateDeleteInsert);
      expect(new (<any> ActorQueryOperationUpdateDeleteInsert)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationUpdateDeleteInsert objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperationUpdateDeleteInsert)();
      }).toThrow(`Class constructor ActorQueryOperationUpdateDeleteInsert cannot be invoked without 'new'`);
    });
  });

  describe('An ActorQueryOperationUpdateDeleteInsert instance', () => {
    let actor: ActorQueryOperationUpdateDeleteInsert;

    beforeEach(() => {
      actor = new ActorQueryOperationUpdateDeleteInsert({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorUpdateQuads,
        mediatorMergeBindingsContext,
      });
    });

    it('should test on deleteinsert', async() => {
      const op: any = {
        operation: { type: 'deleteinsert' },
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should not test on readOnly', async() => {
      const op: any = {
        operation: { type: 'deleteinsert' },
        context: new ActionContext({ [KeysQueryOperation.readOnly.name]: true }),
      };
      await expect(actor.test(op)).resolves.toFailTest(`Attempted a write operation in read-only mode`);
    });

    it('should not test on non-deleteinsert', async() => {
      const op: any = {
        operation: { type: 'some-other-type' },
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await expect(actor.test(op)).resolves.toFailTest(`Actor actor only supports deleteinsert operations, but got some-other-type`);
    });

    it('should run without operation input', async() => {
      const op: any = {
        operation: { type: 'deleteinsert' },
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert).toBeUndefined();
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete).toBeUndefined();
    });

    it('should run with insert', async() => {
      const op = {
        operation: AF.createDeleteInsert(
          undefined,
          [ AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')) ],
        ),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert)).resolves.toEqual([
        DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
      ]);
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete).toBeUndefined();
    });

    it('should run with delete', async() => {
      const op = {
        operation: AF.createDeleteInsert([
          AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
        ]),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert).toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete)).resolves.toEqual([
        DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
      ]);
    });

    it('should run with insert and delete', async() => {
      const op = {
        operation: AF.createDeleteInsert(
          [ AF.createPattern(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2')) ],
          [ AF.createPattern(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')) ],
        ),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert)).resolves.toEqual([
        DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')),
      ]);
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete)).resolves.toEqual([
        DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2')),
      ]);
    });

    it('should run with insert and where', async() => {
      const op = {
        operation: AF.createDeleteInsert(
          undefined,
          [ AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.variable('a')) ],
          AF.createBgp([]), // Dummy operation
        ),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert))
        .resolves.toBeRdfIsomorphic([
          DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.literal('1')),
          DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.literal('2')),
          DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.literal('3')),
        ]);
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete).toBeUndefined();
    });

    it('should insert distinct blank nodes for each solution and each operation', async() => {
      const op = {
        operation: AF.createDeleteInsert(
          undefined,
          [ AF.createPattern(DF.blankNode('b'), DF.namedNode('p'), DF.variable('a')) ],
          AF.createBgp([]), // Dummy operation
        ),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await (<IQueryOperationResultVoid> await actor.run(op, undefined)).execute();
      await (<IQueryOperationResultVoid> await actor.run(op, undefined)).execute();
      const insertedQuads = [
        ...await arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert),
        ...await arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[1][0].quadStreamInsert),
      ];
      expect(new Set(insertedQuads.map(quad => quad.subject.value)).size).toBe(6);
    });

    it('should run with delete and where', async() => {
      const op: any = {
        operation: {
          type: 'update',
          subType: 'deleteinsert',
          delete: [
            AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.variable('a')),
          ],
          where: AF.createBgp([]), // Dummy operation
        },
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert).toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete))
        .resolves.toBeRdfIsomorphic([
          DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.literal('1')),
          DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.literal('2')),
          DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.literal('3')),
        ]);
    });

    it('should run with insert, delete and where', async() => {
      const op = {
        operation: AF.createDeleteInsert(
          [ AF.createPattern(DF.namedNode('s2'), DF.namedNode('p2'), DF.variable('a')) ],
          [ AF.createPattern(DF.namedNode('s1'), DF.namedNode('p1'), DF.variable('a')) ],
          AF.createBgp([]), // Dummy operation
        ),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert))
        .resolves.toBeRdfIsomorphic([
          DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.literal('1')),
          DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.literal('2')),
          DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.literal('3')),
        ]);
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete))
        .resolves.toBeRdfIsomorphic([
          DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.literal('1')),
          DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.literal('2')),
          DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.literal('3')),
        ]);
    });

    it('should return a rejecting updateResult when the update actor\'s result rejects', async() => {
      const error = new Error('DeleteInsert error');
      jest.spyOn(mediatorUpdateQuads, 'mediate').mockResolvedValue({
        execute: () => Promise.reject(error),
      });

      const op = {
        operation: AF.createDeleteInsert(),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).rejects.toBe(error);
    });

    it('should run with insert and where without matches', async() => {
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 0 }),
        operated: arg,
        type: 'bindings',
        variables: [ '?a' ],
      });

      const op = {
        operation: AF.createDeleteInsert(undefined, [
          AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.variable('a')),
        ], AF.createBgp([])), // Dummy operation
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert)).resolves.toEqual([]);
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete).toBeUndefined();
    });

    it('should run with delete and where without matches', async() => {
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 0 }),
        operated: arg,
        type: 'bindings',
        variables: [ '?a' ],
      });

      const op = {
        operation: AF.createDeleteInsert([
          AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.variable('a')),
        ], undefined, AF.createBgp([])), // Dummy operation
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      expect(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert).toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete)).resolves.toEqual([]);
    });

    it('should run with insert, delete and where without matches', async() => {
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 0 }),
        operated: arg,
        type: 'bindings',
        variables: [ '?a' ],
      });

      const op = {
        operation: AF.createDeleteInsert(
          [ AF.createPattern(DF.namedNode('s2'), DF.namedNode('p2'), DF.variable('a')) ],
          [ AF.createPattern(DF.namedNode('s1'), DF.namedNode('p1'), DF.variable('a')) ],
          AF.createBgp([]), // Dummy operation
        ),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = <IQueryOperationResultVoid> await actor.run(op, undefined);
      expect(output.type).toBe('void');
      await expect(output.execute()).resolves.toBeUndefined();
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamInsert)).resolves.toEqual([]);
      await expect(arrayifyStream(mediatorUpdateQuads.mediate.mock.calls[0][0].quadStreamDelete)).resolves.toEqual([]);
    });

    it('should evaluate the where clause completely before producing quads', async() => {
      const where = new ArrayIterator([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
      ], { autoStart: false });
      mediatorQueryOperation.mediate = () => Promise.resolve({ type: 'bindings', bindingsStream: where });
      const op = {
        operation: AF.createDeleteInsert(
          [ AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.variable('a')) ],
          [ AF.createPattern(DF.namedNode('s'), DF.namedNode('q'), DF.variable('a')) ],
          AF.createBgp([]), // Dummy operation
        ),
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await actor.run(op, undefined);
      const { quadStreamDelete, quadStreamInsert } = mediatorUpdateQuads.mediate.mock.calls[0][0];
      // Nothing is evaluated before quads are read
      expect(where.done).toBe(false);
      const first = await new Promise(resolve => quadStreamDelete.once('data', resolve));
      expect(first).toEqualRdfQuad(DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.literal('1')));
      expect(where.done).toBe(true);
      await expect(arrayifyStream(quadStreamInsert)).resolves.toBeRdfIsomorphic([
        DF.quad(DF.namedNode('s'), DF.namedNode('q'), DF.literal('1')),
        DF.quad(DF.namedNode('s'), DF.namedNode('q'), DF.literal('2')),
      ]);
    });

    it('should pass on errors of the where clause', async() => {
      const where = new TransformIterator(() => Promise.reject(new Error('where failed')), { autoStart: false });
      await expect(arrayifyStream(ActorQueryOperationUpdateDeleteInsert.evaluatedFirst(<any> where)))
        .rejects.toThrow('where failed');
    });
  });
});
