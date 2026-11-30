import type { MediatorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperationTypedMediated } from '@comunica/bus-query-operation';
import type { MediatorTermComparatorFactory } from '@comunica/bus-term-comparator-factory';
import { KeysQueryOperation } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type {
  Bindings,
  BindingsStream,
  IActionContext,
  IExpressionEvaluator,
  IQueryOperationResult,
} from '@comunica/types';
import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import { isExpressionError } from '@comunica/utils-expression-evaluator';
import { getSafeBindings } from '@comunica/utils-query-operation';
import type { Term } from '@rdfjs/types';
import { SortIterator } from './SortIterator';

/**
 * A binding annotated with the evaluation of the ORDER BY expressions, and with its position in the
 * input stream so that equal bindings keep their original order.
 */
interface IAnnotatedBindings<TResults> {
  bindings: Bindings;
  index: number;
  results: TResults;
}

/**
 * A comunica OrderBy Query Operation Actor.
 */
export class ActorQueryOperationOrderBy extends ActorQueryOperationTypedMediated<Algebra.OrderBy> {
  private readonly window: number;
  private readonly mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  private readonly mediatorTermComparatorFactory: MediatorTermComparatorFactory;

  public constructor(args: IActorQueryOperationOrderBySparqleeArgs) {
    super(args, Algebra.Types.ORDER_BY);
    this.window = args.window ?? Number.POSITIVE_INFINITY;
    this.mediatorExpressionEvaluatorFactory = args.mediatorExpressionEvaluatorFactory;
    this.mediatorTermComparatorFactory = args.mediatorTermComparatorFactory;
  }

  public async testOperation(): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async runOperation(operation: Algebra.OrderBy, context: IActionContext):
  Promise<IQueryOperationResult> {
    const outputRaw = await this.mediatorQueryOperation
      .mediate({ operation: operation.input, context: context.delete(KeysQueryOperation.limitIndicator) });
    const output = getSafeBindings(outputRaw);
    const { bindingsStream } = output;

    const orderByEvaluator = await this.mediatorTermComparatorFactory.mediate({ context });
    const ascending = operation.expressions.map(expr => this.isAscending(expr));
    const evaluators = await Promise.all(operation.expressions.map(expr => this.mediatorExpressionEvaluatorFactory
      .mediate({ algExpr: this.extractSortExpression(expr), context })));
    // When a LIMIT was pushed down onto this operation by the sort-limit-pushdown optimizer,
    // only that many results have to be buffered.
    const limit = <number | undefined> operation.metadata?.sortLimit;
    const { length } = evaluators;
    let sortedStream: BindingsStream;
    if (length === 1) {
      // Sorting on a single expression is by far the most common case, and is worth not paying for
      // an array per solution
      const [ evaluator ] = evaluators;
      const [ isAscending ] = ascending;
      sortedStream = this.sortBindings(
        bindingsStream,
        bindings => this.evaluateSortExpression(evaluator, bindings),
        (left, right) => {
          const compare = orderByEvaluator.orderTypes(left, right);
          return isAscending ? compare : -compare;
        },
        limit,
      );
    } else {
      sortedStream = this.sortBindings(
        bindingsStream,
        async(bindings) => {
          const results: (Term | undefined)[] = Array.from({ length });
          for (let i = 0; i < length; i++) {
            results[i] = await this.evaluateSortExpression(evaluators[i], bindings);
          }
          return results;
        },
        (left, right) => {
          for (let i = 0; i < length; i++) {
            const compare = orderByEvaluator.orderTypes(left[i], right[i]);
            if (compare !== 0) {
              return ascending[i] ? compare : -compare;
            }
          }
          return 0;
        },
        limit,
      );
    }

    return {
      type: 'bindings',
      bindingsStream: sortedStream,
      // Sorting replaces the term order of the input
      metadata: async() => ({ ...await output.metadata(), termOrder: undefined, canSeek: undefined }),
    };
  }

  /**
   * Sorts bindings on their sort expression results, keeping equal bindings in input order so that a bounded sort
   * returns exactly the first `limit` results of an unbounded one.
   * A hard evaluation error is emitted once on the sorted stream, which then ends without further evaluation.
   * @param bindingsStream The bindings to sort.
   * @param evaluateSortExpressions Evaluates the sort expressions on bindings.
   * @param compareSortResults Compares the sort expression results of two bindings.
   * @param limit The number of smallest bindings that are needed, if not all.
   * @return The sorted bindings.
   */
  private sortBindings<TSortResults>(
    bindingsStream: BindingsStream,
    evaluateSortExpressions: (bindings: Bindings) => Promise<TSortResults>,
    compareSortResults: (left: TSortResults, right: TSortResults) => number,
    limit: number | undefined,
  ): BindingsStream {
    // Annotate every binding with its sort expression results, in a single pass over the stream
    let index = 0;
    const annotatedStream = bindingsStream.transform<IAnnotatedBindings<TSortResults>>({
      autoStart: false,
      // eslint-disable-next-line ts/no-misused-promises
      transform: async(bindings, next, push) => {
        let results: TSortResults;
        try {
          results = await evaluateSortExpressions(bindings);
        } catch (error: unknown) {
          // Not calling next stops the evaluation of further bindings.
          // Closing the sorted stream ends it normally without emitting the buffered bindings,
          // whereas closing the annotated stream would flush them as if sorting had completed.
          // A consumer that already ended the sorted stream no longer listens for errors.
          if (!sortedStream.done) {
            sortedStream.emit('error', error);
            sortedStream.close();
          }
          return;
        }
        push({ bindings, index: index++, results });
        next();
      },
    });
    const sortedStream = new SortIterator(
      annotatedStream,
      (left, right) => compareSortResults(left.results, right.results) || left.index - right.index,
      { window: this.window, limit, autoStart: false },
    ).map(({ bindings }) => bindings);
    return sortedStream;
  }

  /**
   * Evaluates a sort expression, where expression errors yield an undefined result.
   * @param evaluator The evaluator of the sort expression.
   * @param bindings The bindings to evaluate on.
   * @return The resulting term, or undefined on an expression error.
   */
  private async evaluateSortExpression(
    evaluator: IExpressionEvaluator,
    bindings: Bindings,
  ): Promise<Term | undefined> {
    try {
      return await evaluator.evaluate(bindings);
    } catch (error: unknown) {
      if (isExpressionError(<Error> error)) {
        return undefined;
      }
      // Other errors are likely programming mistakes
      throw error;
    }
  }

  // Remove descending operator if necessary
  private extractSortExpression(expr: Algebra.Expression): Algebra.Expression {
    if (isKnownSubType(expr, Algebra.ExpressionTypes.OPERATOR)) {
      return expr.operator === 'desc' ?
        expr.args[0] :
        expr;
    }
    return expr;
  }

  private isAscending(expr: Algebra.Expression): boolean {
    if (isKnownSubType(expr, Algebra.ExpressionTypes.OPERATOR)) {
      return expr.operator !== 'desc';
    }
    return true;
  }
}

/**
 * The window parameter determines how many of the elements to consider when sorting.
 */
export interface IActorQueryOperationOrderBySparqleeArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * The size of the window for the sort iterator.
   * @range {integer}
   */
  window?: number;
  mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
  mediatorTermComparatorFactory: MediatorTermComparatorFactory;
}
