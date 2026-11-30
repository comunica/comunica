import { ActorFunctionFactoryTermStrLen } from '@comunica/actor-function-factory-term-str-len';
import { createTermCompMediator } from '@comunica/actor-term-comparator-factory-expression-evaluator/test/util';
import type { MediatorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import { ActorQueryOperation } from '@comunica/bus-query-operation';
import type { MediatorTermComparatorFactory } from '@comunica/bus-term-comparator-factory';
import { KeysQueryOperation } from '@comunica/context-entries';
import { Bus } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import type { Algebra } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import * as sparqlee from '@comunica/utils-expression-evaluator';
import {
  createFuncMediator,
  getMockEEActionContext,
  getMockMediatorExpressionEvaluatorFactory,
} from '@comunica/utils-jest';
import { getSafeBindings } from '@comunica/utils-query-operation';
import arrayifyStream from 'arrayify-stream';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationOrderBy } from '../lib/ActorQueryOperationOrderBy';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory(DF);
const mediatorFunctionFactory = createFuncMediator([
  args => new ActorFunctionFactoryTermStrLen(args),
], {});

describe('ActorQueryOperationOrderBy with mixed term types', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('http://example.com/a') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.namedNode('http://example.com/b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.blankNode('a') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.blankNode('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('11') ],
          ]),
          BF.bindings([]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };
    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory: createFuncMediator([], {}),
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorExpressionEvaluatorFactory,
        mediatorTermComparatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
    });

    it('should sort as an ascending undefined < blank node < named node < literal', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('a') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('http://example.com/a') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('http://example.com/b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('11') ],
        ]),
      ]);
    });

    it('should sort as an descending undefined < blank node < named node < literal', async() => {
      const op: any = {
        operation: AF.createOrderBy(AF.createNop(), [ descOrderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('11') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('http://example.com/b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('http://example.com/a') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('b') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.blankNode('a') ],
        ]),
        BF.bindings([]),
      ]);
    });
  });
});

describe('ActorQueryOperationOrderBySparqlee', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('a'), DF.literal('22') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('333') ]]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };

    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('The ActorQueryOperationOrderBy module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationOrderBy).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationOrderBy constructor', () => {
      expect(new (<any>ActorQueryOperationOrderBy)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(<any>ActorQueryOperationOrderBy);
      expect(new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorExpressionEvaluatorFactory,
        mediatorTermComparatorFactory,
      }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationOrderBy objects without \'new\'', () => {
      expect(() => {
        (<any>ActorQueryOperationOrderBy)();
      }).toThrow(`Class constructor ActorQueryOperationOrderBy cannot be invoked without 'new'`);
    });
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let orderB: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;
    let orderA1: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorExpressionEvaluatorFactory,
        mediatorTermComparatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      orderB = AF.createTermExpression(DF.variable('b'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
      orderA1 = AF.createOperatorExpression('strlen', [ orderA ]);
    });

    it('should test on orderby', async() => {
      const op: any = { operation: { type: 'orderby', expressions: []}, context };
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should test on a descending orderby', async() => {
      const op: any = { operation: { type: 'orderby', expressions: [ descOrderA ]}, context };
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should test on multiple expressions', async() => {
      const op: any = {
        operation: { type: 'orderby', expressions: [ orderA, descOrderA, orderA1 ]},
        context,
      };
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should not test on non-orderby', async() => {
      const op: any = { operation: { type: 'some-other-type' }, context };
      await expect(actor.test(op)).resolves.toFailTest(`Actor actor only supports orderby operations, but got some-other-type`);
    });

    it('should test but not run on unsupported operators', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createBgp([]), [ AF.createOperatorExpression('DUMMY', []) ]),
        context,
      };
      await expect(actor.test(op)).resolves.toPassTestVoid();
      await expect(actor.run(op, undefined)).rejects.toThrow(
        `No actors are able to reply to a message`,
      );
    });

    it('should run', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      await expect(getSafeBindings(output).metadata()).resolves
        .toEqual({ cardinality: 3 });
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('22') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('333') ]]),
      ]);
    });

    it('should not end before its results are read', async() => {
      mediatorQueryOperation.mediate = (arg: any) => {
        // An input that ends without being read
        const bindingsStream = new ArrayIterator([], { autoStart: false });
        bindingsStream.close();
        return Promise.resolve({
          bindingsStream,
          metadata: () => Promise.resolve({ cardinality: 0 }),
          operated: arg,
          type: 'bindings',
          variables: [ DF.variable('a') ],
        });
      };
      for (const expressions of [[ orderA ], [ orderA, orderB ]]) {
        const op: any = { operation: { type: 'orderby', input: {}, expressions }, context };
        const output = await actor.run(op, undefined);
        const { bindingsStream } = getSafeBindings(output);
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(bindingsStream.done).toBe(false);
        await expect(arrayifyStream(bindingsStream)).resolves.toEqual([]);
      }
    });

    it('should not keep the term order of its input', async() => {
      const mediate = mediatorQueryOperation.mediate;
      mediatorQueryOperation.mediate = async(arg: any) => ({
        ...await mediate(arg),
        metadata: async() => ({
          cardinality: 3,
          termOrder: [{ term: DF.variable('a'), direction: 'asc' }],
          canSeek: true,
        }),
      });
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      await expect(getSafeBindings(output).metadata()).resolves
        .toEqual({ cardinality: 3, termOrder: undefined, canSeek: undefined });
    });

    it('should only emit the first results when a sort limit was pushed down', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ], metadata: { sortLimit: 2 }},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('22') ]]),
      ]);
    });

    it('should not pass a limit indicator to its input', async() => {
      const spy = jest.spyOn(mediatorQueryOperation, 'mediate');
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ]},
        context: context.set(KeysQueryOperation.limitIndicator, 1),
      };
      await actor.run(op, undefined);
      expect((<any> spy.mock.calls[0][0]).context.has(KeysQueryOperation.limitIndicator)).toBe(false);
    });

    it('should run with a window', async() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        window: 1,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      await expect(getSafeBindings(output).metadata()).resolves
        .toEqual({ cardinality: 3 });
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([[ DF.variable('a'), DF.literal('22') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('333') ]]),
      ]);
    });

    it('should run operator expressions', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA1 ]},
        context,
      };
      const output = await actor.run(op, undefined);
      await expect(getSafeBindings(output).metadata()).resolves
        .toEqual({ cardinality: 3 });
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('22') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('333') ]]),
      ]);
    });

    it('should run descend', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ descOrderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      await expect(getSafeBindings(output).metadata()).resolves
        .toEqual({ cardinality: 3 });
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([[ DF.variable('a'), DF.literal('333') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('22') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
      ]);
    });

    it('should ignore undefined results', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderB ]},
        context,
      };
      const output = await actor.run(op, undefined);
      await expect(getSafeBindings(output).metadata()).resolves
        .toEqual({ cardinality: 3 });
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([[ DF.variable('a'), DF.literal('22') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('333') ]]),
      ]);
    });

    it.each([
      [ 'a single expression', () => [ orderB ] ],
      [ 'multiple expressions', () => [ orderB, orderA ] ],
    ])('should emit a single error and end on a hard erroring expression for %s', async(_, getExpressions) => {
      // Mock the expression error test so we can force 'a programming error' and test the branch
      Object.defineProperty(sparqlee, 'isExpressionError', { writable: true });
      const isExpressionError = jest.fn(() => false);
      (<any>sparqlee).isExpressionError = isExpressionError;
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: getExpressions() },
        context,
      };
      const { bindingsStream } = getSafeBindings(await actor.run(op, undefined));
      const onData = jest.fn();
      const onError = jest.fn();
      bindingsStream.on('data', onData);
      bindingsStream.on('error', onError);
      await new Promise(resolve => bindingsStream.once('end', resolve));

      expect(onError).toHaveBeenCalledTimes(1);
      expect(isExpressionError).toHaveBeenCalledTimes(1);
      expect(onData).not.toHaveBeenCalled();
    });

    it('should not emit a hard error once the consumer has destroyed the sorted stream', async() => {
      let rejectEvaluation: (error: Error) => void = () => {};
      const evaluate = jest.fn(() => new Promise((_, reject) => {
        rejectEvaluation = reject;
      }));
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorExpressionEvaluatorFactory: <any> { mediate: async() => ({ evaluate }) },
        mediatorTermComparatorFactory,
      });
      const op: any = { operation: { type: 'orderby', input: {}, expressions: [ orderA ]}, context };
      const { bindingsStream } = getSafeBindings(await actor.run(op, undefined));
      const onError = jest.fn();
      bindingsStream.on('error', onError);
      bindingsStream.on('data', jest.fn());
      await new Promise(resolve => setImmediate(resolve));
      expect(evaluate).toHaveBeenCalledTimes(1);

      bindingsStream.destroy();
      rejectEvaluation(new Error('hard error'));
      await new Promise(resolve => setImmediate(resolve));

      expect(onError).not.toHaveBeenCalled();
    });
  });
});

describe('ActorQueryOperationOrderBy with multiple comparators', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.literal('Vermeulen') ],
            [ DF.variable('b'), DF.literal('Jos') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('Bosmans') ],
            [ DF.variable('b'), DF.literal('Jos') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('Vermeulen') ],
            [ DF.variable('b'), DF.literal('Ben') ],
          ]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a'), DF.variable('b') ],
      }),
    };

    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance multiple comparators', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let orderB: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;
    let descOrderB: Algebra.OperatorExpression;
    let orderA1: Algebra.OperatorExpression;
    let orderB1: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      orderB = AF.createTermExpression(DF.variable('b'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
      descOrderB = AF.createOperatorExpression('desc', [ orderB ]);
      orderA1 = AF.createOperatorExpression('strlen', [ orderA ]);
      orderB1 = AF.createOperatorExpression('strlen', [ orderB ]);
    });

    it('should order A', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
      ]);
    });

    it('should order B', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderB ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
      ]);
    });

    it('should order priority B descending and secondary A ascending', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ descOrderB, orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
      ]);
    });

    it('should only emit the first results when a sort limit was pushed down', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderB, orderA ], metadata: { sortLimit: 2 }},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
      ]);
    });

    it('should emit nothing for a pushed down sort limit of 0', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderB, orderA ], metadata: { sortLimit: 0 }},
        context,
      };
      const output = await actor.run(op, undefined);
      await expect(arrayifyStream(getSafeBindings(output).bindingsStream)).resolves.toEqual([]);
    });

    it('should order priority B and secondary A, ascending', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderB, orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
      ]);
    });

    it('descending order A multiple orderby', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ descOrderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
      ]);
    });

    it('descending order B multiple orderby', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ descOrderB ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
      ]);
    });

    it('strlen orderby with multiple comparators', async() => {
      // Priority goes to orderB1 then we secondarily sort by orderA1
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderB1, orderA1 ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('Bosmans') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Jos') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('Vermeulen') ],
          [ DF.variable('b'), DF.literal('Ben') ],
        ]),
      ]);
    });
  });
});

describe('ActorQueryOperationOrderBy with integer type', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('2', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
          ]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };

    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
    });

    it('should sort as an ascending integer', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ orderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
      ]);
    });

    it('should sort as an descending integer', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ descOrderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
      ]);
    });
  });
});

describe('ActorQueryOperationOrderBy with double type', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.literal('1.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('11.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
          ]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ '?a' ],
      }),
    };

    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
    });

    it('should sort as an ascending double', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ orderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('1.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('11.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
      ]);
    });

    it('should sort as an descending double', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ descOrderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('11.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('1.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
      ]);
    });
  });
});

describe('ActorQueryOperationOrderBy with decimal type', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('2', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
          ]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };

    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
    });

    it('should sort as an ascending decimal', async() => {
      const op: any = {
        operation: { type: 'orderby', input: {}, expressions: [ orderA ]},
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
        ]),
      ]);
    });

    it('should sort as an descending decimal', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ descOrderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal')) ],
        ]),
      ]);
    });
  });
});

describe('ActorQueryOperationOrderBy with float type', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.literal('1.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('11.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
          ]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };
    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
    });

    it('should sort as an ascending float', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ orderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('1.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('11.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
        ]),
      ]);
    });

    it('should sort as an descending float', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ descOrderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('11.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('1.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#float')) ],
        ]),
      ]);
    });
  });
});

describe('ActorQueryOperationOrderBy with mixed literal types', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#string')) ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
          ]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };
    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;
    let descOrderA: Algebra.OperatorExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
      descOrderA = AF.createOperatorExpression('desc', [ orderA ]);
    });

    it('should sort as an ascending integer', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ orderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#string')) ],
        ]),
      ]);
    });

    it('should sort as an descending integer', async() => {
      const op = {
        operation: AF.createOrderBy(AF.createNop(), [ descOrderA ]),
        context,
      };
      const output = await actor.run(op, undefined);
      const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
      expect(array).toMatchObject([
        BF.bindings([
          [ DF.variable('a'), DF.literal('11', DF.namedNode('http://www.w3.org/2001/XMLSchema#string')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('2.0e6', DF.namedNode('http://www.w3.org/2001/XMLSchema#double')) ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#integer')) ],
        ]),
      ]);
    });
  });
});

describe('Another ActorQueryOperationOrderBy with mixed types', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  let mediatorTermComparatorFactory: MediatorTermComparatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([
            [ DF.variable('a'), DF.variable('a') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.variable('b') ],
          ]),
          BF.bindings([
            [ DF.variable('a'), DF.variable('c') ],
          ]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({ cardinality: 3 }),
        operated: arg,
        type: 'bindings',
        variables: [ DF.variable('a') ],
      }),
    };

    mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
      mediatorFunctionFactory,
    });
    mediatorTermComparatorFactory = createTermCompMediator();
    context = getMockEEActionContext();
  });

  describe('An ActorQueryOperationOrderBy instance', () => {
    let actor: ActorQueryOperationOrderBy;
    let orderA: Algebra.TermExpression;

    beforeEach(() => {
      actor = new ActorQueryOperationOrderBy({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorTermComparatorFactory,
        mediatorExpressionEvaluatorFactory,
      });
      orderA = AF.createTermExpression(DF.variable('a'));
    });

    it('should not sort since its not a literal ascending', async() => {
      try {
        const op = {
          operation: AF.createOrderBy(AF.createNop(), [ orderA ]),
          context,
        };
        const output = await actor.run(op, undefined);
        const array = await arrayifyStream(getSafeBindings(output).bindingsStream);
        expect(array).toBeFalsy();
      } catch {
        // Is valid
      }
    });
  });
});
