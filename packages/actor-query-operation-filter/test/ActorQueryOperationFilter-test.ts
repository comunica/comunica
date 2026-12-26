import { ActorFunctionFactoryExpressionBound } from '@comunica/actor-function-factory-expression-bound';
import {
  ActorFunctionFactoryExpressionConcat,
} from '@comunica/actor-function-factory-expression-concat';
import {
  ActorFunctionFactoryExpressionLogicalAnd,
} from '@comunica/actor-function-factory-expression-logical-and';
import { ActorFunctionFactoryTermAddition } from '@comunica/actor-function-factory-term-addition';
import { ActorFunctionFactoryTermEquality } from '@comunica/actor-function-factory-term-equality';
import { ActorFunctionFactoryTermIri } from '@comunica/actor-function-factory-term-iri';
import { ActorFunctionFactoryTermStr } from '@comunica/actor-function-factory-term-str';
import type { MediatorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import { ActorQueryOperation } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IQueryOperationResultBindings, Bindings, IActionContext, IJoinFilter } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import * as sparqlee from '@comunica/utils-expression-evaluator';
import { isExpressionError } from '@comunica/utils-expression-evaluator';
import {
  createFuncMediator,
  getMockEEActionContext,
  getMockMediatorExpressionEvaluatorFactory,
} from '@comunica/utils-jest';
import type * as RDF from '@rdfjs/types';
import { toAlgebra } from '@traqula/algebra-sparql-1-2';
import { Parser } from '@traqula/parser-sparql-1-2';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ActorQueryOperationFilter } from '../lib';

const DF = new DataFactory();
const BF = new BindingsFactory(DF, {});
const AF = new AlgebraFactory(DF);
const parser = new Parser();

function template(expr: string) {
  return `
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX fn: <https://www.w3.org/TR/xpath-functions#>
PREFIX err: <http://www.w3.org/2005/xqt-errors#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>

SELECT * WHERE { ?s ?p ?o FILTER (${expr})}
`;
}

function parse(query: string): Algebra.Expression {
  const sparqlQuery = <Algebra.Project> toAlgebra(parser.parse(template(query)));
  // Extract filter expression from complete query
  return (<Algebra.Filter>sparqlQuery.input).expression;
}

describe('ActorQueryOperationFilter', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let context: IActionContext;
  const truthyExpression = parse('"nonemptystring"');
  const falsyExpression = parse('""');
  const erroringExpression = parse('?a + ?a');
  const unknownExpression = AF.createOperatorExpression('DUMMY', []);

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate: (arg: any) => Promise.resolve({
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
          BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
        ], { autoStart: false }),
        metadata: () => Promise.resolve({
          cardinality: { type: 'estimate', value: 3 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        }),
        operated: arg,
        type: 'bindings',
      }),
    };

    context = getMockEEActionContext();
  });

  describe('The ActorQueryOperationFilter module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationFilter).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationFilter constructor', () => {
      expect(new (<any> ActorQueryOperationFilter)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperationFilter);
      expect(new (<any> ActorQueryOperationFilter)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationFilter objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperationFilter)();
      }).toThrow(TypeError);
    });
  });

  describe('An ActorQueryOperationFilter instance', () => {
    let actor: ActorQueryOperationFilter;
    let mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;

    beforeEach(() => {
      mediatorExpressionEvaluatorFactory = getMockMediatorExpressionEvaluatorFactory({
        mediatorQueryOperation,
        mediatorFunctionFactory: createFuncMediator([
          args => new ActorFunctionFactoryTermAddition(args),
          args => new ActorFunctionFactoryExpressionBound(args),
          args => new ActorFunctionFactoryTermEquality(args),
          args => new ActorFunctionFactoryTermStr(args),
          args => new ActorFunctionFactoryExpressionConcat(args),
          args => new ActorFunctionFactoryTermIri(args),
          args => new ActorFunctionFactoryExpressionLogicalAnd(args),
        ], {}),
      });

      actor = new ActorQueryOperationFilter({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorExpressionEvaluatorFactory,
      });
    });

    it('should test on filter', async() => {
      const op = { operation: AF.createFilter(AF.createBgp([]), truthyExpression), context };
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should pass test but not run on unsupported operators', async() => {
      const op = { operation: AF.createFilter(AF.createBgp([]), unknownExpression), context };
      await expect(actor.test(op)).resolves.toPassTestVoid();
      await expect(actor.run(op, undefined)).rejects.toThrow(
        `No actors are able to reply to a message`,
      );
    });

    it('should not test on non-filter', async() => {
      const op: any = { operation: { type: 'some-other-type' }};
      await expect(actor.test(op)).resolves.toFailTest(`Actor actor only supports filter operations, but got some-other-type`);
    });

    it('should return the full stream for a truthy filter', async() => {
      const op = {
        operation: AF.createFilter(AF.createBgp([]), truthyExpression),
        context,
      };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
      ]);
      expect(output.type).toBe('bindings');
      await expect(output.metadata()).resolves
        .toMatchObject({
          cardinality: { type: 'estimate', value: 3 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        });
    });

    it('should return an empty stream for a falsy filter', async() => {
      const op = {
        operation: AF.createFilter(AF.createBgp([]), falsyExpression),
        context,
      };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([]);
      await expect(output.metadata()).resolves
        .toMatchObject({
          cardinality: { type: 'estimate', value: 3 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        });
      expect(output.type).toBe('bindings');
    });

    it('should return an empty stream when the expressions error', async() => {
      const op = {
        operation: AF.createFilter(AF.createBgp([]), erroringExpression),
        context,
      };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([]);
      await expect(output.metadata()).resolves
        .toMatchObject({
          cardinality: { type: 'estimate', value: 3 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        });
      expect(output.type).toBe('bindings');
    });

    it('Should log warning for an expressionError', async() => {
      // The order is very important. This item requires isExpressionError to still have it's right definition.
      const logWarnSpy = jest.spyOn(<any> actor, 'logWarn');
      const op = {
        operation: AF.createFilter(AF.createBgp([]), erroringExpression),
        context,
      };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      output.bindingsStream.on('data', () => {
        // This is here to force the stream to start.
      });
      await new Promise<void>(resolve => output.bindingsStream.on('end', resolve));
      expect(logWarnSpy).toHaveBeenCalledTimes(3);
      for (const [ index, call ] of logWarnSpy.mock.calls.entries()) {
        if (index === 0) {
          const dataCB = <() => { error: any; bindings: Bindings }>call[2];
          const { error, bindings } = dataCB();
          // eslint-disable-next-line jest/no-conditional-expect
          expect(isExpressionError(error)).toBeTruthy();
          // eslint-disable-next-line jest/no-conditional-expect
          expect(bindings).toBe(`{
  "a": "\\"1\\""
}`);
        }
      }
    });

    it('should evaluate expressions of which all functions are synchronous without promises', async() => {
      const expression = parse('?a = "2"');
      const evaluator = await mediatorExpressionEvaluatorFactory.mediate({ algExpr: expression, context });
      expect(evaluator.evaluateAsEBVSynchronously).toBeDefined();
      const op = { operation: AF.createFilter(AF.createBgp([]), expression), context };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
      ]);
    });

    it('should evaluate expressions with asynchronous functions with promises', async() => {
      const expression = parse('concat(?a) = "2"');
      const evaluator = await mediatorExpressionEvaluatorFactory.mediate({ algExpr: expression, context });
      expect(evaluator.evaluateAsEBVSynchronously).toBeUndefined();
      const op = { operation: AF.createFilter(AF.createBgp([]), expression), context };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
      ]);
    });

    it('should return an empty stream when expressions with asynchronous functions error', async() => {
      const op = { operation: AF.createFilter(AF.createBgp([]), parse('concat(?a + ?a)')), context };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([]);
    });

    it('should pass the conjuncts that can be evaluated synchronously to a join over its input', async() => {
      const mediate = jest.spyOn(mediatorQueryOperation, 'mediate');
      const join = AF.createJoin([ AF.createBgp([]) ]);
      const op = { operation: AF.createFilter(join, parse('?a = "1" && concat(?a) = "1" && ?b = "2"')), context };
      await actor.run(op, undefined);
      const filters: IJoinFilter[] = (<any> mediate.mock.calls[0][0]).context.get(KeysQueryOperation.joinFilters);
      expect(filters.map(filter => filter.join)).toEqual([ join, join ]);
      expect(filters.map(filter => filter.variables)).toEqual([[ DF.variable('a') ], [ DF.variable('b') ]]);
      expect(filters[0].test(BF.bindings([[ DF.variable('a'), DF.literal('1') ]]))).toBe(true);
      expect(filters[0].test(BF.bindings([[ DF.variable('a'), DF.literal('2') ]]))).toBe(false);
      // Errors are left to the filter afterwards
      expect(filters[0].test(BF.bindings())).toBe(true);
    });

    it('should compare variables with IRIs without reading values if enabled', async() => {
      (<any> ActorQueryOperationFilter).IRI_COMPARISONS = true;
      try {
        const mediate = jest.spyOn(mediatorQueryOperation, 'mediate');
        const join = AF.createJoin([ AF.createBgp([]) ]);
        const op = {
          operation: AF.createFilter(join, parse('?a = <ex:a> && <ex:b> = ?b && ?c = "1"')),
          context,
        };
        await actor.run(op, undefined);
        const filters: IJoinFilter[] = (<any> mediate.mock.calls[0][0]).context.get(KeysQueryOperation.joinFilters);
        expect(filters.map(filter => filter.readsValues)).toEqual([ false, false, undefined ]);
        expect(filters.map(filter => filter.variables)).toEqual([
          [ DF.variable('a') ],
          [ DF.variable('b') ],
          [ DF.variable('c') ],
        ]);
        const [ equal ] = filters;
        expect(equal.join).toBe(join);
        expect(equal.test(BF.bindings([[ DF.variable('a'), DF.namedNode('ex:a') ]]))).toBe(true);
        expect(equal.test(BF.bindings([[ DF.variable('a'), DF.literal('ex:a') ]]))).toBe(false);
        // Errors are left to the filter afterwards
        expect(equal.test(BF.bindings())).toBe(true);
      } finally {
        (<any> ActorQueryOperationFilter).IRI_COMPARISONS = false;
      }
    });

    it('should compare variables with IRIs by inequality', () => {
      const unequal = ActorQueryOperationFilter.getIriComparison(parse('<ex:b> != ?b'), AF.createJoin([]))!;
      expect(unequal.readsValues).toBe(false);
      expect(unequal.test(BF.bindings([[ DF.variable('b'), DF.namedNode('ex:b') ]]))).toBe(false);
      expect(unequal.test(BF.bindings([[ DF.variable('b'), DF.namedNode('ex:c') ]]))).toBe(true);
      expect(unequal.test(BF.bindings([[ DF.variable('b'), DF.literal('ex:b') ]]))).toBe(true);
    });

    it.each([
      '?a < <ex:a>',
      '?a = "1"',
      '?a = ?b',
      '<ex:a> = <ex:b>',
      'sameTerm(?a, <ex:a>)',
      'str(?a) = <ex:a>',
    ])('should not compare %s as a variable with an IRI', (expression) => {
      expect(ActorQueryOperationFilter.getIriComparison(parse(expression), AF.createJoin([]))).toBeUndefined();
    });

    it('should not compare operators with other numbers of arguments', () => {
      const expression = AF.createOperatorExpression('=', [
        AF.createTermExpression(DF.variable('a')),
        AF.createTermExpression(DF.namedNode('ex:a')),
        AF.createTermExpression(DF.namedNode('ex:a')),
      ]);
      expect(ActorQueryOperationFilter.getIriComparison(expression, AF.createJoin([]))).toBeUndefined();
    });

    it('should keep the join filters of filters around it', async() => {
      const mediate = jest.spyOn(mediatorQueryOperation, 'mediate');
      const outer = <IJoinFilter> <any> {};
      const op = {
        operation: AF.createFilter(AF.createJoin([ AF.createBgp([]) ]), parse('?a = "1"')),
        context: context.set(KeysQueryOperation.joinFilters, [ outer ]),
      };
      await actor.run(op, undefined);
      const filters: IJoinFilter[] = (<any> mediate.mock.calls[0][0]).context.get(KeysQueryOperation.joinFilters);
      expect(filters).toHaveLength(2);
      expect(filters[0]).toBe(outer);
    });

    it('should not pass join filters for inputs other than joins, or without synchronous conjuncts', async() => {
      const mediate = jest.spyOn(mediatorQueryOperation, 'mediate');
      await actor.run({ operation: AF.createFilter(AF.createBgp([]), parse('?a = "1"')), context }, undefined);
      await actor.run({
        operation: AF.createFilter(AF.createJoin([ AF.createBgp([]) ]), parse('concat(?a) = "1"')),
        context,
      }, undefined);
      for (const call of mediate.mock.calls) {
        expect((<any> call[0]).context.get(KeysQueryOperation.joinFilters)).toBeUndefined();
      }
    });

    it.each([ '?a = "2"', 'concat(?a) = "2"' ])('should not report an exact cardinality for %s', async(expression) => {
      const mediate = mediatorQueryOperation.mediate;
      mediatorQueryOperation.mediate = async(arg: any) => ({
        ...await mediate(arg),
        metadata: async() => ({ cardinality: { type: 'exact', value: 3 }, variables: []}),
      });
      const op = { operation: AF.createFilter(AF.createBgp([]), parse(expression)), context };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [],
      });
    });

    it('should emit an error for a hard erroring filter', async() => {
      Object.defineProperty(sparqlee, 'isExpressionError', { writable: true });
      // eslint-disable-next-line jest/prefer-spy-on
      (<any> sparqlee).isExpressionError = jest.fn(() => false);
      const op = {
        operation: AF.createFilter(AF.createBgp([]), erroringExpression),
        context,
      };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      output.bindingsStream.on('data', () => {
        // This is here to force the stream to start.
      });
      await new Promise<void>(resolve => output.bindingsStream.on('error', () => resolve()));
    });

    it('should mark the variables that the filter requires to be bound as never undefined', async() => {
      const mediate = mediatorQueryOperation.mediate;
      mediatorQueryOperation.mediate = async(arg: any) => ({
        ...await mediate(arg),
        metadata: () => Promise.resolve({
          cardinality: { type: 'estimate', value: 3 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: true },
            { variable: DF.variable('b'), canBeUndef: true },
          ],
        }),
      });
      const op = {
        operation: AF.createFilter(AF.createBgp([]), parse('bound(?a)')),
        context,
      };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.metadata()).resolves
        .toMatchObject({
          cardinality: { type: 'estimate', value: 3 },
          variables: [
            { variable: DF.variable('a'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: true },
          ],
        });
    });

    describe('for EXISTS', () => {
      const createOperation = (subject: RDF.Variable): any => ({
        operation: AF.createFilter(
          AF.createBgp([]),
          AF.createExistenceExpression(false, AF.createPattern(subject, DF.variable('b'), DF.variable('c'))),
        ),
        context,
      });
      const bindings = [ '1', '2', '3' ].map(value => BF.bindings([[ DF.variable('a'), DF.literal(value) ]]));
      const joined = { type: 'bindings' };
      let evaluateAsEBV: jest.Mock;
      let mediatorJoin: any;

      beforeEach(() => {
        evaluateAsEBV = jest.fn(async() => true);
        mediatorExpressionEvaluatorFactory.mediate = async() => <any> { evaluateAsEBV };
        mediatorJoin = { mediate: jest.fn(async() => joined) };
        actor = new ActorQueryOperationFilter({
          name: 'actor',
          bus,
          mediatorQueryOperation,
          mediatorExpressionEvaluatorFactory,
          mediatorJoin,
        });
      });

      it('should join', async() => {
        await expect(actor.run(createOperation(DF.variable('a')), undefined)).resolves.toBe(joined);
        expect(evaluateAsEBV).not.toHaveBeenCalled();
      });

      it('should evaluate for each binding if a join is expected to be slower', async() => {
        const mediate = mediatorQueryOperation.mediate;
        mediatorQueryOperation.mediate = async(action: any) => ({
          ...await mediate(action),
          ...action.operation.type === 'pattern' && { metadata: async() => ({ cardinality: { value: 1_000 }}) },
        });
        const output: any = await actor.run(createOperation(DF.variable('a')), undefined);
        await expect(output.bindingsStream).toEqualBindingsStream(bindings);
        expect(mediatorJoin.mediate).not.toHaveBeenCalled();
        expect(evaluateAsEBV).toHaveBeenCalledTimes(3);
      });

      it('should evaluate for each binding without a join mediator', async() => {
        actor = new ActorQueryOperationFilter({
          name: 'actor',
          bus,
          mediatorQueryOperation,
          mediatorExpressionEvaluatorFactory,
        });
        const output: any = await actor.run(createOperation(DF.variable('a')), undefined);
        await expect(output.bindingsStream).toEqualBindingsStream(bindings);
        expect(evaluateAsEBV).toHaveBeenCalledTimes(3);
      });

      it('should evaluate once without correlated variables', async() => {
        const output: any = await actor.run(createOperation(DF.variable('d')), undefined);
        await expect(output.bindingsStream).toEqualBindingsStream(bindings);
        expect(mediatorJoin.mediate).not.toHaveBeenCalled();
        expect(evaluateAsEBV).toHaveBeenCalledTimes(1);
      });
    });

    it('should use and respect the baseIRI from the expression context', async() => {
      const expression = parse('str(IRI(?a)) = concat("http://example.com/", ?a)');
      const op: any = {
        operation: AF.createFilter(AF.createBgp([]), expression),
        context: getMockEEActionContext(new ActionContext({ [KeysInitQuery.baseIRI.name]: 'http://example.com' })),
      };
      const output: IQueryOperationResultBindings = <any> await actor.run(op, undefined);
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('a'), DF.literal('1') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('2') ]]),
        BF.bindings([[ DF.variable('a'), DF.literal('3') ]]),
      ]);
      expect(output.type).toBe('bindings');
      await expect(output.metadata()).resolves
        .toMatchObject({
          cardinality: { type: 'estimate', value: 3 },
          variables: [{ variable: DF.variable('a'), canBeUndef: false }],
        });
    });
  });
});
