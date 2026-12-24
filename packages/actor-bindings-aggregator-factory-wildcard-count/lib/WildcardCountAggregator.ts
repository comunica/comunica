import type { IBindingsAggregator } from '@comunica/bus-bindings-aggregator-factory';
import { AggregateEvaluator } from '@comunica/bus-bindings-aggregator-factory';
import type { IExpressionEvaluator } from '@comunica/types';
import { bindingsToCompactString } from '@comunica/utils-bindings-factory';
import { typedLiteral, TypeURL } from '@comunica/utils-expression-evaluator';
import type * as RDF from '@rdfjs/types';
import { BigSet } from 'big-collections';

export class WildcardCountAggregator extends AggregateEvaluator implements IBindingsAggregator {
  private readonly bindingValues: Map<string, BigSet<string>> = new Map();
  private state: number | undefined = undefined;

  public constructor(evaluator: IExpressionEvaluator, distinct: boolean, throwError?: boolean) {
    super(evaluator, distinct, throwError);
  }

  public createEmpty(): WildcardCountAggregator {
    return new WildcardCountAggregator(this.evaluator, this.distinct, this.throwError);
  }

  public putTerm(_term: RDF.Term): void {
    // Do nothing, not needed
  }

  public override async putBindings(bindings: RDF.Bindings): Promise<void> {
    this.putBindingsSynchronously(bindings);
  }

  public override putBindingsSynchronously(bindings: RDF.Bindings): boolean {
    if (!this.handleDistinct(bindings)) {
      if (this.state === undefined) {
        this.state = 0;
      }
      this.state += 1;
    }
    return true;
  }

  public override emptyValueTerm(): RDF.Term {
    return typedLiteral('0', TypeURL.XSD_INTEGER);
  }

  public termResult(): RDF.Term | undefined {
    if (this.state === undefined) {
      return this.emptyValue();
    }
    return typedLiteral(String(this.state), TypeURL.XSD_INTEGER);
  }

  /**
   * Returns true if the given bindings should be skipped.
   * @param bindings
   * @private
   */
  private handleDistinct(bindings: RDF.Bindings): boolean {
    if (this.distinct) {
      const variables = [ ...bindings.keys() ].sort((first, second) => first.value.localeCompare(second.value));
      const variablesKey = variables.map(variable => variable.value).join(',');

      let termsSet = this.bindingValues.get(variablesKey);
      if (!termsSet) {
        termsSet = new BigSet();
        this.bindingValues.set(variablesKey, termsSet);
      }
      const terms = bindingsToCompactString(bindings, variables);
      if (termsSet.has(terms)) {
        return true;
      }
      termsSet.add(terms);
      return false;
    }
    return false;
  }
}
