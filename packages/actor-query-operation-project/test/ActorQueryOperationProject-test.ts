import { ActorQueryOperation } from '@comunica/bus-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { BlankNodeBindingsScoped, BlankNodeScoped } from '@comunica/utils-data-factory';
import { getSafeBindings } from '@comunica/utils-query-operation';
import { ArrayIterator, SingletonIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationProject } from '../lib/ActorQueryOperationProject';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);

describe('ActorQueryOperationProject', () => {
  let bus: any;
  let mediatorQueryOperation: any;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new SingletonIterator(BF.bindings([
          [ DF.variable('a'), DF.literal('A') ],
          [ DF.variable('delet'), DF.literal('deleteMe') ],
        ])),
        metadata: async() => ({
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('delet'), canBeUndef: false },
          ],
        }),
        operated: arg,
        type: 'bindings',
      }),
    };
  });

  describe('The ActorQueryOperationProject module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationProject).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationProject constructor', () => {
      expect(new (<any> ActorQueryOperationProject)({ name: 'actor', bus })).toBeInstanceOf(ActorQueryOperationProject);
      expect(new (<any> ActorQueryOperationProject)({ name: 'actor', bus })).toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationProject objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperationProject)();
      }).toThrow(TypeError);
    });
  });

  describe('An ActorQueryOperationProject instance', () => {
    let actor: ActorQueryOperationProject;

    beforeEach(() => {
      actor = new ActorQueryOperationProject({ name: 'actor', bus, mediatorQueryOperation });
    });

    it('should test on projects', async() => {
      const op: any = {
        operation: { type: 'project', input: 'in' },
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should not test on non-projects', async() => {
      const op: any = {
        operation: { type: 'bgp', input: 'in' },
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await expect(actor.test(op)).resolves.toFailTest(`Actor actor only supports project operations, but got bgp`);
    });

    it('should tighten the variables of its output with the analysis of its inputs', async() => {
      const mediatorQueryOperationUndef: any = {
        mediate: async() => ({
          type: 'bindings',
          bindingsStream: new ArrayIterator([], { autoStart: false }),
          metadata: async() => ({
            cardinality: { type: 'exact', value: 0 },
            variables: [{ variable: DF.variable('a'), canBeUndef: true }],
          }),
        }),
      };
      const mediatorAnalyzeQueryOperation: any = {
        mediate: jest.fn(async() => ({ value: [{ variable: DF.variable('a'), canBeUndef: false }]})),
      };
      actor = new ActorQueryOperationProject({
        name: 'actor',
        bus,
        mediatorQueryOperation: mediatorQueryOperationUndef,
        mediatorAnalyzeQueryOperation,
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toMatchObject({
        variables: [{ variable: DF.variable('a'), canBeUndef: false }],
      });
      expect([ ...mediatorAnalyzeQueryOperation.mediate.mock.calls[0][0].inputValues.keys() ]).toEqual([ 'in' ]);
    });

    it('should run on a stream with variables that should not be deleted or are missing', async() => {
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a'), DF.variable('delet') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
          { variable: DF.variable('delet'), canBeUndef: false },
        ]});
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.literal('A') ],
          [ DF.variable('delet'), DF.literal('deleteMe') ],
        ]),
      ]);
    });

    it('should run on a stream with variables that should be deleted', async() => {
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]});
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.literal('A') ],
        ]),
      ]);
    });

    it('should pass bindings through unchanged when nothing is deleted or rescoped', async() => {
      const bindings = BF.bindings([
        [ DF.variable('a'), DF.literal('A') ],
        [ DF.variable('delet'), DF.blankNode('b') ],
      ]);
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new SingletonIterator(bindings),
        metadata: async() => ({
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('delet'), canBeUndef: false },
          ],
        }),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a'), DF.variable('delet') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      const results = await output.bindingsStream.toArray();
      expect(results).toHaveLength(1);
      expect(results[0]).toBe(bindings);
    });

    it('should run on a stream with multiple variables that should be deleted', async() => {
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.literal('A1') ],
            [ DF.variable('b'), DF.literal('B1') ],
            [ DF.variable('c'), DF.literal('C1') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('A2') ],
            [ DF.variable('c'), DF.literal('C2') ],
          ]),
        ], { autoStart: false }),
        metadata: async() => ({
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: true },
            { variable: DF.variable('c'), canBeUndef: false },
          ],
        }),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.literal('A1') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('A2') ],
        ]),
      ]);
    });

    it('should handle on a stream with variables that should be deleted and are missing', async() => {
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a'), DF.variable('missing') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };

      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        variables: [
          { variable: DF.variable('a'), canBeUndef: false },
          { variable: DF.variable('missing'), canBeUndef: true },
        ],
      });
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.literal('A') ],
        ]),
      ]);
    });

    it('should run on a stream with equal blank nodes across bindings', async() => {
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.blankNode('a') ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.blankNode('a') ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.blankNode('a') ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
        ], { autoStart: false }),
        metadata: async() => ({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]}),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]});
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('a') ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('a') ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('a') ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
      ]);
    });

    it('should run on a stream with equal scoped blank nodes across bindings', async() => {
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), new BlankNodeScoped('a', DF.namedNode('A')) ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), new BlankNodeScoped('a', DF.namedNode('B')) ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), new BlankNodeScoped('a', DF.namedNode('C')) ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
        ], { autoStart: false }),
        metadata: async() => ({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]}),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]});
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), new BlankNodeScoped('a', DF.namedNode('A')) ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), new BlankNodeScoped('a', DF.namedNode('B')) ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), new BlankNodeScoped('a', DF.namedNode('C')) ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
      ]);
    });

    it('should run on a stream with binding-scoped blank nodes across bindings', async() => {
      const freshDataFactory = new DataFactory({ blankNodePrefix: 'fresh_' });
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), new BlankNodeBindingsScoped('a') ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), new BlankNodeBindingsScoped('a') ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), new BlankNodeBindingsScoped('a') ],
            [ DF.variable('b'), DF.literal('b') ],
          ]),
        ], { autoStart: false }),
        metadata: async() => ({ variables: [
          { variable: DF.variable('a'), canBeUndef: true },
        ]}),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: freshDataFactory }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ variables: [
          { variable: DF.variable('a'), canBeUndef: true },
        ]});
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('fresh_0') ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('fresh_1') ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('fresh_2') ],
          [ DF.variable('b'), DF.literal('b') ],
        ]),
      ]);
    });

    it('should create distinct binding-scoped blank nodes across project operations', async() => {
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('a'), new BlankNodeBindingsScoped('a') ]]),
        ], { autoStart: false }),
        metadata: async() => ({ variables: [{ variable: DF.variable('a'), canBeUndef: false }]}),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const [ firstBindings ] = await getSafeBindings(await actor.run(op, undefined)).bindingsStream.toArray();
      const [ secondBindings ] = await getSafeBindings(await actor.run(op, undefined)).bindingsStream.toArray();
      expect(firstBindings.get(DF.variable('a'))).not.toEqual(secondBindings.get(DF.variable('a')));
    });

    it('should run on a stream with binding-scoped blank nodes in quoted triples', async() => {
      const freshDataFactory = new DataFactory({ blankNodePrefix: 'fresh_' });
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), new BlankNodeBindingsScoped('k') ],
            [ DF.variable('t'), DF.quad(new BlankNodeBindingsScoped('k'), DF.namedNode('p'), DF.literal('1')) ],
          ]),
          BF.bindings([
            [ DF.variable('t'), DF.quad(new BlankNodeBindingsScoped('k'), DF.namedNode('p'), DF.literal('2')) ],
          ]),
        ], { autoStart: false }),
        metadata: async() => ({ variables: [
          { variable: DF.variable('a'), canBeUndef: true },
          { variable: DF.variable('t'), canBeUndef: false },
        ]}),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a'), DF.variable('t') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: freshDataFactory }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('fresh_0') ],
          [ DF.variable('t'), DF.quad(DF.blankNode('fresh_0'), DF.namedNode('p'), DF.literal('1')) ],
        ]),
        BF.bindings([
          [ DF.variable('t'), DF.quad(DF.blankNode('fresh_1'), DF.namedNode('p'), DF.literal('2')) ],
        ]),
      ]);
    });

    it('should run on a stream with binding-scoped blank nodes within a single bindings object', async() => {
      const freshDataFactory = new DataFactory({ blankNodePrefix: 'fresh_' });
      mediatorQueryOperation.mediate = (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), new BlankNodeBindingsScoped('a') ],
            [ DF.variable('b'), new BlankNodeBindingsScoped('a') ],
          ]),
        ], { autoStart: false }),
        metadata: async() => ({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]}),
        operated: arg,
        type: 'bindings',
      });
      const op: any = {
        operation: { type: 'project', input: 'in', variables: [ DF.variable('a') ]},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: freshDataFactory }),
      };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]});
      expect(output.type).toBe('bindings');
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('fresh_0') ],
          [ DF.variable('b'), DF.blankNode('fresh_0') ],
        ]),
      ]);
    });
  });

  describe('ActorQueryOperationProject#hasScopedBlankNodes', () => {
    it('should be false for bindings without binding-scoped blank nodes', () => {
      expect(ActorQueryOperationProject.hasScopedBlankNodes(BF.bindings([
        [ DF.variable('a'), DF.literal('A') ],
        [ DF.variable('b'), DF.blankNode('b') ],
        [ DF.variable('c'), new BlankNodeScoped('c', DF.namedNode('urn:c')) ],
        [ DF.variable('d'), DF.quad(DF.blankNode('d'), DF.namedNode('p'), DF.literal('o')) ],
      ]))).toBe(false);
    });

    it('should be true for bindings with a binding-scoped blank node', () => {
      expect(ActorQueryOperationProject.hasScopedBlankNodes(BF.bindings([
        [ DF.variable('a'), DF.literal('A') ],
        [ DF.variable('b'), new BlankNodeBindingsScoped('b') ],
      ]))).toBe(true);
    });

    it('should be true for bindings with a binding-scoped blank node in a quoted triple', () => {
      expect(ActorQueryOperationProject.hasScopedBlankNodes(BF.bindings([
        [ DF.variable('a'), DF.quad(new BlankNodeBindingsScoped('a'), DF.namedNode('p'), DF.literal('o')) ],
      ]))).toBe(true);
    });
  });

  describe('ActorQueryOperationProject#projectTermOrder', () => {
    const a = { term: DF.variable('a'), direction: <const> 'asc' };
    const b = { term: DF.variable('b'), direction: <const> 'desc' };

    it('should keep no term order', () => {
      expect(ActorQueryOperationProject.projectTermOrder(undefined, { a: true })).toBeUndefined();
    });

    it('should keep a term order on projected variables', () => {
      expect(ActorQueryOperationProject.projectTermOrder([ a, b ], { a: true, b: true })).toEqual([ a, b ]);
    });

    it('should cut a term order at the first dropped variable', () => {
      expect(ActorQueryOperationProject.projectTermOrder([ a, b ], { a: true })).toEqual([ a ]);
    });

    it('should drop a term order that starts with a dropped variable', () => {
      expect(ActorQueryOperationProject.projectTermOrder([ b, a ], { a: true })).toBeUndefined();
    });
  });
});
