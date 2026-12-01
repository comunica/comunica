import type { IBindingsAggregator } from '@comunica/bus-bindings-aggregator-factory';
import { AggregateEvaluator } from '@comunica/bus-bindings-aggregator-factory';
import type { IExpressionEvaluator } from '@comunica/types';
import { bindingsToCompactString } from '@comunica/utils-bindings-factory';
import { typedLiteral, TypeURL } from '@comunica/utils-expression-evaluator';
import { UnboundedSet } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';

export class WildcardCountAggregator extends AggregateEvaluator implements IBindingsAggregator {
  private readonly bindingValues: Map<string, UnboundedSet<string>> = new Map();
  private state: number | undefined = undefined;

  public constructor(evaluator: IExpressionEvaluator, distinct: boolean, throwError?: boolean) {
    super(evaluator, distinct, throwError);
  }

  public putTerm(_term: RDF.Term): void {
    // Do nothing, not needed
  }

  public override async putBindings(bindings: RDF.Bindings): Promise<void> {
    if (!this.handleDistinct(bindings)) {
      if (this.state === undefined) {
        this.state = 0;
      }
      this.state += 1;
    }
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
      // Correct since a variable name cannot contain `,`
      const variablesKey = variables.map(variable => variable.value).join(',');

      let termsSet = this.bindingValues.get(variablesKey);
      if (!termsSet) {
        termsSet = new UnboundedSet();
        this.bindingValues.set(variablesKey, termsSet);
      }
      return !termsSet.add(bindingsToCompactString(bindings, variables));
    }
    return false;
  }
}
