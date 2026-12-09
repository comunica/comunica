import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { isExpressionDeterministic } from '../../../lib/util/Determinism';

const DF = new DataFactory();
const AF = new AlgebraFactory();

describe('isExpressionDeterministic', () => {
  const variable = AF.createTermExpression(DF.variable('x'));
  const rand = AF.createOperatorExpression('rand', []);

  it('is true for terms', () => {
    expect(isExpressionDeterministic(variable)).toBe(true);
  });

  it('is true for deterministic operators over deterministic arguments', () => {
    expect(isExpressionDeterministic(AF.createOperatorExpression('+', [ variable, variable ]))).toBe(true);
  });

  it('is false for non-deterministic operators', () => {
    expect(isExpressionDeterministic(rand)).toBe(false);
  });

  it('is false for operators over non-deterministic arguments', () => {
    expect(isExpressionDeterministic(AF.createOperatorExpression('<', [ rand, variable ]))).toBe(false);
  });

  it('is true for extension functions over deterministic arguments', () => {
    expect(isExpressionDeterministic(AF.createNamedExpression(DF.namedNode('ex:f'), [ variable ]))).toBe(true);
  });

  it('is false for extension functions over non-deterministic arguments', () => {
    expect(isExpressionDeterministic(AF.createNamedExpression(DF.namedNode('ex:f'), [ rand ]))).toBe(false);
  });
});
