import type { ComunicaDataFactory, IExpressionEvaluator } from '@comunica/types';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import {
  getMockEEActionContext,
  getMockEEFactory,
  termInt,
  makeAggregate,
} from '@comunica/utils-jest';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { AggregateEvaluator } from '../lib';

const DF = <ComunicaDataFactory> new DataFactory();
const BF = new BindingsFactory(DF);

class EmptyEvaluator extends AggregateEvaluator {
  public constructor(evaluator: IExpressionEvaluator, distinct: boolean, throwError = false) {
    super(evaluator, distinct, throwError);
  }

  public putTerm(_: RDF.Term): void {
    // Empty
  }

  protected termResult(): RDF.Term | undefined {
    return undefined;
  }
}

describe('aggregate evaluator', () => {
  it('handles errors using async evaluations', async() => {
    const temp = await getMockEEFactory().run({
      algExpr: makeAggregate('sum').expression,
      context: getMockEEActionContext(),
    }, undefined);
    let first = true;
    temp.evaluate = async() => {
      if (first) {
        first = false;
        throw new Error('We only want the first to succeed');
      }
      return termInt('1');
    };
    const evaluator: AggregateEvaluator = new EmptyEvaluator(temp, false);
    await Promise.all([ evaluator.putBindings(BF.bindings()), evaluator.putBindings(BF.bindings()) ]);
    await expect(evaluator.result()).resolves.toBeUndefined();
  });

  it('only puts different terms if distinct', async() => {
    const expressionEvaluator = await getMockEEFactory().run({
      algExpr: makeAggregate('count', true).expression,
      context: getMockEEActionContext(),
    }, undefined);
    const evaluator = new EmptyEvaluator(expressionEvaluator, true);
    const putTerm = jest.spyOn(evaluator, 'putTerm');
    // These terms have the same termToString representation
    const terms = [ DF.blankNode('b'), DF.namedNode('_:b') ];
    for (const term of [ ...terms, ...terms ]) {
      await evaluator.putBindings(BF.bindings([[ DF.variable('x'), term ]]));
    }
    expect(putTerm.mock.calls).toEqual(terms.map(term => [ term ]));
  });
});
