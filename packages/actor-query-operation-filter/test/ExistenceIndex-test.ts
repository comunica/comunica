import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
import { KeysExpressionEvaluator, KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { Bindings, IActionContext, IQueryOperationResultBindings, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { ExistenceIndex } from '../lib/ExistenceIndex';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory(DF);

const [ a, b, c, g ] = [ 'a', 'b', 'c', 'g' ].map(name => DF.variable(name));
function pattern(subject: RDF.Term, object: RDF.Term, graph?: RDF.Term): Algebra.Pattern {
  return AF.createPattern(subject, DF.namedNode('ex:p'), object, graph);
}
function isEqual(left: RDF.Term, right: RDF.Term): Algebra.Expression {
  return AF.createOperatorExpression('=', [
    AF.createTermExpression(left),
    AF.createTermExpression(right),
  ]);
}
function bind(values: Record<string, string>): Bindings {
  return BF.fromRecord(
    Object.fromEntries(Object.entries(values).map(([ key, value ]) => [ key, DF.namedNode(value) ])),
  );
}

describe('ExistenceIndex', () => {
  describe('getJoinableVariables', () => {
    it('should return the variables of a pattern', () => {
      expect(ExistenceIndex.getJoinableVariables(pattern(a, b, g))).toEqual([ a, b, g ]);
    });

    it('should return the variables of all inputs of a join', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createJoin([ pattern(a, b), pattern(b, c) ])))
        .toEqual([ a, b, b, c ]);
    });

    it('should not accept joins over other operations', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createJoin([ pattern(a, b), AF.createValues([], []) ])))
        .toBeUndefined();
    });

    it('should return the variables that all inputs of a union have', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createUnion([ pattern(a, b), pattern(c, b) ])))
        .toEqual([ b ]);
    });

    it('should not accept unions without inputs or over other operations', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createUnion([]))).toBeUndefined();
      expect(ExistenceIndex.getJoinableVariables(
        AF.createUnion([ pattern(a, b), AF.createJoin([ pattern(a, b), pattern(b, c) ]) ]),
      )).toBeUndefined();
    });

    it('should accept filters of which the input binds all variables', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createFilter(pattern(a, b), isEqual(a, b)))).toEqual([ a, b ]);
    });

    it('should not accept filters with variables that their input does not bind', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createFilter(pattern(a, b), isEqual(a, c)))).toBeUndefined();
    });

    it('should not accept filters over other operations', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createFilter(AF.createValues([ a ], []), isEqual(a, a))))
        .toBeUndefined();
    });

    it('should not accept filters with nested existence expressions', () => {
      const existence = AF.createExistenceExpression(false, pattern(a, b));
      expect(ExistenceIndex.getJoinableVariables(AF.createFilter(pattern(a, b), existence))).toBeUndefined();
      expect(ExistenceIndex.getJoinableVariables(AF.createFilter(
        pattern(a, b),
        AF.createOperatorExpression('!', [ existence ]),
      ))).toBeUndefined();
      expect(ExistenceIndex.getJoinableVariables(AF.createFilter(
        pattern(a, b),
        AF.createNamedExpression(DF.namedNode('ex:f'), [ existence ]),
      ))).toBeUndefined();
    });

    it('should not accept other operations', () => {
      expect(ExistenceIndex.getJoinableVariables(AF.createLeftJoin(pattern(a, b), pattern(b, c)))).toBeUndefined();
    });
  });

  describe('create', () => {
    let solutions: Bindings[];
    let cardinality: number;
    let context: IActionContext;
    let mediate: jest.Mock;
    let mediatorQueryOperation: MediatorQueryOperation;

    const createInput = (variables: MetadataVariable[], value: number): IQueryOperationResultBindings => (<any> {
      type: 'bindings',
      bindingsStream: new ArrayIterator<Bindings>([], { autoStart: false }),
      metadata: async() => ({ cardinality: { type: 'estimate', value }, variables }),
    });
    const inputA = (value = 10): IQueryOperationResultBindings =>
      createInput([{ variable: a, canBeUndef: false }], value);

    beforeEach(() => {
      solutions = [ bind({ a: 'ex:1', b: 'ex:x' }), bind({ a: 'ex:2', b: 'ex:y' }) ];
      cardinality = 2;
      context = new ActionContext();
      mediate = jest.fn(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([ ...solutions ], { autoStart: false }),
        metadata: async() => ({ cardinality: { type: 'estimate', value: cardinality }}),
      }));
      mediatorQueryOperation = <any> { mediate };
    });

    it('should evaluate EXISTS', async() => {
      const index = await ExistenceIndex.create(
        AF.createExistenceExpression(false, pattern(a, b)),
        inputA(),
        mediatorQueryOperation,
        context,
      );
      expect(index!.evaluate(bind({ a: 'ex:1', c: 'ex:z' }))).toBe(true);
      expect(index!.evaluate(bind({ a: 'ex:3', c: 'ex:z' }))).toBe(false);
    });

    it('should evaluate NOT EXISTS', async() => {
      const index = await ExistenceIndex.create(
        AF.createExistenceExpression(true, pattern(a, b)),
        inputA(),
        mediatorQueryOperation,
        context,
      );
      expect(index!.evaluate(bind({ a: 'ex:1' }))).toBe(false);
      expect(index!.evaluate(bind({ a: 'ex:3' }))).toBe(true);
    });

    it('should evaluate over multiple shared variables', async() => {
      const index = await ExistenceIndex.create(
        AF.createExistenceExpression(false, pattern(a, b)),
        createInput([ a, b, c ].map(variable => ({ variable, canBeUndef: false })), 10),
        mediatorQueryOperation,
        context,
      );
      expect(index!.evaluate(bind({ a: 'ex:1', b: 'ex:x', c: 'ex:z' }))).toBe(true);
      expect(index!.evaluate(bind({ a: 'ex:1', b: 'ex:y', c: 'ex:z' }))).toBe(false);
    });

    it('should only need a single solution without shared variables', async() => {
      const bindingsStream = new BufferedIterator<Bindings>({ autoStart: false });
      (<any> bindingsStream)._push(solutions[0]);
      mediate.mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream,
        metadata: async() => ({ cardinality: { type: 'estimate', value: 1 }}),
      }));
      const input = createInput([{ variable: c, canBeUndef: false }], 10);
      const expression = AF.createExistenceExpression(false, assignOperationSource(pattern(a, b), <any> {}));
      mediate.mockImplementationOnce(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator<Bindings>([], { autoStart: false }),
        metadata: async() => ({ cardinality: { type: 'estimate', value: 1 }}),
      }));
      const index = await ExistenceIndex.create(expression, input, mediatorQueryOperation, context);
      expect(index!.evaluate(bind({ c: 'ex:z' }))).toBe(true);
      expect(bindingsStream.destroyed).toBe(true);
    });

    it('should evaluate without solutions and shared variables', async() => {
      solutions = [];
      const index = await ExistenceIndex.create(
        AF.createExistenceExpression(false, pattern(a, b)),
        createInput([{ variable: c, canBeUndef: false }], 10),
        mediatorQueryOperation,
        context,
      );
      expect(index!.evaluate(bind({ c: 'ex:z' }))).toBe(false);
    });

    it('should not log the estimation in the query plan, nor limit the solutions', async() => {
      context = context
        .set(KeysInitQuery.physicalQueryPlanLogger, <any> 'logger')
        .set(KeysQueryOperation.limitIndicator, 1);
      const operation = pattern(a, b);
      await ExistenceIndex
        .create(AF.createExistenceExpression(false, operation), inputA(), mediatorQueryOperation, context);
      expect(mediate).toHaveBeenCalledTimes(2);
      expect(mediate).toHaveBeenNthCalledWith(1, { operation, context: new ActionContext() });
      expect(mediate).toHaveBeenNthCalledWith(2, {
        operation,
        context: new ActionContext().set(KeysInitQuery.physicalQueryPlanLogger, <any> 'logger'),
      });
    });

    it('should not be created for other expressions', async() => {
      await expect(ExistenceIndex.create(isEqual(a, b), inputA(), mediatorQueryOperation, context))
        .resolves.toBeUndefined();
    });

    it('should not be created with a custom existence resolver', async() => {
      await expect(ExistenceIndex.create(
        AF.createExistenceExpression(false, pattern(a, b)),
        inputA(),
        mediatorQueryOperation,
        context.set(KeysExpressionEvaluator.existenceResolver, async() => true),
      )).resolves.toBeUndefined();
    });

    it('should not be created for operations that can not be joined', async() => {
      await expect(ExistenceIndex.create(
        AF.createExistenceExpression(false, AF.createLeftJoin(pattern(a, b), pattern(b, c))),
        inputA(),
        mediatorQueryOperation,
        context,
      )).resolves.toBeUndefined();
      expect(mediate).not.toHaveBeenCalled();
    });

    it('should not be created if a shared variable can be undefined', async() => {
      await expect(ExistenceIndex.create(
        AF.createExistenceExpression(false, pattern(a, b)),
        createInput([{ variable: a, canBeUndef: true }], 10),
        mediatorQueryOperation,
        context,
      )).resolves.toBeUndefined();
      await expect(ExistenceIndex.create(
        AF.createExistenceExpression(false, AF.createUnion([ pattern(a, b), pattern(c, b) ])),
        inputA(),
        mediatorQueryOperation,
        context,
      )).resolves.toBeUndefined();
      expect(mediate).not.toHaveBeenCalled();
    });

    it('should not be created if the inputs of the operation have many more solutions than the input', async() => {
      cardinality = 6;
      const operation = AF.createJoin([ pattern(a, b), AF.createFilter(pattern(b, c), isEqual(b, c)) ]);
      const expression = AF.createExistenceExpression(false, operation);
      await expect(ExistenceIndex.create(expression, inputA(1), mediatorQueryOperation, context))
        .resolves.toBeUndefined();
      expect(mediate).toHaveBeenCalledTimes(2);
      await expect(ExistenceIndex.create(expression, inputA(2), mediatorQueryOperation, context))
        .resolves.toBeInstanceOf(ExistenceIndex);
    });

    it('should not be created if the number of solutions turns out to be too high', async() => {
      solutions = Array.from({ length: ExistenceIndex.EVALUATION_COST + 1 }, (_, i) => bind({ a: `ex:${i}` }));
      const expression = AF.createExistenceExpression(false, pattern(a, b));
      await expect(ExistenceIndex.create(expression, inputA(1), mediatorQueryOperation, context))
        .resolves.toBeUndefined();
      await expect(ExistenceIndex.create(expression, inputA(2), mediatorQueryOperation, context))
        .resolves.toBeInstanceOf(ExistenceIndex);
    });

    it('should stop when the input is destroyed', async() => {
      const input = inputA();
      input.bindingsStream.destroy();
      await expect(ExistenceIndex.create(
        AF.createExistenceExpression(false, pattern(a, b)),
        input,
        mediatorQueryOperation,
        context,
      )).resolves.toBeUndefined();
    });

    it('should reject when the solutions can not be read', async() => {
      mediate.mockImplementation(async() => {
        const bindingsStream = new BufferedIterator<Bindings>({ autoStart: false });
        setImmediate(() => bindingsStream.destroy(new Error('solutions error')));
        return {
          type: 'bindings',
          bindingsStream,
          metadata: async() => ({ cardinality: { type: 'estimate', value: 1 }}),
        };
      });
      mediate.mockImplementationOnce(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator<Bindings>([], { autoStart: false }),
        metadata: async() => ({ cardinality: { type: 'estimate', value: 1 }}),
      }));
      await expect(ExistenceIndex.create(
        AF.createExistenceExpression(false, pattern(a, b)),
        inputA(),
        mediatorQueryOperation,
        context,
      )).rejects.toThrow('solutions error');
    });
  });
});
