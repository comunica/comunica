import type { MediatorExpressionEvaluatorFactory } from '@comunica/bus-expression-evaluator-factory';
import type {
  IActionOptimizeQueryOperation,
  IActorOptimizeQueryOperationArgs,
  IActorOptimizeQueryOperationOutput,
} from '@comunica/bus-optimize-query-operation';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type { ComunicaDataFactory } from '@comunica/types';
import { Algebra, AlgebraFactory, algebraTransformer, algebraUtils, isKnownSubType } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type * as RDF from '@rdfjs/types';

const XSD_BOOLEAN = 'http://www.w3.org/2001/XMLSchema#boolean';

/**
 * The operators whose value is not a function of their arguments, so that two evaluations may disagree.
 * `NOW` is constant within one query execution, but its value is only fixed at execution time, not at rewrite time.
 */
const UNSTABLE_OPERATORS = new Set([ 'bnode', 'rand', 'uuid', 'struuid', 'now' ]);

/**
 * A comunica Fold Static Expressions Optimize Query Operation Actor.
 * It replaces every expression without variables by the term it evaluates to, and a conjunction with a false operand,
 * or a disjunction with a true one, by that operand.
 */
export class ActorOptimizeQueryOperationFoldStaticExpressions extends ActorOptimizeQueryOperation {
  public readonly mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;

  public constructor(args: IActorOptimizeQueryOperationFoldStaticExpressionsArgs) {
    super(args);
    this.mediatorExpressionEvaluatorFactory = args.mediatorExpressionEvaluatorFactory;
  }

  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    if (!algebraUtils.hasOperationType(action.operation, [ Algebra.Types.EXPRESSION ])) {
      return { operation: action.operation, context: action.context };
    }

    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    const emptyBindings = new BindingsFactory(dataFactory).bindings();

    const evaluate = async(expression: Algebra.Expression): Promise<RDF.Term> => {
      const expressionEvaluator = await this.mediatorExpressionEvaluatorFactory
        .mediate({ algExpr: expression, context: action.context });
      return expressionEvaluator.evaluate(emptyBindings);
    };

    // A post-order traversal folds the arguments of an expression before the expression itself.
    const operation = await algebraTransformer().transformNodeAsync(action.operation, {
      [Algebra.Types.EXPRESSION]: {
        transform: async(expression: Algebra.Expression) => {
          if (ActorOptimizeQueryOperationFoldStaticExpressions.foldsToConstantTerm(expression)) {
            try {
              return algebraFactory.createTermExpression(await evaluate(expression));
            } catch {
              // An error is not false in every context, such as COALESCE, so an expression that raises is kept.
            }
          }

          // False and anything is false, and true or anything is true, also where the other operand raises an error.
          if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR) &&
            (expression.operator === '&&' || expression.operator === '||')) {
            const absorbing = expression.operator === '||';
            if (expression.args.some(argument =>
              ActorOptimizeQueryOperationFoldStaticExpressions.booleanConstantOf(argument) === absorbing)) {
              return algebraFactory.createTermExpression(
                dataFactory.literal(String(absorbing), dataFactory.namedNode(XSD_BOOLEAN)),
              );
            }
          }
          return expression;
        },
      },
    });
    return { operation, context: action.context };
  }

  /**
   * Whether an expression is a stable, rewrite-time function of constant arguments, so it evaluates to one
   * constant term. Meant for a bottom-up pass: a static argument is by then already such a term, so this is
   * decided from the direct arguments without recursing.
   * Named (extension) functions are never folded, as they may not be stable.
   * @param expression The expression to inspect.
   * @return Whether the expression folds to a constant term.
   */
  public static foldsToConstantTerm(expression: Algebra.Expression): boolean {
    return isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR) &&
      !UNSTABLE_OPERATORS.has(expression.operator) &&
      expression.args.every(argument => isKnownSubType(argument, Algebra.ExpressionTypes.TERM) &&
        ActorOptimizeQueryOperationFoldStaticExpressions.isStaticTerm(argument.term));
  }

  /**
   * Whether a term holds no variable, also nested inside a triple term.
   * @param term The term to check.
   * @return Whether it is variable-free.
   */
  public static isStaticTerm(term: RDF.Term): boolean {
    if (term.termType === 'Quad') {
      return ActorOptimizeQueryOperationFoldStaticExpressions.isStaticTerm(term.subject) &&
        ActorOptimizeQueryOperationFoldStaticExpressions.isStaticTerm(term.predicate) &&
        ActorOptimizeQueryOperationFoldStaticExpressions.isStaticTerm(term.object) &&
        ActorOptimizeQueryOperationFoldStaticExpressions.isStaticTerm(term.graph);
    }
    return term.termType !== 'Variable';
  }

  /**
   * The boolean an expression is the constant for.
   * @param expression The expression to read.
   * @return The boolean, or `undefined` when it is not a boolean constant.
   */
  public static booleanConstantOf(expression: Algebra.Expression): boolean | undefined {
    if (!isKnownSubType(expression, Algebra.ExpressionTypes.TERM) || expression.term.termType !== 'Literal' ||
      expression.term.datatype.value !== XSD_BOOLEAN) {
      return undefined;
    }
    if (expression.term.value === 'true') {
      return true;
    }
    return expression.term.value === 'false' ? false : undefined;
  }
}

export interface IActorOptimizeQueryOperationFoldStaticExpressionsArgs extends IActorOptimizeQueryOperationArgs {
  /**
   * The mediator to create the evaluators of expressions with.
   */
  mediatorExpressionEvaluatorFactory: MediatorExpressionEvaluatorFactory;
}
