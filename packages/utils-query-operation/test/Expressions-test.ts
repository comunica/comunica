import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { canExpressionBeUndef, getExpressionBoundVariables } from '../lib/Expressions';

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

  describe('getExpressionBoundVariables', () => {
    const bound = (variable: string) => AF.createOperatorExpression('bound', [
      AF.createTermExpression(DF.variable(variable)),
    ]);

    it('should return the variable of a BOUND call', () => {
      expect(getExpressionBoundVariables(bound('a'))).toEqual([ DF.variable('a') ]);
    });

    it('should return the unique variables of BOUND calls within conjunctions', () => {
      expect(getExpressionBoundVariables(AF.createOperatorExpression('&&', [
        bound('a'),
        AF.createOperatorExpression('&&', [ bound('b'), bound('a') ]),
      ]))).toEqual([ DF.variable('a'), DF.variable('b') ]);
    });

    it('should ignore BOUND calls within other operators', () => {
      expect(getExpressionBoundVariables(AF.createOperatorExpression('||', [ bound('a'), bound('b') ])))
        .toEqual([]);
      expect(getExpressionBoundVariables(AF.createOperatorExpression('!', [ bound('a') ]))).toEqual([]);
    });

    it('should ignore BOUND calls over non-variables', () => {
      expect(getExpressionBoundVariables(AF.createOperatorExpression('bound', [
        AF.createTermExpression(DF.literal('a')),
      ]))).toEqual([]);
      expect(getExpressionBoundVariables(AF.createOperatorExpression('bound', [
        AF.createOperatorExpression('str', [ AF.createTermExpression(DF.variable('a')) ]),
      ]))).toEqual([]);
    });

    it('should return no variables for other expressions', () => {
      expect(getExpressionBoundVariables(AF.createTermExpression(DF.variable('a')))).toEqual([]);
    });
  });
});
