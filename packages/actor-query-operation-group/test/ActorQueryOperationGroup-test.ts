import { AverageAggregator } from '@comunica/actor-bindings-aggregator-factory-average';
import { CountAggregator } from '@comunica/actor-bindings-aggregator-factory-count';
import { GroupConcatAggregator } from '@comunica/actor-bindings-aggregator-factory-group-concat';
import { MaxAggregator } from '@comunica/actor-bindings-aggregator-factory-max';
import { MinAggregator } from '@comunica/actor-bindings-aggregator-factory-min';
import { SampleAggregator } from '@comunica/actor-bindings-aggregator-factory-sample';
import { SumAggregator } from '@comunica/actor-bindings-aggregator-factory-sum';
import { WildcardCountAggregator } from '@comunica/actor-bindings-aggregator-factory-wildcard-count';
import { ActorFunctionFactoryTermAddition } from '@comunica/actor-function-factory-term-addition';
import { ActorFunctionFactoryTermDivision } from '@comunica/actor-function-factory-term-division';
import { createTermCompMediator } from '@comunica/actor-term-comparator-factory-expression-evaluator/test/util';
import type {
  IActionBindingsAggregatorFactory,
  IActorBindingsAggregatorFactoryOutput,
  MediatorBindingsAggregatorFactory,
} from '@comunica/bus-bindings-aggregator-factory';
import type { ActorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import type { MediatorFunctionFactory } from '@comunica/bus-function-factory';
import type { IActionQueryOperation } from '@comunica/bus-query-operation';
import { ActorQueryOperation } from '@comunica/bus-query-operation';
import type { MediatorTermComparatorFactory } from '@comunica/bus-term-comparator-factory';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { Bus, ActionContext } from '@comunica/core';
import type { Bindings, IActionContext } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { SparqlOperator } from '@comunica/utils-expression-evaluator';
import {
  createFuncMediator,
  getMockEEActionContext,
  getMockEEFactory,
} from '@comunica/utils-jest';
import arrayifyStream from 'arrayify-stream';
import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationGroup } from '../lib';
import { GroupsState } from '../lib/GroupsState';

const DF = new DataFactory();
const BF = new BindingsFactory(DF, {});
const AF = new AlgebraFactory(DF);
const mediatorMergeBindingsContext: any = {
  mediate: () => ({}),
};

const simpleXYZinput = {
  type: 'bgp',
  patterns: [
    {
      subject: {
        value: 'x',
      },
      predicate: {
        value: 'y',
      },
      object: {
        value: 'z',
      },
      graph: {
        value: '',
      },
      type: 'pattern',
    },
  ],
};

const countY: Algebra.BoundAggregate = AF.createBoundAggregate(
  DF.variable('count'),
  'count',
  AF.createTermExpression(DF.variable('y')),
  false,
);

const sumZ = AF.createBoundAggregate(
  DF.variable('sum'),
  'sum',
  AF.createTermExpression(DF.variable('z')),
  false,
);

const mediatorFunctionFactory: MediatorFunctionFactory = createFuncMediator([
  args => new ActorFunctionFactoryTermAddition(args),
  args => new ActorFunctionFactoryTermDivision(args),
], {});

function getDefaultMediatorQueryOperation() {
  return {
    mediate: (arg: any) => Promise.resolve({
      bindingsStream: new ArrayIterator([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
      ], { autoStart: false }),
      metadata: () => Promise.resolve({ cardinality: { type: 'exact', value: 3 }}),
      operated: arg,
      type: 'bindings',
      variables: [ DF.variable('a') ],
    }),
  };
}

interface ICaseOptions {
  inputBindings?: Bindings[];
  groupVariables?: string[];
  inputVariables?: string[];
  aggregates?: Algebra.BoundAggregate[];
  inputOp?: any;
}
interface ICaseOutput {
  actor: ActorQueryOperationGroup;
  bus: any;
  mediatorQueryOperation: any;
  op: IActionQueryOperation;
}

async function aggregatorFactory(factory: ActorExpressionEvaluatorFactory, { expr, context }:
IActionBindingsAggregatorFactory):
  Promise<IActorBindingsAggregatorFactoryOutput> {
  const mediatorTermComparatorFactory: MediatorTermComparatorFactory = createTermCompMediator();
  context = getMockEEActionContext(context);

  const evaluator = await factory.run({
    algExpr: expr.expression,
    context,
  }, undefined);
  if (expr.aggregator === 'count') {
    if ((<Algebra.WildcardExpression>expr.expression).wildcard) {
      return new WildcardCountAggregator(evaluator, expr.distinct);
    }
    return new CountAggregator(evaluator, expr.distinct);
  }
  if (expr.aggregator === 'sum') {
    return new SumAggregator(
      evaluator,
      expr.distinct,
      context.getSafe(KeysInitQuery.dataFactory),
      await mediatorFunctionFactory.mediate({
        functionName: SparqlOperator.ADDITION,
        context,
        requireTermExpression: true,
      }),
    );
  }
  if (expr.aggregator === 'avg') {
    return new AverageAggregator(
      evaluator,
      expr.distinct,
      context.getSafe(KeysInitQuery.dataFactory),
      await mediatorFunctionFactory.mediate({
        functionName: SparqlOperator.ADDITION,
        context,
        requireTermExpression: true,
      }),
      await mediatorFunctionFactory.mediate({
        functionName: SparqlOperator.DIVISION,
        context,
        requireTermExpression: true,
      }),
    );
  }
  if (expr.aggregator === 'min') {
    return new MinAggregator(
      evaluator,
      expr.distinct,
      await mediatorTermComparatorFactory.mediate({ context }),
    );
  }
  if (expr.aggregator === 'max') {
    return new MaxAggregator(
      evaluator,
      expr.distinct,
      await mediatorTermComparatorFactory.mediate({ context }),
    );
  }
  if (expr.aggregator === 'sample') {
    return new SampleAggregator(evaluator, expr.distinct);
  }
  if (expr.aggregator === 'group_concat') {
    return new GroupConcatAggregator(
      evaluator,
      expr.distinct,
      context.getSafe(KeysInitQuery.dataFactory),
      expr.separator,
    );
  }
  throw new Error(`Unsupported aggregator ${(<any> expr).aggregator}`);
}

function constructCase(
  { inputBindings, inputVariables = [], groupVariables = [], aggregates = [], inputOp }: ICaseOptions,
): ICaseOutput {
  const bus: any = new Bus({ name: 'bus' });

  // Construct mediator
  const mediatorQueryOperation: any = inputBindings === undefined ?
    getDefaultMediatorQueryOperation() :
      {
        mediate: (arg: any) => Promise.resolve({
          bindingsStream: new ArrayIterator(inputBindings, { autoStart: false }),
          metadata: () => Promise.resolve({
            cardinality: { type: 'exact', value: inputBindings.length },
            variables: inputVariables.map(name => ({ variable: DF.variable(name), canBeUndef: false })),
          }),
          operated: arg,
          type: 'bindings',
        }),
      };

  const expressionEvaluatorFactory = getMockEEFactory({
    mediatorQueryOperation,
    mediatorFunctionFactory,
  });
  const mediatorBindingsAggregatorFactory = <MediatorBindingsAggregatorFactory> {
    async mediate(args: IActionBindingsAggregatorFactory):
    Promise<IActorBindingsAggregatorFactoryOutput> {
      return await aggregatorFactory(expressionEvaluatorFactory, args);
    },
  };
  const operation: Algebra.Group = {
    type: Algebra.Types.GROUP,
    input: inputOp,
    variables: groupVariables.map(name => DF.variable(name)) || [],
    aggregates: aggregates || [],
  };
  const op: any = { operation, context: getMockEEActionContext() };

  const actor = new ActorQueryOperationGroup({
    name: 'actor',
    bus,
    mediatorQueryOperation,
    mediatorMergeBindingsContext,
    mediatorBindingsAggregatorFactory,
  });
  return { actor, bus, mediatorQueryOperation, op };
}

function termInt(value: string) {
  return DF.literal(value, DF.namedNode('http://www.w3.org/2001/XMLSchema#integer'));
}

function float(value: string) {
  return DF.literal(value, DF.namedNode('http://www.w3.org/2001/XMLSchema#float'));
}

function termDecimal(value: string) {
  return DF.literal(value, DF.namedNode('http://www.w3.org/2001/XMLSchema#decimal'));
}

describe('ActorQueryOperationGroup', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorBindingsAggregatorFactory: MediatorBindingsAggregatorFactory;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = getDefaultMediatorQueryOperation();
    const expressionEvaluatorFactory = getMockEEFactory({
      mediatorQueryOperation,
      mediatorFunctionFactory,
    });
    mediatorBindingsAggregatorFactory = <MediatorBindingsAggregatorFactory> {
      async mediate(args: IActionBindingsAggregatorFactory):
      Promise<IActorBindingsAggregatorFactoryOutput> {
        return await aggregatorFactory(expressionEvaluatorFactory, args);
      },
    };
    context = getMockEEActionContext();
  });

  describe('The ActorQueryOperationGroup module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationGroup).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationGroup constructor', () => {
      expect(new (<any> ActorQueryOperationGroup)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperationGroup);
      expect(new (<any> ActorQueryOperationGroup)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationGroup objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperationGroup)();
      }).toThrow(TypeError);
    });
  });

  describe('A GroupState instance', () => {
    it('should throw an error if collectResults is called multiple times', async() => {
      const { op } = constructCase({});
      const temp = new GroupsState(
          <Algebra.Group> op.operation,
          mediatorBindingsAggregatorFactory,
          context,
          BF,
      );
      await expect(temp.collectResults()).resolves.toBeTruthy();
      await expect(temp.collectResults()).rejects.toThrow('collectResult');
    });

    it('should throw an error if consumeBindings is called after collectResults', async() => {
      const { op } = constructCase({});
      const temp = new GroupsState(
          <Algebra.Group> op.operation,
          mediatorBindingsAggregatorFactory,
          context,
          BF,
      );
      await expect(temp.collectResults()).resolves.toBeTruthy();
      await expect(temp.consumeBindings(BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]])))
        .rejects.toThrow('collectResult');
    });

    describe('for multiple groups', () => {
      const inputBindings = [ '1', '2', '1', '3' ].map(value => BF.bindings([[ DF.variable('x'), DF.literal(value) ]]));
      const operation = <Algebra.Group> constructCase({ groupVariables: [ 'x' ], aggregates: [ countY, sumZ ]})
        .op.operation;

      const createAggregator = (): any => {
        let count = 0;
        return {
          putBindingsSynchronously() {
            count++;
            return true;
          },
          result: async() => termInt(String(count)),
        };
      };
      const createReusableAggregator = (): any =>
        ({ ...createAggregator(), createEmpty: createReusableAggregator });
      class CustomAggregator {
        public putBindingsSynchronously: any;
        public result: any;
        public createEmpty = createReusableAggregator;

        public constructor() {
          Object.assign(this, createAggregator());
        }
      }

      it.each([
        [ 'once if they can be reused', [ createReusableAggregator, createReusableAggregator ], 2 ],
        [ 'for every group if one can not be reused', [ createReusableAggregator, createAggregator ], 6 ],
        [
          'for every group if createEmpty is inherited from another class',
          [ createReusableAggregator, () => new CustomAggregator() ],
          6,
        ],
      ])('should set up aggregators %s', async(_, create, mediations) => {
        const mediator = {
          mediate: jest.fn(async({ expr }: any) => create[expr === operation.aggregates[0] ? 0 : 1]()),
        };
        const groups = new GroupsState(operation, <any> mediator, context, BF);
        for (const bindings of inputBindings) {
          await groups.consumeBindings(bindings);
        }
        await expect(groups.collectResults()).resolves.toEqualBindingsArray([[ '1', '2' ], [ '2', '1' ], [ '3', '1' ]]
          .map(([ x, count ]) => BF.bindings([
            [ DF.variable('x'), DF.literal(x) ],
            [ operation.aggregates[0].variable, termInt(count) ],
            [ operation.aggregates[1].variable, termInt(count) ],
          ])));
        expect(mediator.mediate).toHaveBeenCalledTimes(mediations);
      });
    });

    describe('for aggregators that are not synchronous', () => {
      let puts: ((error?: Error) => void)[];
      let groups: GroupsState;

      beforeEach(async() => {
        puts = [];
        groups = new GroupsState(
          <Algebra.Group> constructCase({ aggregates: [ countY ]}).op.operation,
          <any> {
            mediate: async() => ({
              putBindings: () => new Promise<void>((resolve, reject) => {
                puts.push(error => error ? reject(error) : resolve());
              }),
              result: async() => termInt(String(puts.length)),
            }),
          },
          context,
          BF,
        );
        await groups.consumeBindings(BF.bindings());
      });

      it('should only wait once many puts are pending', async() => {
        for (let i = 1; i < GroupsState.MAX_PENDING_PUTS - 1; i++) {
          expect(groups.consumeBindings(BF.bindings())).toBeUndefined();
        }
        const waiting = groups.consumeBindings(BF.bindings());
        expect(waiting).toBeInstanceOf(Promise);

        for (const put of puts) {
          put();
        }
        await expect(waiting).resolves.toBeUndefined();
        expect(groups.consumeBindings(BF.bindings())).toBeUndefined();
      });

      it('should wait for pending puts before collecting results', async() => {
        const results = groups.collectResults();
        await expect(Promise.race([ results, new Promise(resolve => setImmediate(resolve, 'pending')) ]))
          .resolves.toBe('pending');

        puts[0]();
        await expect(results).resolves.toEqualBindingsArray([
          BF.bindings([[ DF.variable('count'), termInt('1') ]]),
        ]);
      });

      it('should reject when collecting results if a put rejected', async() => {
        puts[0](new Error('put error'));
        await new Promise(setImmediate);
        await expect(groups.collectResults()).rejects.toThrow('put error');
      });
    });
  });

  describe('An ActorQueryOperationGroup instance', () => {
    it('should test on group', async() => {
      const { actor, op } = constructCase({});
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    describe('for a count of all bindings without grouping', () => {
      const countAll: any = {
        type: 'expression',
        subType: 'aggregate',
        aggregator: 'count',
        distinct: false,
        variable: DF.variable('c'),
        expression: { type: 'expression', subType: 'wildcard', wildcard: { type: 'wildcard' }},
      };
      const inputBindings = [
        BF.bindings([[ DF.variable('x'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('2') ]]),
      ];
      const countX: any = {
        ...countAll,
        expression: { type: 'expression', subType: 'term', term: DF.variable('x') },
      };
      const inputOp: any = { type: Algebra.Types.PATTERN };

      it('should use an exact cardinality of a pattern without consuming it', async() => {
        const { actor, op, mediatorQueryOperation } = constructCase({
          inputBindings,
          inputVariables: [ 'x' ],
          aggregates: [ countAll ],
          inputOp,
        });
        const mediate = mediatorQueryOperation.mediate;
        let inputStream: any;
        mediatorQueryOperation.mediate = async(arg: any) => {
          const output = await mediate(arg);
          inputStream = output.bindingsStream;
          jest.spyOn(inputStream, 'destroy');
          return output;
        };
        const output = <any> await actor.run(op, undefined);
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DF.variable('c'), termInt('3') ]]),
        ]);
        expect(inputStream.destroy).toHaveBeenCalledTimes(1);
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { type: 'exact', value: 1 },
          variables: [{ variable: DF.variable('c'), canBeUndef: false }],
          termOrder: undefined,
          canSeek: undefined,
        });
      });

      it.each([
        [ 'use an exact cardinality for a variable that is always bound', false, '10' ],
        [ 'count the bindings of a variable that can be undefined', true, '3' ],
      ])('should %s', async(_, canBeUndef, expected) => {
        const { actor, op, mediatorQueryOperation } = constructCase({
          inputBindings,
          inputVariables: [ 'x' ],
          aggregates: [ countX ],
          inputOp,
        });
        const mediate = mediatorQueryOperation.mediate;
        mediatorQueryOperation.mediate = async(arg: any) => ({
          ...await mediate(arg),
          metadata: async() => ({
            cardinality: { type: 'exact', value: 10 },
            variables: [{ variable: DF.variable('x'), canBeUndef }],
          }),
        });
        const output = <any> await actor.run(op, undefined);
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DF.variable('c'), termInt(expected) ]]),
        ]);
      });

      it('should count the bindings of a pattern for an estimated cardinality', async() => {
        const { actor, op, mediatorQueryOperation } = constructCase({
          inputBindings,
          inputVariables: [ 'x' ],
          aggregates: [ countAll ],
          inputOp,
        });
        const mediate = mediatorQueryOperation.mediate;
        mediatorQueryOperation.mediate = async(arg: any) => {
          const output = await mediate(arg);
          const metadata = await output.metadata();
          return { ...output, metadata: async() => ({ ...metadata, cardinality: { type: 'estimate', value: 10 }}) };
        };
        const output = <any> await actor.run(op, undefined);
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DF.variable('c'), termInt('3') ]]),
        ]);
      });

      it('should use an exact cardinality of other operations than patterns', async() => {
        const { actor, op, mediatorQueryOperation } = constructCase({
          inputBindings,
          inputVariables: [ 'x' ],
          aggregates: [ countAll ],
          inputOp: { type: Algebra.Types.JOIN },
        });
        const mediate = mediatorQueryOperation.mediate;
        mediatorQueryOperation.mediate = async(arg: any) => {
          const output = await mediate(arg);
          const metadata = await output.metadata();
          return { ...output, metadata: async() => ({ ...metadata, cardinality: { type: 'exact', value: 10 }}) };
        };
        const output = <any> await actor.run(op, undefined);
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DF.variable('c'), termInt('10') ]]),
        ]);
      });

      it('should only apply to a single count of all bindings without grouping', () => {
        const group = (variables: string[], aggregates: any[]): any =>
          ({ variables: variables.map(v => DF.variable(v)), aggregates });
        expect(ActorQueryOperationGroup.isCountAll(group([], [ countAll ]))).toBe(true);
        expect(ActorQueryOperationGroup.isCountAll(group([ 'x' ], [ countAll ]))).toBe(false);
        expect(ActorQueryOperationGroup.isCountAll(group([], [ countAll, countAll ]))).toBe(false);
        expect(ActorQueryOperationGroup.isCountAll(group([], [{ ...countAll, distinct: true }]))).toBe(false);
        expect(ActorQueryOperationGroup.isCountAll(group([], [{ ...countAll, aggregator: 'sum' }]))).toBe(false);
        expect(ActorQueryOperationGroup.isCountAll(group([], [ countX ]))).toBe(false);
      });

      it('should apply to counts of variables that are always bound', () => {
        const x = DF.variable('x');
        const group: any = { variables: [], aggregates: [ countX ]};
        expect(ActorQueryOperationGroup.isCountAll(group, [{ variable: x, canBeUndef: false }])).toBe(true);
        expect(ActorQueryOperationGroup.isCountAll(group, [{ variable: x, canBeUndef: true }])).toBe(false);
        expect(ActorQueryOperationGroup.isCountAll(group, [{ variable: DF.variable('y'), canBeUndef: false }]))
          .toBe(false);
      });

      it.each([
        [ 'a count-star', [ countAll ], true ],
        [ 'other aggregates', [ countY ], false ],
      ])('should indicate if an exact cardinality of its input is needed for %s', async(_, aggregates, needed) => {
        const { op, actor, mediatorQueryOperation } = constructCase({
          inputBindings,
          inputVariables: [ 'x' ],
          aggregates,
          inputOp,
        });
        const spy = jest.spyOn(mediatorQueryOperation, 'mediate');
        await actor.run(op, undefined);
        expect((<any> spy.mock.calls[0][0]).context.get(KeysQueryOperation.exactCardinalityIndicator)).toBe(needed);
      });
    });

    it('should not test on non-group', async() => {
      const op: any = { operation: { type: 'some-other-type' }};
      const { actor } = constructCase({});
      await expect(actor.test(op)).resolves.toFailTest(`Actor actor only supports group operations, but got some-other-type`);
    });

    it('should test but not run on unsupported operators', async() => {
      const op: any = {
        operation: {
          type: Algebra.Types.GROUP,
          input: undefined,
          variables: undefined,
          aggregates: [{ expression: {
            args: [],
            expressionType: 'operator',
            operator: 'DUMMY',
          }}],
        },
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      const { actor } = constructCase({});
      await expect(actor.test(op)).resolves.toPassTestVoid();
      await expect(actor.run(op, undefined)).rejects.toThrow(TypeError);
    });

    it('should test on distinct aggregate', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [{ ...countY, distinct: true }],
      });
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should not pass a limit indicator to its input', async() => {
      const { op, actor, mediatorQueryOperation } = constructCase({
        inputBindings: [],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x' ],
        inputOp: simpleXYZinput,
        aggregates: [],
      });
      const spy = jest.spyOn(mediatorQueryOperation, 'mediate');
      await actor.run({ ...op, context: op.context.set(KeysQueryOperation.limitIndicator, 1) }, undefined);
      expect((<any> spy.mock.calls[0][0]).context.has(KeysQueryOperation.limitIndicator)).toBe(false);
    });

    it('should group on a single var', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('bbb') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('ccc') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
        ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('bbb') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('ccc') ]]),
      ]);
      await expect(output.metadata()).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: 5 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ],
      });
    });

    it('should not keep the term order of its input', async() => {
      const { op, actor } = constructCase({
        inputBindings: [ BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]) ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x' ],
        inputOp: simpleXYZinput,
        aggregates: [],
      });
      const mediator: any = actor.mediatorQueryOperation;
      const mediate = mediator.mediate;
      mediator.mediate = async(arg: any) => {
        const output = await mediate(arg);
        const metadata = await output.metadata();
        return {
          ...output,
          metadata: async() => ({
            ...metadata,
            termOrder: [{ term: DF.variable('x'), direction: 'asc' }],
            canSeek: true,
          }),
        };
      };

      const output = <any> await actor.run(op, undefined);
      const metadata = await output.metadata();
      expect(metadata.termOrder).toBeUndefined();
      expect(metadata.canSeek).toBeUndefined();
    });

    it('should keep grouping variables that can be undef in the input as undef', async() => {
      const { op, actor } = constructCase({
        inputBindings: [ BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]) ],
        groupVariables: [ 'x', 'y' ],
        inputVariables: [ 'x' ],
        inputOp: simpleXYZinput,
        aggregates: [],
      });
      const mediator: any = actor.mediatorQueryOperation;
      const mediate = mediator.mediate;
      mediator.mediate = async(arg: any) => {
        const output = await mediate(arg);
        const metadata = await output.metadata();
        return {
          ...output,
          metadata: async() => ({ ...metadata, variables: [{ variable: DF.variable('x'), canBeUndef: true }]}),
        };
      };

      const output = <any> await actor.run(op, undefined);
      await expect(output.metadata()).resolves.toMatchObject({ variables: [
        { variable: DF.variable('x'), canBeUndef: true },
        { variable: DF.variable('y'), canBeUndef: true },
      ]});
    });

    it('should group on multiple vars', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('bbb') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('bbb') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('ccc') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
        ],
        groupVariables: [ 'x', 'y' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.literal('aaa') ],
          [ DF.variable('y'), DF.literal('aaa') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('aaa') ],
          [ DF.variable('y'), DF.literal('bbb') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('bbb') ],
          [ DF.variable('y'), DF.literal('aaa') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('ccc') ],
          [ DF.variable('y'), DF.literal('aaa') ],
        ]),
      ]);
      await expect(output.metadata()).resolves.toMatchObject({ variables: [
        { variable: DF.variable('x'), canBeUndef: false },
        { variable: DF.variable('y'), canBeUndef: false },
      ]});
    });

    it('should aggregate single vars', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('bbb') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('bbb') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('ccc') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
        ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ countY ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.literal('aaa') ],
          [ DF.variable('count'), termInt('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('bbb') ],
          [ DF.variable('count'), termInt('1') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('ccc') ],
          [ DF.variable('count'), termInt('1') ],
        ]),
      ]);
      await expect(output.metadata()).resolves.toMatchObject({ variables: [
        { variable: DF.variable('x'), canBeUndef: false },
        { variable: DF.variable('count'), canBeUndef: false },
      ]});
    });

    it('should aggregate multiple vars', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('bbb') ],
            [ DF.variable('z'), termInt('2') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('bbb') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('3') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('ccc') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('4') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('5') ],
          ]),
        ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ countY, sumZ ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.literal('aaa') ],
          [ DF.variable('count'), termInt('3') ],
          [ DF.variable('sum'), termInt('8') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('bbb') ],
          [ DF.variable('count'), termInt('1') ],
          [ DF.variable('sum'), termInt('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('ccc') ],
          [ DF.variable('count'), termInt('1') ],
          [ DF.variable('sum'), termInt('4') ],
        ]),
      ]);
      await expect(output.metadata()).resolves.toMatchObject({ variables: [
        { variable: DF.variable('x'), canBeUndef: false },
        { variable: DF.variable('count'), canBeUndef: false },
        { variable: DF.variable('sum'), canBeUndef: true },
      ]});
    });

    it('should aggregate multi variable distinct', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('bbb') ],
            [ DF.variable('z'), termInt('2') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('bbb') ],
            [ DF.variable('z'), termInt('2') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('bbb') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('3') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('ccc') ],
            [ DF.variable('y'), DF.literal('aaa') ],
            [ DF.variable('z'), termInt('4') ],
          ]),
        ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [{ ...countY, distinct: true }, sumZ ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.literal('aaa') ],
          [ DF.variable('count'), termInt('2') ],
          [ DF.variable('sum'), termInt('7') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('bbb') ],
          [ DF.variable('count'), termInt('1') ],
          [ DF.variable('sum'), termInt('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('ccc') ],
          [ DF.variable('count'), termInt('1') ],
          [ DF.variable('sum'), termInt('4') ],
        ]),
      ]);
    });

    it('should aggregate implicit', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('bbb') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('bbb') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('ccc') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('aaa') ],
          ]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ countY ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('count'), termInt('5') ],
        ]),
      ]);
      await expect(output.metadata()).resolves.toMatchObject({ variables: [
        { variable: DF.variable('count'), canBeUndef: false },
      ]});
    });

    // https://www.w3.org/TR/sparql11-query/#aggregateExample2
    it('should handle aggregate errors', async() => {
      const sumY = AF.createBoundAggregate(
        DF.variable('sum'),
        'sum',
        AF.createTermExpression(DF.variable('y')),
        false,
      );

      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), termInt('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), termInt('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('bbb') ],
            [ DF.variable('y'), DF.literal('not an int') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('ccc') ],
            [ DF.variable('y'), termInt('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('aaa') ],
            [ DF.variable('y'), DF.literal('not an int') ],
          ]),
        ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ sumY ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('bbb') ]]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('ccc') ],
          [ DF.variable('sum'), termInt('1') ],
        ]),
      ]);
      await expect(output.metadata()).resolves.toMatchObject({ variables: [
        { variable: DF.variable('x'), canBeUndef: false },
        { variable: DF.variable('sum'), canBeUndef: true },
      ]});
    });

    it('should pass errors in the input stream', async() => {
      const inputBindings = [
        BF.bindings([
          [ DF.variable('x'), DF.literal('a') ],
          [ DF.variable('y'), termInt('1') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('b') ],
          [ DF.variable('y'), termInt('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.literal('c') ],
          [ DF.variable('y'), termInt('3') ],
        ]),
      ];
      const bindingsStream = new ArrayIterator(inputBindings, { autoStart: false }).transform({
        autoStart: false,
        transform(result, done, push) {
          push(result);
          bindingsStream.emit('error', 'Test error');
          done();
        },
      });
      const myMediatorQueryOperation = {
        mediate: (arg: any) => Promise.resolve({
          bindingsStream,
          metadata: () => Promise.resolve({ cardinality: { type: 'exact', value: inputBindings.length }}),
          operated: arg,
          type: 'bindings',
          variables: [ 'x', 'y' ],
        }),
      };
      const { op } = constructCase({
        inputBindings: [],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ countY ],
      });

      const actor = new ActorQueryOperationGroup({
        name: 'actor',
        bus,
        mediatorQueryOperation: <any> myMediatorQueryOperation,
        mediatorMergeBindingsContext,
        mediatorBindingsAggregatorFactory,
      });

      await expect(async() => arrayifyStream((<any> await actor.run(op, undefined)).bindingsStream))
        .rejects
        .toBeTruthy();
    });

    describe('with an input stream that does not end', () => {
      let input: BufferedIterator<Bindings>;
      let actor: ActorQueryOperationGroup;
      let op: IActionQueryOperation;

      beforeEach(() => {
        input = new BufferedIterator<Bindings>({ autoStart: false });
        actor = new ActorQueryOperationGroup({
          name: 'actor',
          bus,
          mediatorQueryOperation: <any> {
            mediate: (arg: any) => Promise.resolve({
              bindingsStream: input,
              metadata: () => Promise.resolve({ cardinality: { type: 'estimate', value: 1 }, variables: []}),
              operated: arg,
              type: 'bindings',
            }),
          },
          mediatorMergeBindingsContext,
          mediatorBindingsAggregatorFactory,
        });
        op = constructCase({
          inputBindings: [],
          groupVariables: [ 'x' ],
          inputVariables: [ 'x', 'y', 'z' ],
          inputOp: simpleXYZinput,
          aggregates: [ countY ],
        }).op;
      });

      it('should destroy its input when its output is destroyed while consuming it', async() => {
        const output = <any> await actor.run(op, undefined);
        output.bindingsStream.on('data', () => {
          // Do nothing
        });
        await new Promise(setImmediate);
        expect(input.destroyed).toBe(false);

        output.bindingsStream.destroy();
        expect(input.destroyed).toBe(true);
      });

      it('should destroy its input when its output is destroyed before it is read', async() => {
        const output = <any> await actor.run(op, undefined);
        output.bindingsStream.destroy();
        expect(input.destroyed).toBe(true);
      });
    });

    it('should not read more bindings while its groups can not accept them', async() => {
      const { op, actor } = constructCase({
        inputBindings: [ '1', '2', '3' ].map(value => BF.bindings([[ DF.variable('y'), DF.literal(value) ]])),
        aggregates: [ countY ],
      });
      let accept: () => void;
      const consumeBindings = jest.spyOn(GroupsState.prototype, 'consumeBindings')
        .mockImplementation(() => new Promise((resolve) => {
          accept = resolve;
        }));
      const result = arrayifyStream((<any> await actor.run(op, undefined)).bindingsStream);
      for (let i = 1; i <= 3; i++) {
        await new Promise(setImmediate);
        expect(consumeBindings).toHaveBeenCalledTimes(i);
        accept!();
      }
      await expect(result).resolves.toHaveLength(1);
      consumeBindings.mockRestore();
    });

    it('should reject in case something unexpected happens when collecting results', async() => {
      const temp = GroupsState.prototype.collectResults;
      jest.spyOn(GroupsState.prototype, 'collectResults').mockImplementation()
        .mockImplementationOnce(async() => {
          throw new Error('test error');
        });
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ countY ],
      });
      try {
        await arrayifyStream((<any> await actor.run(op, undefined)).bindingsStream);
        // eslint-disable-next-line jest/no-jasmine-globals
        fail();
      } catch (error: unknown) {
        // eslint-disable-next-line jest/no-conditional-expect
        expect(() => {
          throw error;
        }).toThrow('test error');
      }
      GroupsState.prototype.collectResults = temp;
    });

    it('should reject in case something unexpected happens when consuming the stream', async() => {
      const temp = GroupsState.prototype.consumeBindings;
      jest.spyOn(GroupsState.prototype, 'consumeBindings')
        .mockImplementation(async() => {
          throw new Error('test error');
        });
      const { op, actor } = constructCase({
        inputBindings: [ BF.bindings([[ DF.variable('x'), DF.literal('doesn\'t matter') ]]) ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ countY ],
      });
      try {
        await arrayifyStream((<any> await actor.run(op, undefined)).bindingsStream);
        // eslint-disable-next-line jest/no-jasmine-globals
        fail('BindingStream did not error when it should');
      } catch (error: unknown) {
        // eslint-disable-next-line jest/no-conditional-expect
        expect(() => {
          throw error;
        }).toThrow('test error');
      }
      GroupsState.prototype.consumeBindings = temp;
    });

    const aggregateOn = (aggregator: string, inVar: string, outVar: string): Algebra.BoundAggregate => {
      return AF.createBoundAggregate(
        DF.variable(outVar),
        aggregator,
        AF.createTermExpression(DF.variable(inVar)),
        false,
      );
    };

    it('should be able to count', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('1') ]]),
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('4') ]]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('count', 'x', 'c') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('c'), termInt('4') ],
        ]),
      ]);
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'exact', value: 1 },
        variables: [
          { variable: DF.variable('c'), canBeUndef: false },
        ],
      });
    });
    it('should be able to count distinct', async() => {
      const aggregate = aggregateOn('count', 'x', 'c');
      aggregate.distinct = true;
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
        ],
        groupVariables: [ ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregate ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('c'), termInt('1') ],
        ]),
      ]);
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'exact', value: 1 },
        variables: [
          { variable: DF.variable('c'), canBeUndef: false },
        ],
      });
    });

    it('should be able to count with respect to empty input with group variables', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [ 'g' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('count', 'x', 'c') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([]);
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'exact', value: 0 },
        variables: [
          { variable: DF.variable('g'), canBeUndef: true },
          { variable: DF.variable('c'), canBeUndef: false },
        ],
      });
    });

    it('should be able to count with respect to empty input without group variables', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('count', 'x', 'c') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('c'), termInt('0') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('c'), canBeUndef: false },
        ]});
    });

    it('should be able to sum', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('1') ]]),
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('4') ]]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('sum', 'x', 's') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('s'), termInt('10') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('s'), canBeUndef: true },
        ]});
    });

    it('should be able to sum with respect to empty input', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('sum', 'x', 's') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('s'), termInt('0') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('s'), canBeUndef: true },
        ]});
    });

    it('should sum with regard to type promotion', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#byte')) ],
          ]),
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([
            [ DF.variable('x'), float('3') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('4', DF.namedNode('http://www.w3.org/2001/XMLSchema#nonNegativeInteger')) ],
          ]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('sum', 'x', 's') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('s'), float('1.0E1') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('s'), canBeUndef: true },
        ]});
    });

    it('should be able to min', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('4') ]]),
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('1') ]]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('min', 'x', 'm') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('m'), termInt('1') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('m'), canBeUndef: true },
        ]});
    });

    it('should be able to min with respect to the empty set', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('min', 'x', 'm') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings(),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('m'), canBeUndef: true },
        ]});
    });

    it('should be able to max', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([[ DF.variable('x'), termInt('1') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('4') ]]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('max', 'x', 'm') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('m'), termInt('4') ]]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('m'), canBeUndef: true },
        ]});
    });

    it('should be able to max with respect to the empty set', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('max', 'x', 'm') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings(),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('m'), canBeUndef: true },
        ]});
    });

    it('should be able to avg', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), float('1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), float('2') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), float('3') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), float('4') ],
          ]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('avg', 'x', 'a') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('a'), float('2.5E0') ]]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('a'), canBeUndef: true },
        ]});
    });

    it('should be able to avg with respect to type preservation', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([
            [ DF.variable('x'), DF.literal('1', DF.namedNode('http://www.w3.org/2001/XMLSchema#byte')) ],
          ]),
          BF.bindings([
            [ DF.variable('x'), termInt('2') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), termInt('3') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.literal('4', DF.namedNode('http://www.w3.org/2001/XMLSchema#nonNegativeInteger')) ],
          ]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('avg', 'x', 'a') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), termDecimal('2.5') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('a'), canBeUndef: true },
        ]});
    });

    it('should be able to avg with respect to empty input', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('avg', 'x', 'a') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('a'), termInt('0') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('a'), canBeUndef: true },
        ]});
    });

    it('should be able to sample', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('1') ]]),
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('4') ]]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('sample', 'x', 's') ],
      });

      const output = <any> await actor.run(op, undefined);
      expect((await arrayifyStream(output.bindingsStream))[0]).toBeTruthy();
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('s'), canBeUndef: true },
        ]});
    });

    it('should be able to sample with respect to the empty input', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('sample', 'x', 's') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings(),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('s'), canBeUndef: true },
        ]});
    });

    it('should be able to group_concat', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('1') ]]),
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('4') ]]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('group_concat', 'x', 'g') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('g'), DF.literal('1 2 3 4') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('g'), canBeUndef: true },
        ]});
    });

    it('should be able to group_concat with respect to the empty input', async() => {
      const { op, actor } = constructCase({
        inputBindings: [],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('group_concat', 'x', 'g') ],
      });

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('g'), DF.literal('') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('g'), canBeUndef: true },
        ]});
    });

    it('should be able to group_concat with respect to a custom separator', async() => {
      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), termInt('1') ]]),
          BF.bindings([[ DF.variable('x'), termInt('2') ]]),
          BF.bindings([[ DF.variable('x'), termInt('3') ]]),
          BF.bindings([[ DF.variable('x'), termInt('4') ]]),
        ],
        groupVariables: [],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [ aggregateOn('group_concat', 'x', 'g') ],
      });
      (<Algebra.Group>op.operation).aggregates[0].separator = ';';

      const output = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('g'), DF.literal('1;2;3;4') ],
        ]),
      ]);
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'exact', value: 1 }, variables: [
          { variable: DF.variable('g'), canBeUndef: true },
        ]});
    });

    it('should return before executing the grouping', async() => {
      const spy = jest.spyOn(GroupsState.prototype, 'collectResults');

      const { op, actor } = constructCase({
        inputBindings: [
          BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('bbb') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('ccc') ]]),
          BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
        ],
        groupVariables: [ 'x' ],
        inputVariables: [ 'x', 'y', 'z' ],
        inputOp: simpleXYZinput,
        aggregates: [],
      });

      const output = <any> await actor.run(op, undefined);
      expect(spy).not.toHaveBeenCalled();
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.literal('aaa') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('bbb') ]]),
        BF.bindings([[ DF.variable('x'), DF.literal('ccc') ]]),
      ]);
      expect(spy).toHaveBeenCalledTimes(1);
      await expect(output.metadata()).resolves.toMatchObject({ variables: [
        { variable: DF.variable('x'), canBeUndef: false },
      ]});
    });
  });

  describe('canAggregateBeUndef', () => {
    const variable = DF.variable('result');
    const termY = AF.createTermExpression(DF.variable('y'));

    it.each(<[string, 'count' | 'sum', Algebra.Expression, boolean][]> [
      [ 'COUNT over a wildcard', 'count', AF.createWildcardExpression(), false ],
      [ 'COUNT over a variable', 'count', termY, false ],
      [ 'COUNT over a constant', 'count', AF.createTermExpression(termInt('1')), false ],
      [ 'COUNT over an operator', 'count', AF.createOperatorExpression('+', [ termY, termY ]), true ],
      [ 'other aggregates', 'sum', termY, true ],
    ])('should handle %s', (_description, aggregator, expression, canBeUndef) => {
      expect(ActorQueryOperationGroup
        .canAggregateBeUndef(AF.createBoundAggregate(variable, aggregator, expression, false))).toBe(canBeUndef);
    });

    it('should be true for extension aggregates', () => {
      expect(ActorQueryOperationGroup.canAggregateBeUndef(<any> AF
        .createBoundNamedAggregate(variable, DF.namedNode('ex:aggregate'), [ termY ], false))).toBe(true);
    });
  });
});
