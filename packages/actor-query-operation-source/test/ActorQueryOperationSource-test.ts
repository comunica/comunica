import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type {
  Bindings,
  IActionContext,
  IQueryOperationResultBindings,
  IQueryOperationResultBoolean,
  IQueryOperationResultQuads,
  IQueryOperationResultVoid,
  IQuerySourceWrapper,
  IPhysicalQueryPlanLogger,
  IPhysicalQueryPlanNode,
} from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { ArrayIterator, TransformIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationSource } from '../lib/ActorQueryOperationSource';
import 'jest-rdf';
import '@comunica/utils-jest';

const AF = new AlgebraFactory();
const DF = new DataFactory();
const BF = new BindingsFactory(DF);

describe('ActorQueryOperationSource', () => {
  let bus: any;

  let ctx: IActionContext;
  let source1: IQuerySourceWrapper;

  beforeEach(() => {
    ctx = new ActionContext();
    bus = new Bus({ name: 'bus' });
    source1 = <any> {
      source: {
        referenceValue: 'source1',
        queryBindings: jest.fn(() => {
          const bindingsStream = new ArrayIterator([], { autoStart: false });
          bindingsStream.setProperty('metadata', { cardinality: { value: 10 }, variables: []});
          return bindingsStream;
        }),
        queryQuads: jest.fn(() => {
          const quadStream = new ArrayIterator([], { autoStart: false });
          quadStream.setProperty('metadata', { cardinality: { value: 10 }});
          return quadStream;
        }),
        async queryBoolean() {
          return true;
        },
        async queryVoid() {
          // Do nothing
        },
      },
    };
  });

  describe('An ActorQueryOperationSource instance', () => {
    let actor: ActorQueryOperationSource;

    beforeEach(() => {
      actor = new ActorQueryOperationSource({ name: 'actor', bus });
    });

    describe('test', () => {
      it('should handle operations with top-level source', async() => {
        await expect(actor.test({
          context: new ActionContext(),
          operation: assignOperationSource(AF.createNop(), <any>{
            source: {
              getSelectorShape() {
                return {
                  type: 'operation',
                  operation: {
                    operationType: 'wildcard',
                  },
                };
              },
            },
          }),
        })).resolves.toPassTest({ httpRequests: 1 });
      });

      it('should not handle operations with top-level source that does not accept the operation', async() => {
        await expect(actor.test({
          context: new ActionContext(),
          operation: assignOperationSource(AF.createNop(), <any>{
            source: {
              getSelectorShape() {
                return {
                  type: 'operation',
                  operation: {
                    operationType: 'type',
                    type: 'abc',
                  },
                };
              },
            },
          }),
        }))
          .resolves.toFailTest(`Actor actor does not accept the operation nop.`);
      });

      it('should request the selector shape in the context of the source', async() => {
        const getSelectorShape = jest.fn(() => ({ type: 'operation', operation: { operationType: 'wildcard' }}));
        const sourceContext = new ActionContext({ key: 'value' });
        await expect(actor.test({
          context: new ActionContext(),
          operation: assignOperationSource(AF.createNop(), <any>{
            source: { getSelectorShape },
            context: sourceContext,
          }),
        })).resolves.toPassTest({ httpRequests: 1 });
        expect(getSelectorShape).toHaveBeenCalledWith(new ActionContext({ key: 'value' }));
      });

      it('should not handle operations without top-level source', async() => {
        await expect(actor.test({ context: new ActionContext(), operation: AF.createNop() }))
          .resolves.toFailTest(`Actor actor requires an operation with source annotation.`);
      });
    });

    describe('run over a silent source', () => {
      const DFF = DF;

      function silentSource(makeStream: () => any): IQuerySourceWrapper {
        return <any> {
          source: { referenceValue: 'silent', queryBindings: jest.fn(makeStream) },
          context: new ActionContext({ [KeysQueryOperation.silent.name]: true }),
        };
      }

      function silentContext(): IActionContext {
        return new ActionContext({ [KeysInitQuery.dataFactory.name]: DFF });
      }

      it('should pass results through when the source succeeds', async() => {
        const wrapper = silentSource(() => {
          const stream = new ArrayIterator(
            [ BF.bindings([[ DFF.variable('x'), DFF.literal('1') ]]) ],
            { autoStart: false },
          );
          stream.setProperty('metadata', { cardinality: { type: 'exact', value: 1 }, variables: []});
          return stream;
        });
        const output = <IQueryOperationResultBindings> await actor.run({
          context: silentContext(),
          operation: assignOperationSource(AF.createNop(), <any> wrapper),
        });
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { type: 'exact', value: 1 },
          variables: [],
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DFF.variable('x'), DFF.literal('1') ]]),
        ]);
      });

      it('should pass results through when the source produces them asynchronously', async() => {
        const wrapper = silentSource(() => {
          const stream = new TransformIterator<any>(
            () => new Promise(resolve => setImmediate(() => resolve(
              new ArrayIterator([ BF.bindings([[ DFF.variable('x'), DFF.literal('1') ]]) ], { autoStart: false }),
            ))),
            { autoStart: false },
          );
          stream.setProperty('metadata', { cardinality: { type: 'exact', value: 1 }, variables: []});
          return stream;
        });
        const output = <IQueryOperationResultBindings> await actor.run({
          context: silentContext(),
          operation: assignOperationSource(AF.createNop(), <any> wrapper),
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DFF.variable('x'), DFF.literal('1') ]]),
        ]);
      });

      it('should destroy the stream of the source when its output is destroyed', async() => {
        const stream = new ArrayIterator(
          [ BF.bindings([[ DFF.variable('x'), DFF.literal('1') ]]) ],
          { autoStart: false },
        );
        stream.setProperty('metadata', { cardinality: { type: 'exact', value: 1 }, variables: []});
        const wrapper = silentSource(() => stream);
        const output = <IQueryOperationResultBindings> await actor.run({
          context: silentContext(),
          operation: assignOperationSource(AF.createNop(), <any> wrapper),
        });
        output.bindingsStream.destroy();
        expect(stream.destroyed).toBe(true);
      });

      it('should emit a single empty solution when the source errors', async() => {
        const wrapper = silentSource(() =>
          new TransformIterator(() => Promise.reject(new Error('Source down')), { autoStart: false }));
        const output = <IQueryOperationResultBindings> await actor.run({
          context: silentContext(),
          operation: assignOperationSource(AF.createNop(), <any> wrapper),
        });
        await expect(output.bindingsStream).toEqualBindingsStream([ BF.bindings() ]);
        await expect(output.metadata()).resolves.toEqual({
          state: expect.anything(),
          cardinality: { type: 'exact', value: 1 },
          variables: [],
        });
      });

      it('should keep results emitted before the source errors', async() => {
        const wrapper = silentSource(() => {
          const stream = new ArrayIterator(
            [ BF.bindings([[ DFF.variable('x'), DFF.literal('1') ]]) ],
            { autoStart: false },
          );
          stream.setProperty('metadata', { cardinality: { type: 'exact', value: 1 }, variables: []});
          stream.on('end', () => stream.emit('error', new Error('Source down')));
          return stream;
        });
        const output = <IQueryOperationResultBindings> await actor.run({
          context: silentContext(),
          operation: assignOperationSource(AF.createNop(), <any> wrapper),
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DFF.variable('x'), DFF.literal('1') ]]),
        ]);
      });
    });

    describe('run', () => {
      it('should handle sliced construct operations', async() => {
        const opIn = assignOperationSource(
          AF.createSlice(AF.createConstruct(AF.createNop(), []), 1),
          source1,
        );
        const result: IQueryOperationResultQuads = <any> await actor.run({ operation: opIn, context: ctx });
        expect(result.type).toBe('quads');
        await expect(result.metadata()).resolves.toEqual({ cardinality: { value: 10 }});
        await expect(result.quadStream.toArray()).resolves.toBeRdfIsomorphic([]);
      });

      it('should handle sliced from construct operations', async() => {
        const opIn = assignOperationSource(
          AF.createSlice(AF.createFrom(
            AF.createConstruct(AF.createNop(), []),
            [],
            [],
          ), 1),
          source1,
        );
        const result: IQueryOperationResultQuads = <any> await actor.run({ operation: opIn, context: ctx });
        expect(result.type).toBe('quads');
        await expect(result.metadata()).resolves.toEqual({ cardinality: { value: 10 }});
        await expect(result.quadStream.toArray()).resolves.toBeRdfIsomorphic([]);
      });

      it('should handle construct operations', async() => {
        const opIn = assignOperationSource(AF.createConstruct(AF.createNop(), []), source1);
        const result: IQueryOperationResultQuads = <any> await actor.run({ operation: opIn, context: ctx });
        expect(result.type).toBe('quads');
        await expect(result.metadata()).resolves.toEqual({ cardinality: { value: 10 }});
        await expect(result.quadStream.toArray()).resolves.toBeRdfIsomorphic([]);
      });

      it('should handle ask operations', async() => {
        const opIn = assignOperationSource(AF.createAsk(AF.createNop()), source1);
        const result: IQueryOperationResultBoolean = <any> await actor.run({ operation: opIn, context: ctx });
        expect(result.type).toBe('boolean');
        await expect(result.execute()).resolves.toBe(true);
      });

      describe('for update operations', () => {
        it('should handle composite updates', async() => {
          const opIn = assignOperationSource(AF.createCompositeUpdate([]), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle delete insert', async() => {
          const opIn = assignOperationSource(AF.createDeleteInsert([], []), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle load', async() => {
          const opIn = assignOperationSource(AF.createLoad(DF.namedNode('s')), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle clear', async() => {
          const opIn = assignOperationSource(AF.createClear(DF.namedNode('s')), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle create', async() => {
          const opIn = assignOperationSource(AF.createCreate(DF.namedNode('s')), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle drop', async() => {
          const opIn = assignOperationSource(AF.createDrop(DF.namedNode('s')), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle add', async() => {
          const opIn = assignOperationSource(AF.createAdd('DEFAULT', DF.namedNode('s')), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle move', async() => {
          const opIn = assignOperationSource(AF.createMove('DEFAULT', DF.namedNode('s')), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });

        it('should handle copy', async() => {
          const opIn = assignOperationSource(AF.createCopy('DEFAULT', DF.namedNode('s')), source1);
          const result: IQueryOperationResultVoid = <any> await actor.run({ operation: opIn, context: ctx });
          expect(result.type).toBe('void');
          await result.execute();
        });
      });

      it('should handle bindings operations', async() => {
        const opIn = assignOperationSource(AF.createNop(), source1);
        const result: IQueryOperationResultBindings = <any> await actor.run({ operation: opIn, context: ctx });
        expect(result.type).toBe('bindings');
        await expect(result.metadata()).resolves.toEqual({
          cardinality: { value: 10 },

          variables: [],
        });
        await expect(result.bindingsStream).toEqualBindingsStream([]);
      });

      it('should tighten the variables of bindings operations with the analysis mediator', async() => {
        jest.spyOn(source1.source, 'queryBindings').mockImplementation(() => {
          const bindingsStream = new ArrayIterator<Bindings>([], { autoStart: false });
          bindingsStream.setProperty('metadata', {
            cardinality: { value: 10 },
            variables: [{ variable: DF.variable('x'), canBeUndef: true }],
          });
          return bindingsStream;
        });
        const mediator: any = {
          mediate: async(action: object) => ({ ...action, value: [{ variable: DF.variable('x'), canBeUndef: false }]}),
        };
        actor = new ActorQueryOperationSource({ name: 'actor', bus, mediatorAnalyzeQueryOperation: mediator });
        const opIn = assignOperationSource(AF.createNop(), source1);
        const result: IQueryOperationResultBindings = <any> await actor.run({ operation: opIn, context: ctx });
        await expect(result.metadata()).resolves.toEqual({
          cardinality: { value: 10 },
          variables: [{ variable: DF.variable('x'), canBeUndef: false }],
        });
      });

      it('should handle sliced bindings operations', async() => {
        const opIn = assignOperationSource(AF.createSlice(AF.createNop(), 1), source1);
        const result: IQueryOperationResultBindings = <any> await actor.run({ operation: opIn, context: ctx });
        expect(result.type).toBe('bindings');
        await expect(result.metadata()).resolves.toEqual({
          cardinality: { value: 10 },

          variables: [],
        });
        await expect(result.bindingsStream).toEqualBindingsStream([]);
      });

      it('should handle bindings operations and invokes the logger', async() => {
        const parentNode: IPhysicalQueryPlanNode = <any> { id: 'parent' };
        const planNode: IPhysicalQueryPlanNode = {
          appendMetadata: jest.fn(),
          adoptInput: jest.fn(),
          setOutput: jest.fn(),
        };
        const logger: IPhysicalQueryPlanLogger = {
          logOperation: jest.fn().mockReturnValue(planNode),
          finalize: jest.fn(),
          getNodeForOutput: jest.fn(),
          toJson: jest.fn(),
        };
        ctx = new ActionContext({
          [KeysInitQuery.physicalQueryPlanLogger.name]: logger,
          [KeysInitQuery.physicalQueryPlanNode.name]: parentNode,
        });

        const opIn = assignOperationSource(AF.createNop(), source1);
        const result: IQueryOperationResultBindings = <any> await actor.run({ operation: opIn, context: ctx });
        expect(result.type).toBe('bindings');
        await expect(result.metadata()).resolves.toEqual({
          cardinality: { value: 10 },

          variables: [],
        });
        await expect(result.bindingsStream).toEqualBindingsStream([]);

        expect(logger.logOperation).toHaveBeenCalledWith({
          logicalOperator: 'nop',
          parentNode,
          actor: 'actor',
          operation: opIn,
        });
        expect(planNode.setOutput).toHaveBeenCalledWith(result);
      });

      it('should log the operations that the source handles itself', async() => {
        const parentNode: IPhysicalQueryPlanNode = <any> { id: 'parent' };
        const planNode: IPhysicalQueryPlanNode = {
          appendMetadata: jest.fn(),
          adoptInput: jest.fn(),
          setOutput: jest.fn(),
        };
        const logger: IPhysicalQueryPlanLogger = {
          logOperation: jest.fn().mockReturnValue(planNode),
          getNodeForOutput: jest.fn(),
          finalize: jest.fn(),
          toJson: jest.fn(),
        };
        ctx = new ActionContext({
          [KeysInitQuery.physicalQueryPlanLogger.name]: logger,
          [KeysInitQuery.physicalQueryPlanNode.name]: parentNode,
        });

        const pattern = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));
        const opIn = assignOperationSource(AF.createProject(AF.createJoin([ pattern ]), []), source1);
        await actor.run({ operation: opIn, context: ctx });

        expect(logger.logOperation).toHaveBeenCalledWith({
          logicalOperator: 'join',
          parentNode: planNode,
          actor: 'actor',
          operation: (<any> opIn).input,
          metadata: { delegated: true },
        });
        expect(logger.logOperation).toHaveBeenCalledWith({
          logicalOperator: 'pattern',
          parentNode: planNode,
          actor: 'actor',
          operation: pattern,
          metadata: { delegated: true },
        });
      });
    });
  });
});
