import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
import type { MediatorRdfJoin } from '@comunica/bus-rdf-join';
import { KeysExpressionEvaluator, KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { Bindings, IActionContext, IQueryOperationResultBindings, MetadataVariable } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import {
  decorrelateExistence,
  getCertainVariablesIfDecorrelatable,
  getCorrelatedVariables,
} from '../lib/decorrelateExistence';

const DF = new DataFactory();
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
function createOutput(variables: MetadataVariable[], cardinality: number): IQueryOperationResultBindings {
  return <any> {
    type: 'bindings',
    bindingsStream: new ArrayIterator<Bindings>([], { autoStart: false }),
    metadata: async() => ({ cardinality: { type: 'estimate', value: cardinality }, variables }),
  };
}

describe('decorrelateExistence', () => {
  describe('getCertainVariablesIfDecorrelatable', () => {
    it('should return the variables of a pattern', () => {
      expect(getCertainVariablesIfDecorrelatable(pattern(a, b, g))).toEqual([ a, b, g ]);
    });

    it('should return the variables of all inputs of a join', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createJoin([ pattern(a, b), pattern(b, c) ])))
        .toEqual([ a, b, b, c ]);
    });

    it('should not accept joins over other operations', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createJoin([ pattern(a, b), AF.createValues([], []) ])))
        .toBeUndefined();
    });

    it('should return the variables that all inputs of a union have', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createUnion([ pattern(a, b), pattern(c, b) ])))
        .toEqual([ b ]);
    });

    it('should not accept unions without inputs or over other operations', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createUnion([]))).toBeUndefined();
      expect(getCertainVariablesIfDecorrelatable(
        AF.createUnion([ pattern(a, b), AF.createJoin([ pattern(a, b), pattern(b, c) ]) ]),
      )).toBeUndefined();
    });

    it('should accept filters of which the input binds all variables', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createFilter(pattern(a, b), isEqual(a, b)))).toEqual([ a, b ]);
    });

    it('should not accept filters with variables that their input does not bind', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createFilter(pattern(a, b), isEqual(a, c)))).toBeUndefined();
    });

    it('should not accept filters over other operations', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createFilter(AF.createValues([ a ], []), isEqual(a, a))))
        .toBeUndefined();
    });

    it('should not accept filters with nested existence expressions', () => {
      const existence = AF.createExistenceExpression(false, pattern(a, b));
      expect(getCertainVariablesIfDecorrelatable(AF.createFilter(pattern(a, b), existence))).toBeUndefined();
      expect(getCertainVariablesIfDecorrelatable(AF.createFilter(
        pattern(a, b),
        AF.createOperatorExpression('!', [ existence ]),
      ))).toBeUndefined();
      expect(getCertainVariablesIfDecorrelatable(AF.createFilter(
        pattern(a, b),
        AF.createNamedExpression(DF.namedNode('ex:f'), [ existence ]),
      ))).toBeUndefined();
    });

    it('should not accept other operations', () => {
      expect(getCertainVariablesIfDecorrelatable(AF.createLeftJoin(pattern(a, b), pattern(b, c)))).toBeUndefined();
    });
  });

  describe('getCorrelatedVariables', () => {
    const context = new ActionContext();
    const input = createOutput([{ variable: a, canBeUndef: false }, { variable: c, canBeUndef: true }], 10);

    it('should return the variables of the pattern that the input has', async() => {
      await expect(getCorrelatedVariables(AF.createExistenceExpression(false, pattern(a, b)), input, context))
        .resolves.toEqual([ a ]);
      await expect(getCorrelatedVariables(AF.createExistenceExpression(true, pattern(b, g)), input, context))
        .resolves.toEqual([]);
    });

    it('should not accept other expressions', async() => {
      await expect(getCorrelatedVariables(isEqual(a, b), input, context)).resolves.toBeUndefined();
    });

    it('should not accept a custom existence resolver', async() => {
      await expect(getCorrelatedVariables(
        AF.createExistenceExpression(false, pattern(a, b)),
        input,
        context.set(KeysExpressionEvaluator.existenceResolver, async() => true),
      )).resolves.toBeUndefined();
    });

    it('should not accept operations that can not be decorrelated', async() => {
      await expect(getCorrelatedVariables(
        AF.createExistenceExpression(false, AF.createLeftJoin(pattern(a, b), pattern(b, c))),
        input,
        context,
      )).resolves.toBeUndefined();
    });

    it('should not accept correlated variables that can be undefined', async() => {
      await expect(getCorrelatedVariables(AF.createExistenceExpression(false, pattern(c, b)), input, context))
        .resolves.toBeUndefined();
      await expect(getCorrelatedVariables(
        AF.createExistenceExpression(false, AF.createUnion([ pattern(a, b), pattern(g, b) ])),
        input,
        context,
      )).resolves.toBeUndefined();
    });
  });

  describe('decorrelateExistence', () => {
    const joined = createOutput([], 1);
    let context: IActionContext;
    let cardinalities: number[];
    let outputs: IQueryOperationResultBindings[];
    let mediateOperation: jest.Mock;
    let mediateJoin: jest.Mock;

    const join = (
      not: boolean,
      operation: Algebra.Operation,
      cardinality: number,
    ): { input: IQueryOperationResultBindings; output: Promise<IQueryOperationResultBindings | undefined> } => {
      const input = createOutput([{ variable: a, canBeUndef: false }], cardinality);
      return {
        input,
        output: decorrelateExistence(
          AF.createFilter(pattern(a, c), AF.createExistenceExpression(not, operation)),
          input,
          [ a ],
          <MediatorQueryOperation> <any> { mediate: mediateOperation },
          <MediatorRdfJoin> <any> { mediate: mediateJoin },
          context,
        ),
      };
    };

    beforeEach(() => {
      context = new ActionContext().set(KeysInitQuery.dataFactory, DF);
      cardinalities = [];
      outputs = [];
      mediateOperation = jest.fn(async() => {
        const output = createOutput([], cardinalities.shift() ?? 1);
        outputs.push(output);
        return output;
      });
      mediateJoin = jest.fn(async() => joined);
    });

    it('should decorrelate EXISTS into a semi-join', async() => {
      const { input, output } = join(false, pattern(a, b), 10);
      await expect(output).resolves.toBe(joined);
      const distinct = AF.createDistinct(AF.createProject(pattern(a, b), [ a ]));
      expect(mediateOperation).toHaveBeenLastCalledWith({ operation: distinct, context });
      expect(mediateJoin).toHaveBeenCalledWith({
        type: 'inner',
        entries: [{ output: input, operation: pattern(a, c) }, { output: outputs[1], operation: distinct }],
        context,
      });
    });

    it('should decorrelate NOT EXISTS into an anti-join', async() => {
      const { input, output } = join(true, pattern(a, b), 10);
      await expect(output).resolves.toBe(joined);
      expect(mediateJoin).toHaveBeenCalledWith({
        type: 'minus',
        entries: [{ output: input, operation: pattern(a, c) }, { output: outputs[1], operation: pattern(a, b) }],
        context,
      });
    });

    it('should not log the estimation in the query plan, nor limit the solutions of the pattern', async() => {
      const patternContext = context.set(KeysInitQuery.physicalQueryPlanLogger, <any> 'logger');
      const originalContext = context;
      context = patternContext.set(KeysQueryOperation.limitIndicator, 1);
      await expect(join(true, pattern(a, b), 10).output).resolves.toBe(joined);
      expect(mediateOperation).toHaveBeenCalledTimes(2);
      expect(mediateOperation).toHaveBeenNthCalledWith(1, { operation: pattern(a, b), context: originalContext });
      expect(mediateOperation).toHaveBeenNthCalledWith(2, { operation: pattern(a, b), context: patternContext });
      expect(mediateJoin).toHaveBeenCalledWith(expect.objectContaining({ context }));
    });

    it('should not join if many more solutions are read from the sources than there are bindings', async() => {
      const operation = AF.createJoin([ pattern(a, b), AF.createFilter(pattern(b, c), isEqual(b, c)) ]);
      cardinalities = [ 6, 6 ];
      await expect(join(false, operation, 1).output).resolves.toBeUndefined();
      expect(mediateOperation).toHaveBeenCalledTimes(2);
      expect(outputs.every(({ bindingsStream }) => bindingsStream.destroyed)).toBe(true);
      cardinalities = [ 6, 6 ];
      await expect(join(false, operation, 2).output).resolves.toBe(joined);
    });

    it('should estimate operations with a source at once', async() => {
      const operation = assignOperationSource(AF.createJoin([ pattern(a, b), pattern(b, c) ]), <any> {});
      cardinalities = [ 11 ];
      await expect(join(false, operation, 1).output).resolves.toBeUndefined();
      expect(mediateOperation).toHaveBeenCalledTimes(1);
    });

    it('should not join if the pattern has many more solutions than there are bindings', async() => {
      cardinalities = [ 1, 11 ];
      await expect(join(false, pattern(a, b), 1).output).resolves.toBeUndefined();
      expect(outputs[1].bindingsStream.destroyed).toBe(true);
      expect(mediateJoin).not.toHaveBeenCalled();
    });

    it('should only consider a limit for NOT EXISTS', async() => {
      context = context.set(KeysQueryOperation.limitIndicator, 1);
      cardinalities = [ 11 ];
      await expect(join(true, pattern(a, b), 10).output).resolves.toBeUndefined();
      cardinalities = [ 11 ];
      await expect(join(false, pattern(a, b), 10).output).resolves.toBe(joined);
    });
  });
});
