import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import { TypeURL } from '../../../lib/util/Consts';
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

  it('is true for cast functions over deterministic arguments', () => {
    expect(isExpressionDeterministic(AF.createNamedExpression(DF.namedNode(TypeURL.XSD_INTEGER), [ variable ])))
      .toBe(true);
  });

  it('is false for cast functions over non-deterministic arguments', () => {
    expect(isExpressionDeterministic(AF.createNamedExpression(DF.namedNode(TypeURL.XSD_INTEGER), [ rand ])))
      .toBe(false);
  });

  it('is false for extension functions', () => {
    expect(isExpressionDeterministic(AF.createNamedExpression(DF.namedNode('ex:f'), [ variable ]))).toBe(false);
  });

  it('is false for other expressions', () => {
    expect(isExpressionDeterministic(AF.createExistenceExpression(false, AF.createBgp([])))).toBe(false);
  });
});
