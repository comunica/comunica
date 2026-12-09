import type {
  IActionOptimizeQueryOperation,
  IActorOptimizeQueryOperationArgs,
  IActorOptimizeQueryOperationOutput,
} from '@comunica/bus-optimize-query-operation';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type { ComunicaDataFactory, FragmentSelectorShape, IActionContext, IQuerySourceWrapper } from '@comunica/types';
import {
  AlgebraFactory,
  Algebra,
  algebraUtils,
  isKnownOperation,
  isKnownSubType,
} from '@comunica/utils-algebra';
import { isExpressionDeterministic, namedOperators, TypeURL } from '@comunica/utils-expression-evaluator';
import { doesShapeAcceptOperation, getExpressionVariables, getOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { mapTermsNested } from 'rdf-terms';

const castFunctions: ReadonlySet<string> = new Set(namedOperators);

/**
 * A comunica Filter Pushdown Optimize Query Operation Actor.
 */
export class ActorOptimizeQueryOperationFilterPushdown extends ActorOptimizeQueryOperation {
  private readonly aggressivePushdown: boolean;
  private readonly maxIterations: number;
  private readonly splitConjunctive: boolean;
  private readonly mergeConjunctive: boolean;
  private readonly pushIntoLeftJoins: boolean;
  private readonly pushEqualityIntoPatterns: boolean;

  public constructor(args: IActorOptimizeQueryOperationFilterPushdownArgs) {
    super(args);
    this.aggressivePushdown = args.aggressivePushdown;
    this.maxIterations = args.maxIterations;
    this.splitConjunctive = args.splitConjunctive;
    this.mergeConjunctive = args.mergeConjunctive;
    this.pushIntoLeftJoins = args.pushIntoLeftJoins;
    this.pushEqualityIntoPatterns = args.pushEqualityIntoPatterns;
  }

  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    if (!algebraUtils.hasOperationType(action.operation, [ Algebra.Types.FILTER ])) {
      return { operation: action.operation, context: action.context };
    }
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);
    let operation: Algebra.Operation = action.operation;

    // Split conjunctive filters into nested filters
    if (this.splitConjunctive) {
      operation = algebraUtils.mapOperation(operation, {
        [Algebra.Types.FILTER]: { transform: (filterOp) => {
          // Split conjunctive filters into separate filters
          if (isKnownSubType(filterOp.expression, Algebra.ExpressionTypes.OPERATOR) &&
            filterOp.expression.operator === '&&') {
            this.logDebug(action.context, `Split conjunctive filter into ${filterOp.expression.args.length} nested filters`);
            return filterOp.expression.args
              .reduce((operation, expression) => algebraFactory.createFilter(operation, expression), filterOp.input);
          }
          return filterOp;
        } },
      });
    }

    // Collect selector shapes of all operations
    const sources = this.getSources(operation);
    // eslint-disable-next-line ts/no-unnecessary-type-assertion
    const sourceShapes = new Map(<[IQuerySourceWrapper, FragmentSelectorShape][]> await Promise.all(sources
      .map(async source => [
        source,
        await source.source.getSelectorShape(source.context ? action.context.merge(source.context) : action.context),
      ])));

    // Push down all filters
    // We loop until no more filters can be pushed down.
    let repeat = true;
    let iterations = 0;
    while (repeat && iterations < this.maxIterations) {
      repeat = false;
      operation = algebraUtils.mapOperation(operation, {
        [Algebra.Types.FILTER]: { transform: (filterOp) => {
          // Check if the filter must be pushed down
          const extensionFunctions = action.context.get(KeysInitQuery.extensionFunctions);
          const extensionFunctionsAlwaysPushdown = action.context.get(KeysInitQuery.extensionFunctionsAlwaysPushdown);
          if (!this.shouldAttemptPushDown(
            filterOp,
            sources,
            sourceShapes,
            extensionFunctions,
            extensionFunctionsAlwaysPushdown,
          )) {
            return filterOp;
          }

          // For all filter expressions in the operation,
          // we attempt to push them down as deep as possible into the algebra.
          const variables = getExpressionVariables(filterOp.expression);
          const [ isModified, result ] = this
            .filterPushdown(filterOp.expression, variables, filterOp.input, algebraFactory, action.context);
          if (!isModified) {
            return filterOp;
          }
          repeat = true;
          return result;
        } },
      });
      iterations++;
    }

    if (iterations > 1) {
      this.logDebug(action.context, `Pushed down filters in ${iterations} iterations`);
    }

    // Merge nested filters into conjunctive filters
    if (this.mergeConjunctive) {
      operation = algebraUtils.mapOperation(operation, {
        [Algebra.Types.FILTER]: { transform: (op) => {
          if (op.input.type === Algebra.Types.FILTER) {
            const { nestedExpressions, input } = this.getNestedFilterExpressions(op);
            this.logDebug(action.context, `Merge ${nestedExpressions.length} nested filters into conjunctive filter`);
            return algebraUtils.copyMetadata(algebraFactory.createFilter(
              input,
              nestedExpressions.slice(1).reduce((previous, current) =>
                algebraFactory.createOperatorExpression('&&', [ previous, current ]), nestedExpressions[0]),
            ), op);
          }
          return op;
        } },
      });
    }

    return { operation, context: action.context };
  }

  /**
   * Check if the given filter operation must be attempted to push down, based on the following criteria:
   * - Only push down expressions that are not known to be deterministic, such as extension functions,
   *   if comunica cannot evaluate them, but a source can. These are then assumed to be deterministic,
   *   as a pushed-down filter can be evaluated more than once per solution,
   *   but answering the query under that assumption is better than failing it.
   * - Always push down if aggressive mode is enabled
   * - Push down if the filter is extremely selective
   * - Push down if federated and at least one accepts the filter
   * @param operation The filter operation
   * @param sources The query sources in the operation
   * @param sourceShapes A mapping of sources to selector shapes.
   * @param extensionFunctions The extension functions comunica supports.
   * @param extensionFunctionsAlwaysPushdown If extension functions must always be pushed down to sources that support
   *                                         expressions, even if those sources to not explicitly declare support for
   *                                         these extension functions.
   */
  public shouldAttemptPushDown(
    operation: Algebra.Filter,
    sources: IQuerySourceWrapper[],
    sourceShapes: Map<IQuerySourceWrapper, FragmentSelectorShape>,
    extensionFunctions?: Record<string, any>,
    extensionFunctionsAlwaysPushdown?: boolean,
  ): boolean {
    const expression = operation.expression;
    const isAcceptedBySource = (): boolean => sources.some(source =>
      doesShapeAcceptOperation(sourceShapes.get(source)!, operation, {
        wildcardAcceptAllExtensionFunctions: extensionFunctionsAlwaysPushdown,
      }));

    // Only push down expressions that are not known to be deterministic if comunica cannot evaluate them,
    // but a source can, assuming they are deterministic
    if (!isExpressionDeterministic(expression)) {
      return !this.canEvaluateExpression(expression, extensionFunctions) && isAcceptedBySource();
    }

    // Always push down if aggressive mode is enabled
    if (this.aggressivePushdown) {
      return true;
    }

    // Push down if the filter is extremely selective
    if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR) && expression.operator === '=' &&
      ((isKnownSubType(expression.args[0], Algebra.ExpressionTypes.TERM) &&
          expression.args[0].term.termType !== 'Variable' &&
          isKnownSubType(expression.args[1], Algebra.ExpressionTypes.TERM) &&
          expression.args[1].term.termType === 'Variable') ||
        (isKnownSubType(expression.args[0], Algebra.ExpressionTypes.TERM) &&
          expression.args[0].term.termType === 'Variable' &&
          isKnownSubType(expression.args[1], Algebra.ExpressionTypes.TERM) &&
          expression.args[1].term.termType !== 'Variable'))) {
      return true;
    }

    // Push down if federated and at least one accepts the filter
    return isAcceptedBySource();
  }

  /**
   * Check if comunica can evaluate the given expression, which it cannot if it calls an unknown extension function.
   * @param expression An expression.
   * @param extensionFunctions The extension functions comunica supports.
   * @return If the expression only calls built-in operators, cast functions, and the given extension functions.
   */
  public canEvaluateExpression(expression: Algebra.Expression, extensionFunctions?: Record<string, any>): boolean {
    if (isKnownSubType(expression, Algebra.ExpressionTypes.NAMED) && !castFunctions.has(expression.name.value) &&
      !(extensionFunctions && expression.name.value in extensionFunctions)) {
      return false;
    }
    if (isKnownSubType(expression, Algebra.ExpressionTypes.NAMED) ||
      isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
      return expression.args.every(arg => this.canEvaluateExpression(arg, extensionFunctions));
    }
    return true;
  }

  /**
   * Collected all sources that are defined within the given operation of children recursively.
   * @param operation An operation.
   */
  public getSources(operation: Algebra.Operation): IQuerySourceWrapper[] {
    const sources = new Set<IQuerySourceWrapper>();
    const sourceAdder = (subOperation: Algebra.Operation): boolean => {
      const src = getOperationSource(subOperation);
      if (src) {
        sources.add(src);
      }
      return false;
    };
    algebraUtils.visitOperation(operation, {
      [Algebra.Types.PATTERN]: { visitor: sourceAdder },
      [Algebra.Types.SERVICE]: { visitor: sourceAdder },
      [Algebra.Types.LINK]: { visitor: sourceAdder },
      [Algebra.Types.NPS]: { visitor: sourceAdder },
    });
    return [ ...sources ];
  }

  /**
   * Check if the given operation contains a SERVICE clause of which the target is a variable.
   * Such clauses can only be evaluated once a bind-join has bound their target,
   * so they must remain direct entries of their join.
   * @param operation An operation.
   */
  public static hasVariableServiceTarget(operation: Algebra.Operation): boolean {
    let found = false;
    algebraUtils.visitOperation(operation, {
      [Algebra.Types.SERVICE]: {
        preVisitor: (serviceOperation) => {
          if (serviceOperation.name.termType === 'Variable') {
            found = true;
            return { shortcut: true };
          }
          return {};
        },
      },
    });
    return found;
  }

  /**
   * Group the entries of a join or union by whether they bind all, some, or none of the given variables.
   * Variables that no entry binds are ignored, as these are unbound in every entry.
   * @param operation A join or union operation.
   * @param expressionVariables The variables of an expression.
   * @return The entries that bind all, some, and none of the variables.
   */
  protected getOverlappingOperations(
    operation: Algebra.Union | Algebra.Join,
    expressionVariables: RDF.Variable[],
  ): {
      fullyOverlapping: Algebra.Operation[];
      partiallyOverlapping: Algebra.Operation[];
      notOverlapping: Algebra.Operation[];
    } {
    const entriesVariables = operation.input.map(input => algebraUtils.inScopeVariables(input));
    const boundExpressionVariables = expressionVariables.filter(variable => entriesVariables
      .some(entryVariables => this.variablesIntersect([ variable ], entryVariables)));
    const fullyOverlapping: Algebra.Operation[] = [];
    const partiallyOverlapping: Algebra.Operation[] = [];
    const notOverlapping: Algebra.Operation[] = [];
    for (const [ index, input ] of operation.input.entries()) {
      if (this.variablesSubSetOf(boundExpressionVariables, entriesVariables[index])) {
        fullyOverlapping.push(input);
      } else if (this.variablesIntersect(boundExpressionVariables, entriesVariables[index])) {
        partiallyOverlapping.push(input);
      } else {
        notOverlapping.push(input);
      }
    }

    return {
      fullyOverlapping,
      partiallyOverlapping,
      notOverlapping,
    };
  }

  /**
   * Check if each expression variable either is bound by the given join entry in every solution,
   * or is not bound by the other join entries.
   * @param inputs The entries of a join.
   * @param index The index of an entry.
   * @param expressionVariables The variables of an expression.
   */
  public bindsSharedVariables(
    inputs: Algebra.Operation[],
    index: number,
    expressionVariables: RDF.Variable[],
  ): boolean {
    const otherVariables = inputs
      .filter((_, otherIndex) => otherIndex !== index)
      .flatMap(other => algebraUtils.inScopeVariables(other));
    const boundVariables = algebraUtils.getBoundVariableNames(inputs[index]);
    return expressionVariables.every(variable => boundVariables.has(variable.value) ||
      !otherVariables.some(otherVariable => otherVariable.equals(variable)));
  }

  /**
   * Recursively push down the given expression into the given operation if possible.
   * Different operators have different semantics for choosing whether or not to push down,
   * and how this pushdown is done.
   * Filters are never voided when their variables do not occur in the operation,
   * as an expression over unbound variables can still reject solutions, e.g., by producing an error.
   * @param expression An expression to push down.
   * @param expressionVariables The variables inside the given expression.
   * @param operation The operation to push down into.
   * @param factory An algebra factory.
   * @param context The action context.
   * @return A tuple indicating if the operation was modified and the modified operation.
   */
  public filterPushdown(
    expression: Algebra.Expression,
    expressionVariables: RDF.Variable[],
    operation: Algebra.Operation,
    factory: AlgebraFactory,
    context: IActionContext,
  ): [ boolean, Algebra.Operation ] {
    // Void false expressions
    if (this.isExpressionFalse(expression)) {
      return [ true, factory.createUnion([]) ];
    }

    const notChanged: [false, Algebra.Filter] = [ false, factory.createFilter(operation, expression) ];

    // Don't push down (NOT) EXISTS
    if (isKnownOperation(expression, Algebra.Types.EXPRESSION, Algebra.ExpressionTypes.EXISTENCE)) {
      return notChanged;
    }

    if (isKnownOperation(operation, Algebra.Types.EXTEND)) {
      // Pass if the variable is not part of the expression
      if (!this.variablesIntersect([ operation.variable ], expressionVariables)) {
        return [ true, factory.createExtend(
          this.filterPushdown(expression, expressionVariables, operation.input, factory, context)[1],
          operation.variable,
          operation.expression,
        ) ];
      }
      return notChanged;
    }
    if (isKnownOperation(operation, Algebra.Types.FILTER)) {
      // Always pass
      const [ isModified, result ] = this
        .filterPushdown(expression, expressionVariables, operation.input, factory, context);
      return [
        isModified,
        algebraUtils.copyMetadata(factory.createFilter(result, operation.expression), operation),
      ];
    }
    if (isKnownOperation(operation, Algebra.Types.JOIN)) {
      // Don't push down for empty join
      if (operation.input.length === 0) {
        return notChanged;
      }

      // Don't push down into an entry that must be bound by this join, such as a SERVICE clause with a variable
      // target. Wrapping such an entry in a filter would leave no join actor able to bind it.
      if (operation.input
        .some(input => ActorOptimizeQueryOperationFilterPushdown.hasVariableServiceTarget(input))) {
        return notChanged;
      }

      // Determine overlapping operations
      const {
        fullyOverlapping,
        partiallyOverlapping,
        notOverlapping,
      } = this.getOverlappingOperations(operation, expressionVariables);

      // Only push into entries that see the same values for the variables as the join
      const inputs = operation.input;
      const pushable = inputs.filter((input, index) => fullyOverlapping.includes(input) &&
        this.bindsSharedVariables(inputs, index, expressionVariables));

      // Keep the filter in place if it cannot be pushed into any entry, and every entry binds some of its variables
      if (pushable.length === 0 && notOverlapping.length === 0) {
        return notChanged;
      }

      const joins: Algebra.Operation[] = [];
      if (pushable.length > 0) {
        // The pushed filters already apply to the whole join, so other entries are kept as-is
        joins.push(factory.createJoin(pushable
          .map(input => this.filterPushdown(expression, expressionVariables, input, factory, context)[1])));
        joins.push(...inputs.filter(input => !pushable.includes(input)));
      } else {
        // Otherwise, keep the filter around the entries that bind some of its variables
        joins.push(factory.createFilter(
          factory.createJoin(inputs.filter(input => !notOverlapping.includes(input)), false),
          expression,
        ));
        joins.push(...notOverlapping);
      }

      this.logDebug(context, `Push down filter across join entries with ${fullyOverlapping.length} fully overlapping, ${partiallyOverlapping.length} partially overlapping, and ${notOverlapping.length} not overlapping`);
      return [ true, joins.length === 1 ? joins[0] : factory.createJoin(joins) ];
    }
    if (isKnownOperation(operation, Algebra.Types.PROJECT)) {
      // Only push down if the projection hides none of its variables, as these are unbound here but bound inside
      const projectedVariables = operation.variables;
      const hiddenVariables = algebraUtils.inScopeVariables(operation.input)
        .filter(variable => !this.variablesIntersect([ variable ], projectedVariables));
      if (this.variablesIntersect(expressionVariables, hiddenVariables)) {
        return notChanged;
      }
      return [ true, factory.createProject(
        this.filterPushdown(expression, expressionVariables, operation.input, factory, context)[1],
        operation.variables,
      ) ];
    }
    if (isKnownOperation(operation, Algebra.Types.UNION)) {
      if (operation.input
        .some(input => ActorOptimizeQueryOperationFilterPushdown.hasVariableServiceTarget(input))) {
        return notChanged;
      }

      // Push down into every entry, as the filter applies to the solutions of each entry separately
      this.logDebug(context, `Push down filter into ${operation.input.length} union entries`);
      return [ true, factory.createUnion(operation.input
        .map(input => this.filterPushdown(expression, expressionVariables, input, factory, context)[1])) ];
    }
    if (isKnownOperation(operation, Algebra.Types.LEFT_JOIN)) {
      if (this.pushIntoLeftJoins) {
        const rightVariables = algebraUtils.inScopeVariables(operation.input[1]);
        if (!this.variablesIntersect(expressionVariables, rightVariables)) {
          // If filter *only* applies to left entry of optional, push it down into that.
          this.logDebug(context, `Push down filter into left join`);
          return [ true, factory.createLeftJoin(
            this.filterPushdown(expression, expressionVariables, operation.input[0], factory, context)[1],
            operation.input[1],
            operation.expression,
          ) ];
        }
      }

      // Don't push down in all other cases
      return notChanged;
    }
    if (isKnownOperation(operation, Algebra.Types.PATTERN)) {
      if (this.pushEqualityIntoPatterns) {
        // Try to push simple FILTER(?s = <iri>) expressions into the pattern
        const pushableResult = this.getEqualityExpressionPushableIntoPattern(expression);
        if (pushableResult) {
          let isModified = false;
          const originalMetadata = operation.metadata;
          operation = mapTermsNested(operation, (value) => {
            if (value.equals(pushableResult.variable)) {
              isModified = true;
              return pushableResult.term;
            }
            return value;
          });
          operation.type = Algebra.Types.PATTERN;
          operation.metadata = originalMetadata;
          if (isModified) {
            this.logDebug(context, `Push down filter into pattern for ?${pushableResult.variable.value}`);
            return [ true, factory.createJoin([
              operation,
              factory.createValues(
                [ pushableResult.variable ],
                [{ [pushableResult.variable.value]: <RDF.NamedNode | RDF.Literal> pushableResult.term }],
              ),
            ]) ];
          }
        }
      }

      // Don't push down in all other cases
      return notChanged;
    }
    if (isKnownOperation(operation, Algebra.Types.PATH)) {
      if (this.pushEqualityIntoPatterns) {
        // Try to push simple FILTER(?s = <iri>) expressions into the path
        const pushableResult = this.getEqualityExpressionPushableIntoPattern(expression);
        if (pushableResult &&
          (operation.subject.equals(pushableResult.variable) || operation.object.equals(pushableResult.variable))) {
          this.logDebug(context, `Push down filter into path for ?${pushableResult.variable.value}`);
          const originalMetadata = operation.metadata;
          operation = factory.createPath(
            operation.subject.equals(pushableResult.variable) ? pushableResult.term : operation.subject,
            operation.predicate,
            operation.object.equals(pushableResult.variable) ? pushableResult.term : operation.object,
          );
          operation.metadata = originalMetadata;
          return [ true, factory.createJoin([
            operation,
            factory.createValues(
              [ pushableResult.variable ],
              [{ [pushableResult.variable.value]: <RDF.NamedNode | RDF.Literal> pushableResult.term }],
            ),
          ]) ];
        }
      }

      // Don't push down in all other cases
      return notChanged;
    }

    // Operations that do not support pushing down
    // Left-join and minus might be possible to support in the future.
    return notChanged;
  }

  /**
   * Check if the given expression is a simple equals operation with one variable and one non-literal
   * (or literal with canonical lexical form) term that can be pushed into a pattern.
   * @param expression The current expression.
   * @return The variable and term to fill into the pattern, or undefined.
   */
  public getEqualityExpressionPushableIntoPattern(
    expression: Algebra.Expression,
  ): { variable: RDF.Variable; term: RDF.Term } | undefined {
    if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR) && expression.operator === '=') {
      const arg0 = expression.args[0];
      const arg1 = expression.args[1];
      if (isKnownSubType(arg0, Algebra.ExpressionTypes.TERM) && arg0.term.termType !== 'Variable' &&
        (arg0.term.termType !== 'Literal' || this.isLiteralWithCanonicalLexicalForm(arg0.term)) &&
        isKnownSubType(arg1, Algebra.ExpressionTypes.TERM) &&
        arg1.term.termType === 'Variable') {
        return {
          variable: arg1.term,
          term: arg0.term,
        };
      }
      if (isKnownSubType(arg0, Algebra.ExpressionTypes.TERM) && arg0.term.termType === 'Variable' &&
        isKnownSubType(arg1, Algebra.ExpressionTypes.TERM) && arg1.term.termType !== 'Variable' &&
        (arg1.term.termType !== 'Literal' || this.isLiteralWithCanonicalLexicalForm(arg1.term))) {
        return {
          variable: arg0.term,
          term: arg1.term,
        };
      }
    }
  }

  /**
   * Check if the given term is a literal with datatype that where all values
   * can only have one possible lexical representation.
   * In other words, no variants of values exist that should be considered equal.
   * For example: "01"^xsd:number and "1"^xsd:number will return false.
   * @param term An RDF term.
   * @protected
   */
  protected isLiteralWithCanonicalLexicalForm(term: RDF.Literal): boolean {
    switch (term.datatype.value) {
      case 'http://www.w3.org/2001/XMLSchema#string':
      case 'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString':
      case 'http://www.w3.org/2001/XMLSchema#normalizedString':
      case 'http://www.w3.org/2001/XMLSchema#anyURI':
      case 'http://www.w3.org/2001/XMLSchema#base64Binary':
      case 'http://www.w3.org/2001/XMLSchema#language':
      case 'http://www.w3.org/2001/XMLSchema#Name':
      case 'http://www.w3.org/2001/XMLSchema#NCName':
      case 'http://www.w3.org/2001/XMLSchema#NMTOKEN':
      case 'http://www.w3.org/2001/XMLSchema#token':
      case 'http://www.w3.org/2001/XMLSchema#hexBinary':
        return true;
    }
    return false;
  }

  /**
   * Check if there is an overlap between the two given lists of variables.
   * @param varsA A list of variables.
   * @param varsB A list of variables.
   */
  public variablesIntersect(varsA: RDF.Variable[], varsB: RDF.Variable[]): boolean {
    return varsA.some(varA => varsB.some(varB => varA.equals(varB)));
  }

  /**
   * Check if all variables from the first list are included in the second list.
   * The second list may contain other variables as well.
   * @param varsNeedles A list of variables to search for.
   * @param varsHaystack A list of variables to search in.
   */
  public variablesSubSetOf(varsNeedles: RDF.Variable[], varsHaystack: RDF.Variable[]): boolean {
    return varsNeedles.length <= varsHaystack.length &&
      varsNeedles.every(varA => varsHaystack.some(varB => varA.equals(varB)));
  }

  /**
   * Check if an expression is the boolean literal false.
   * @param expression An expression.
   */
  public isExpressionFalse(expression: Algebra.Expression): boolean {
    return isKnownSubType(expression, Algebra.ExpressionTypes.TERM) && expression.term.termType === 'Literal' &&
      expression.term.value === 'false' && expression.term.datatype.value === TypeURL.XSD_BOOLEAN;
  }

  /**
   * Get all directly nested filter expressions.
   * As soon as a non-filter is found, it is returned as the input field.
   * @param op A filter expression.
   */
  public getNestedFilterExpressions(
    op: Algebra.Filter,
  ): { nestedExpressions: Algebra.Expression[]; input: Algebra.Operation } {
    if (isKnownOperation(op.input, Algebra.Types.FILTER)) {
      const childData = this.getNestedFilterExpressions(op.input);
      return { nestedExpressions: [ op.expression, ...childData.nestedExpressions ], input: childData.input };
    }
    return { nestedExpressions: [ op.expression ], input: op.input };
  }
}

export interface IActorOptimizeQueryOperationFilterPushdownArgs extends IActorOptimizeQueryOperationArgs {
  /**
   * If filters should be pushed down as deep as possible.
   * If false, filters will only be pushed down if the source(s) accept them,
   * or if the filter is very selective.
   * @range {boolean}
   * @default {false}
   */
  aggressivePushdown: boolean;
  /**
   * The maximum number of full iterations across the query can be done for attempting to push down filters.
   * @default {10}
   */
  maxIterations: number;
  /**
   * If conjunctive filters should be split into nested filters before applying filter pushdown.
   * This can enable pushing down deeper.
   * @range {boolean}
   * @default {true}
   */
  splitConjunctive: boolean;
  /**
   * If nested filters should be merged into conjunctive filters after applying filter pushdown.
   * @range {boolean}
   * @default {true}
   */
  mergeConjunctive: boolean;
  /**
   * If filters should be pushed into left-joins.
   * @range {boolean}
   * @default {true}
   */
  pushIntoLeftJoins: boolean;
  /**
   * If simple equality filters should be pushed into patterns and paths.
   * This only applies to equality filters with terms that are not literals that have no canonical lexical form.
   * @range {boolean}
   * @default {true}
   */
  pushEqualityIntoPatterns: boolean;
}
