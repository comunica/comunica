import type { IBindingsAggregator } from '@comunica/bus-bindings-aggregator-factory';
import { AggregateEvaluator } from '@comunica/bus-bindings-aggregator-factory';
import type { IExpressionEvaluator } from '@comunica/types';
import { isExpressionError, typedLiteral, TypeURL } from '@comunica/utils-expression-evaluator';
import type * as RDF from '@rdfjs/types';

export class CountAggregator extends AggregateEvaluator implements IBindingsAggregator {
  private state: number | undefined = undefined;
  public constructor(evaluator: IExpressionEvaluator, distinct: boolean, throwError?: boolean) {
    super(evaluator, distinct, throwError);
  }

  public createEmpty(): CountAggregator {
    return new CountAggregator(this.evaluator, this.distinct, this.throwError);
  }

  public override emptyValueTerm(): RDF.Term {
    return typedLiteral('0', TypeURL.XSD_INTEGER);
  }

  protected putTerm(_: RDF.Term): void {
    if (this.state === undefined) {
      this.state = 0;
    }
    this.state++;
  }

  /**
   * COUNT removes all error elements before counting, so every expression error skips its solution.
   * See the {@link https://www.w3.org/TR/sparql11-query/#defn_aggCount | SPARQL spec}.
   * @param error The error thrown while evaluating the expression for a solution.
   * @returns True if the error is an expression error.
   */
  protected override isSkippableEvaluationError(error: unknown): boolean {
    return isExpressionError(<Error> error);
  }

  protected termResult(): RDF.Term | undefined {
    if (this.state === undefined) {
      return this.emptyValue();
    }
    return typedLiteral(String(this.state), TypeURL.XSD_INTEGER);
  }
}
