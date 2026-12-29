import type {
  IActionOptimizeQueryOperation,
  IActorOptimizeQueryOperationOutput,
} from '@comunica/bus-optimize-query-operation';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type { FragmentSelectorShape, IQuerySourceWrapper } from '@comunica/types';
import {
  Algebra,
  AlgebraFactory,
  algebraTransformer,
  algebraUtils,
  isKnownOperation,
  isKnownSubType,
} from '@comunica/utils-algebra';
import { assignOperationSource, doesShapeAcceptOperation, getOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { QuadTermName } from 'rdf-terms';
import { getTerms, getTermsNested, getVariables, QUAD_TERM_NAMES, uniqTerms } from 'rdf-terms';

/**
 * A comunica Distinct Terms Optimize Query Operation Actor.
 *
 * This actor rewrites SELECT DISTINCT and COUNT(DISTINCT ?variable) queries to use the DistinctTerms operator
 * when querying a single source that supports it.
 */
export class ActorOptimizeQueryOperationDistinctTermsPushdown extends ActorOptimizeQueryOperation {
  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    if (!algebraUtils.hasOperationType(action.operation, [ Algebra.Types.DISTINCT, Algebra.Types.GROUP ])) {
      return { operation: action.operation, context: action.context };
    }
    const dataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);

    // Selector shapes are requested lazily, so only sources that a rewrite candidate actually reaches
    // are contacted, but at most once per source. The pending promise is memoized rather than the
    // resolved shape, so simultaneous visits of the same source share a single request.
    const sourceShapes = new Map<IQuerySourceWrapper, Promise<FragmentSelectorShape>>();
    const getSelectorShape = (source: IQuerySourceWrapper): Promise<FragmentSelectorShape> => {
      let shape = sourceShapes.get(source);
      if (!shape) {
        shape = source.source.getSelectorShape(
          source.context ? action.context.merge(source.context) : action.context,
        );
        sourceShapes.set(source, shape);
      }
      return shape;
    };

    const createDistinctTerms = async(
      input: Algebra.Operation,
      variables: RDF.Variable[],
    ): Promise<Algebra.DistinctTerms | undefined> => {
      // Unwrap joins with only one input
      const pattern = isKnownOperation(input, Algebra.Types.JOIN) && input.input.length === 1 ? input.input[0] : input;
      const source = getOperationSource(pattern);
      if (!source || !isKnownOperation(pattern, Algebra.Types.PATTERN)) {
        return;
      }

      // Check if the variables can be mapped to quad terms
      const termsMapping = this.mapVariablesToTerms(variables, pattern);
      if (!termsMapping) {
        return;
      }

      // Check if the source supports this operation
      const distinctTermsOp = algebraFactory.createDistinctTerms(variables, termsMapping, this.getTermFilters(pattern));
      if (!doesShapeAcceptOperation(await getSelectorShape(source), distinctTermsOp)) {
        return;
      }

      return assignOperationSource(distinctTermsOp, source);
    };

    const operation = await algebraTransformer().transformNodeAsync(action.operation, {
      // FROM (NAMED) only sets the graphs of patterns and paths when it is executed
      [Algebra.Types.FROM]: { preVisitor: () => ({ continue: false }) },
      [Algebra.Types.DISTINCT]: {
        preVisitor: () => ({ continue: false }),
        transform: async(operation: Algebra.Distinct) => isKnownOperation(operation.input, Algebra.Types.PROJECT) ?
          await createDistinctTerms(operation.input.input, operation.input.variables) ?? operation :
          operation,
      },
      [Algebra.Types.GROUP]: {
        transform: async(operation: Algebra.Group) => {
          // COUNT(DISTINCT ?variable) without grouping counts all distinct terms
          const { variables, aggregates: [ aggregate ] } = operation;
          if (variables.length > 0 || operation.aggregates.length !== 1 ||
            aggregate.aggregator !== 'count' || !aggregate.distinct ||
            !isKnownSubType(aggregate.expression, Algebra.ExpressionTypes.TERM) ||
            aggregate.expression.term.termType !== 'Variable') {
            return operation;
          }
          const distinctTerms = await createDistinctTerms(operation.input, [ aggregate.expression.term ]);
          return distinctTerms ?
            algebraFactory.createGroup(distinctTerms, [], [
              algebraFactory.createBoundAggregate(
                aggregate.variable,
                aggregate.aggregator,
                algebraFactory.createWildcardExpression(),
                false,
              ),
            ]) :
            operation;
        },
      },
    });

    return { operation, context: action.context };
  }

  /**
   * Collected all sources that are defined within the given operation of children recursively.
   * @param operation An operation.
   */
  public getSources(operation: Algebra.Operation): IQuerySourceWrapper[] {
    // TODO (next-major): we no longer need this function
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
    });
    return [ ...sources ];
  }

  /**
   * Map projected variables to quad term positions.
   * Returns undefined if the distinct terms of the pattern can not be expressed as a DistinctTerms operator.
   */
  private mapVariablesToTerms(
    variables: RDF.Variable[],
    pattern: Algebra.Pattern,
  ): Record<string, QuadTermName> | undefined {
    const termsMapping: Record<string, QuadTermName> = {};
    const termPositions: { term: RDF.Term; position: QuadTermName }[] = [
      { term: pattern.subject, position: 'subject' },
      { term: pattern.predicate, position: 'predicate' },
      { term: pattern.object, position: 'object' },
      { term: pattern.graph, position: 'graph' },
    ];

    // The operator can not express variables that occur multiple times or inside triple terms
    if (uniqTerms(getVariables(getTerms(pattern))).length < getVariables(getTermsNested(pattern)).length) {
      return undefined;
    }

    // The operator can not express that only named graphs must be considered if the graph is not one of its terms
    if (pattern.graph.termType === 'Variable' && !variables.some(variable => variable.equals(pattern.graph))) {
      return undefined;
    }

    // Map each projected variable to its position in the pattern
    for (const variable of variables) {
      let mapped = false;
      for (const { term, position } of termPositions) {
        if (term.termType === 'Variable' && term.equals(variable)) {
          termsMapping[variable.value] = position;
          mapped = true;
          break;
        }
      }
      // If a variable cannot be mapped, we cannot optimize
      if (!mapped) {
        return undefined;
      }
    }

    return termsMapping;
  }

  private getTermFilters(pattern: Algebra.Pattern): Partial<Record<QuadTermName, RDF.Term>> | undefined {
    const filters: Partial<Record<QuadTermName, RDF.Term>> = {};
    for (const quadTermName of QUAD_TERM_NAMES) {
      if (pattern[quadTermName].termType !== 'Variable') {
        filters[quadTermName] = pattern[quadTermName];
      }
    }
    return Object.keys(filters).length > 0 ? filters : undefined;
  }
}
