import { KeysExpressionEvaluator } from '@comunica/context-entries';
import type { IExpressionEvaluator, ISuperTypeProvider } from '@comunica/types';
import * as Eval from '@comunica/utils-expression-evaluator';
import type * as RDF from '@rdfjs/types';
import { BigSet } from 'big-collections';
import * as RdfString from 'rdf-string';

/**
 * This is the base class for all aggregators.
 * NOTE: The wildcard count aggregator significantly differs from the others and overloads parts of this class.
 * TODO(next major): In the extension aggregator (NamedAggregator) we basically have a copy of this AggregateEvaluator,
 *  but that one supports a list of arguments. Instead, we should generalize this class to a list of arguments,
 *  possibly empty, and to asynchronous putTerm and termResult.
 *  That way, the aggregator of extension aggregates (NamedAggregator) extend this abstract class instead of
 *  near-copying implementation.
 */
export abstract class AggregateEvaluator {
  private errorOccurred = false;

  protected readonly variableValues: Set<string>;

  protected readonly superTypeProvider: ISuperTypeProvider;
  protected readonly termTransformer: Eval.TermTransformer;

  protected constructor(
    protected readonly evaluator: IExpressionEvaluator,
    protected readonly distinct: boolean,
    protected readonly throwError = false,
  ) {
    this.errorOccurred = false;
    this.superTypeProvider = evaluator.context.getSafe(KeysExpressionEvaluator.superTypeProvider);
    this.termTransformer = new Eval.TermTransformer(this.superTypeProvider);

    this.variableValues = new BigSet();
  }

  protected abstract putTerm(term: RDF.Term): void;
  protected abstract termResult(): RDF.Term | undefined;

  public emptyValueTerm(): RDF.Term | undefined {
    return undefined;
  }

  /**
   * The spec says to throw an error when a set function is called on an empty
   * set (unless explicitly mentioned otherwise like COUNT).
   * However, aggregate error handling says to not bind the result in case of an
   * error. So to simplify logic in the caller, we return undefined by default.
   */
  public emptyValue(): RDF.Term | undefined {
    const val = this.emptyValueTerm();
    if (val === undefined && this.throwError) {
      throw new Eval.EmptyAggregateError();
    }
    return val;
  }

  /**
   * Base implementation of putBindings, that evaluates to a term and then calls putTerm.
   * The WildcardCountAggregator will completely discard this implementation.
   * @param bindings
   */
  public async putBindings(bindings: RDF.Bindings): Promise<void> {
    if (this.errorOccurred) {
      return;
    }
    try {
      const term = await this.evaluator.evaluate(bindings);
      if (!term || this.errorOccurred) {
        return;
      }

      this.putEvaluatedTerm(term);
    } catch (error: unknown) {
      this.handleEvaluationError(error);
    }
  }

  /**
   * Like `putBindings`, but without promises.
   * @param bindings
   * @returns False if `putBindings` must be called instead, in which case nothing has been put.
   */
  public putBindingsSynchronously(bindings: RDF.Bindings): boolean {
    // Subclasses that only override `putBindings` must still receive all bindings through it
    if (!this.evaluator.evaluateSynchronously || this.putBindings !== AggregateEvaluator.prototype.putBindings) {
      return false;
    }
    if (!this.errorOccurred) {
      try {
        this.putEvaluatedTerm(this.evaluator.evaluateSynchronously(bindings));
      } catch (error: unknown) {
        this.handleEvaluationError(error);
      }
    }
    return true;
  }

  private putEvaluatedTerm(term: RDF.Term): void {
    // Handle DISTINCT before putting the term
    if (this.distinct) {
      const termString = RdfString.termToString(term);
      if (this.variableValues.has(termString)) {
        return;
      }
      this.putTerm(term);
      this.variableValues.add(termString);
    } else {
      this.putTerm(term);
    }
  }

  private handleEvaluationError(error: unknown): void {
    if (!this.isSkippableEvaluationError(error)) {
      this.safeThrow(error);
    }
  }

  /**
   * Whether an evaluation error skips its solution instead of leaving the aggregate unbound.
   * By default, only unbound variables are skipped, as such a solution simply has no value to aggregate.
   * @param error The error thrown while evaluating the expression for a solution.
   * @returns True if the solution should be skipped.
   */
  protected isSkippableEvaluationError(error: unknown): boolean {
    return error instanceof Eval.UnboundVariableError;
  }

  public async result(): Promise<RDF.Term | undefined> {
    if (this.errorOccurred) {
      return undefined;
    }
    return this.termResult();
  }

  private safeThrow(err: unknown): void {
    if (this.throwError) {
      throw err;
    } else {
      this.errorOccurred = true;
    }
  }

  protected termToNumericOrError(term: RDF.Term): Eval.NumericLiteral {
    if (term.termType !== 'Literal') {
      throw new Error(`Term with value ${term.value} has type ${term.termType} and is not a numeric literal`);
    } else if (
      !Eval.isSubTypeOf(term.datatype.value, Eval.TypeAlias.SPARQL_NUMERIC, this.superTypeProvider)) {
      throw new Error(`Term datatype ${term.datatype.value} with value ${term.value} has type ${term.termType} and is not a numeric literal`);
    }
    return <Eval.NumericLiteral> this.termTransformer.transformLiteral(term);
  }
}
