import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { canAggregateBeUndef, canExpressionBeUndef } from '../lib/Expressions';

const AF = new AlgebraFactory();
const DF = new DataFactory();

describe('Expressions', () => {
  describe('canExpressionBeUndef', () => {
    const inputVariables = [
      { variable: DF.variable('bound'), canBeUndef: false },
      { variable: DF.variable('optional'), canBeUndef: true },
    ];

    it('should be true for non-term expressions without obtaining the input variables', () => {
      const expression = AF.createOperatorExpression('+', [
        AF.createTermExpression(DF.variable('bound')),
        AF.createTermExpression(DF.literal('1')),
      ]);
      const getInputVariables = jest.fn(() => inputVariables);
      expect(canExpressionBeUndef(expression, getInputVariables)).toBe(true);
      expect(getInputVariables).not.toHaveBeenCalled();
    });

    it.each([
      [ 'constant terms', DF.literal('constant'), false ],
      [ 'quoted triples', DF.quad(DF.variable('bound'), DF.namedNode('p'), DF.literal('o')), true ],
      [ 'always bound input variables', DF.variable('bound'), false ],
      [ 'possibly undef input variables', DF.variable('optional'), true ],
      [ 'variables absent from the input', DF.variable('absent'), true ],
    ])('should handle %s', (_description, term, canBeUndef) => {
      expect(canExpressionBeUndef(AF.createTermExpression(term), () => inputVariables)).toBe(canBeUndef);
    });
  });

  describe('canAggregateBeUndef', () => {
    const variable = DF.variable('result');
    const termY = AF.createTermExpression(DF.variable('y'));

    it.each(<[string, 'count' | 'sum', Algebra.Expression, boolean][]> [
      [ 'COUNT over a wildcard', 'count', AF.createWildcardExpression(), false ],
      [ 'COUNT over a variable', 'count', termY, false ],
      [ 'COUNT over an operator', 'count', AF.createOperatorExpression('+', [ termY, termY ]), true ],
      [ 'other aggregates', 'sum', termY, true ],
    ])('should handle %s', (_description, aggregator, expression, canBeUndef) => {
      expect(canAggregateBeUndef(AF.createBoundAggregate(variable, aggregator, expression, false))).toBe(canBeUndef);
    });
  });
});
