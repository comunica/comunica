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

  it('does not put bindings synchronously if the expression can not be evaluated synchronously', async() => {
    const evaluator = new EmptyEvaluator(<any> { context: getMockEEActionContext() }, false);
    jest.spyOn(evaluator, 'putTerm');
    expect(evaluator.putBindingsSynchronously(BF.bindings())).toBe(false);
    expect(evaluator.putTerm).not.toHaveBeenCalled();
  });

  describe('with an expression that can be evaluated synchronously', () => {
    const bindings = BF.bindings([[ DF.variable('x'), termInt('1') ]]);

    async function createEvaluator(distinct: boolean, throwError?: boolean): Promise<EmptyEvaluator> {
      const evaluator = new EmptyEvaluator(await getMockEEFactory().run({
        algExpr: makeAggregate('sum').expression,
        context: getMockEEActionContext(),
      }, undefined), distinct, throwError);
      jest.spyOn(evaluator, 'putTerm');
      return evaluator;
    }

    it('puts all terms', async() => {
      const evaluator = await createEvaluator(false);
      expect(evaluator.putBindingsSynchronously(bindings)).toBe(true);
      expect(evaluator.putBindingsSynchronously(bindings)).toBe(true);
      expect(evaluator.putTerm).toHaveBeenCalledTimes(2);
    });

    it('puts distinct terms once, also when mixed with asynchronous puts', async() => {
      const evaluator = await createEvaluator(true);
      evaluator.putBindingsSynchronously(bindings);
      evaluator.putBindingsSynchronously(bindings);
      await evaluator.putBindings(bindings);
      expect(evaluator.putTerm).toHaveBeenCalledTimes(1);
    });

    it('does not put bindings if only putBindings is overridden', async() => {
      const evaluator = await createEvaluator(false);
      evaluator.putBindings = async() => {};
      expect(evaluator.putBindingsSynchronously(bindings)).toBe(false);
      expect(evaluator.putTerm).not.toHaveBeenCalled();
    });

    it('skips unbound variables', async() => {
      const evaluator = await createEvaluator(false);
      evaluator.putBindingsSynchronously(BF.bindings());
      evaluator.putBindingsSynchronously(bindings);
      expect(evaluator.putTerm).toHaveBeenCalledTimes(1);
    });

    it('ignores all bindings after an error', async() => {
      const evaluator = await createEvaluator(false);
      jest.mocked(evaluator.putTerm).mockImplementationOnce(() => {
        throw new Error('put error');
      });
      evaluator.putBindingsSynchronously(bindings);
      evaluator.putBindingsSynchronously(bindings);
      expect(evaluator.putTerm).toHaveBeenCalledTimes(1);
      await expect(evaluator.result()).resolves.toBeUndefined();
    });

    it('throws errors if requested', async() => {
      const evaluator = await createEvaluator(false, true);
      jest.mocked(evaluator.putTerm).mockImplementationOnce(() => {
        throw new Error('put error');
      });
      expect(() => evaluator.putBindingsSynchronously(bindings)).toThrow('put error');
    });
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
