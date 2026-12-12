import type {
  IActionOptimizeQueryOperation,
  IActorOptimizeQueryOperationOutput,
} from '@comunica/bus-optimize-query-operation';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import { Algebra, AlgebraFactory, algebraTransformer, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';
import { scopeOperationToGraph } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { someTermsNested } from 'rdf-terms';

/**
 * How the solutions of an operation depend on the graph that its quad patterns are matched against.
 * - `matching`: every solution matches at least one quad of that graph.
 * - `independent`: the solutions are the same for every graph.
 * - `unknown`: none of the above could be derived.
 */
export type ActiveGraphDependence = 'matching' | 'independent' | 'unknown';

/**
 * A comunica Graph Pushdown Optimize Query Operation Actor.
 *
 * It pushes GRAPH operations into the quad patterns and property paths of their input,
 * if this gives the same solutions as evaluating that input over every matching named graph separately.
 */
export class ActorOptimizeQueryOperationGraphPushdown extends ActorOptimizeQueryOperation {
  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    if (!algebraUtils.hasOperationType(action.operation, [ Algebra.Types.GRAPH ])) {
      // Only optimizes if operation contains a GRAPH operation in subtree
      return { operation: action.operation, context: action.context };
    }

    const algebraFactory = new AlgebraFactory(action.context.getSafe(KeysInitQuery.dataFactory));
    // Nested GRAPH operations are handled first, so each GRAPH operation only sees the ones that could not be pushed.
    const operation = algebraUtils.mapOperation(action.operation, {
      [Algebra.Types.GRAPH]: { transform: graphOp =>
        ActorOptimizeQueryOperationGraphPushdown.getActiveGraphDependence(graphOp.input, graphOp.name) === 'matching' ?
          scopeOperationToGraph(graphOp.input, graphOp.name, algebraFactory) :
          graphOp,
      },
    });

    return { operation, context: action.context };
  }

  /**
   * Derive how the solutions of an operation depend on the graph that a surrounding GRAPH operation selects.
   * A GRAPH operation can only be pushed into a `matching` input:
   * its solutions exist for existing graphs only, and all bind a graph variable once it is pushed into the patterns.
   * @param operation The (indirect) input of a GRAPH operation.
   * @param graphName The name of that GRAPH operation.
   * @return The dependence of the operation on the selected graph.
   */
  public static getActiveGraphDependence(
    operation: Algebra.Operation,
    graphName: RDF.Variable | RDF.NamedNode,
  ): ActiveGraphDependence {
    function dependenceOf(subOperation: Algebra.Operation): ActiveGraphDependence {
      return ActorOptimizeQueryOperationGraphPushdown.getActiveGraphDependence(subOperation, graphName);
    }
    function isDefaultGraph(graph: RDF.Term): graph is RDF.DefaultGraph {
      return graph.termType === 'DefaultGraph';
    }

    // A graph variable is only bound after evaluating the GRAPH operation,
    // which expressions and optional solutions that use this variable could observe.
    const isGraphVariable = graphName.termType === 'Variable';
    function containsOurGraphVariable(value: unknown): boolean {
      return isGraphVariable && ActorOptimizeQueryOperationGraphPushdown.containsVariable(value, graphName);
    }

    // The dependence of an operation that evaluates an expression for the solutions of its input,
    // such as FILTER, BIND or OPTIONAL, given the dependence of that input.
    function dependenceWithinExpression(
      expression: Algebra.Expression | undefined,
      inputDependence: ActiveGraphDependence,
    ): ActiveGraphDependence {
      if (containsOurGraphVariable(expression)) {
        return 'unknown';
      }
      // EXISTS is evaluated over the selected graph, which only solutions that bind a pushed graph variable identify.
      if (isGraphVariable && inputDependence !== 'matching' &&
        ActorOptimizeQueryOperationGraphPushdown.containsExistence(expression)) {
        return 'unknown';
      }
      return inputDependence;
    }

    if (isKnownOperation(operation, Algebra.Types.PATTERN)) {
      return isDefaultGraph(operation.graph) ? 'matching' : 'independent';
    }

    if (isKnownOperation(operation, Algebra.Types.PATH)) {
      if (isDefaultGraph(operation.graph)) {
        // Zero-length paths can have solutions that match no quad at all.
        return algebraUtils.hasOperationType(
          operation.predicate,
          [ Algebra.Types.ZERO_OR_MORE_PATH, Algebra.Types.ZERO_OR_ONE_PATH ],
        ) ?
          'unknown' :
          'matching';
      }
      return 'independent';
    }

    if (isKnownOperation(operation, Algebra.Types.BGP)) {
      return operation.patterns.some(pattern => isDefaultGraph(pattern.graph)) ? 'matching' : 'independent';
    }

    if (isKnownOperation(operation, Algebra.Types.VALUES) ||
      isKnownOperation(operation, Algebra.Types.GRAPH) ||
      isKnownOperation(operation, Algebra.Types.SERVICE)) {
      return 'independent';
    }

    if (isKnownOperation(operation, Algebra.Types.JOIN)) {
      // Matching entries join on the graph, while independent entries are joined with every graph.
      let hasMatching = false;
      for (const input of operation.input) {
        const dep = dependenceOf(input);
        if (dep === 'unknown') {
          return dep;
        }
        hasMatching ||= dep === 'matching';
      }
      return hasMatching ? 'matching' : 'independent';
    }

    if (isKnownOperation(operation, Algebra.Types.UNION)) {
      const firstDep = operation.input.length > 0 ? dependenceOf(operation.input[0]) : 'unknown';
      if (firstDep === 'unknown') {
        return firstDep;
      }
      for (const input of operation.input.slice(1)) {
        const dep = dependenceOf(input);
        if (dep !== firstDep) {
          return 'unknown';
        }
      }
      return firstDep;
    }

    if (isKnownOperation(operation, Algebra.Types.LEFT_JOIN)) {
      const [ left, right ] = operation.input.map(dependenceOf);
      // An optional side that matches the graph would bind the graph variable of only some solutions.
      if (right === 'unknown' || (left === 'independent' && right === 'matching') ||
        containsOurGraphVariable(operation.input[1])) {
        return 'unknown';
      }
      return dependenceWithinExpression(operation.expression, left);
    }

    if (isKnownOperation(operation, Algebra.Types.FILTER)) {
      return dependenceWithinExpression(operation.expression, dependenceOf(operation.input));
    }

    if (isKnownOperation(operation, Algebra.Types.EXTEND)) {
      return containsOurGraphVariable(operation.variable) ?
        'unknown' :
        dependenceWithinExpression(operation.expression, dependenceOf(operation.input));
    }

    // The remaining operations are scoped to solutions as a whole, which differ between one and all graphs.
    // E.g. `GRAPH ?g { SELECT ?s { ?s ?p ?o } LIMIT 1 }` has one solution per graph, but one in total once pushed,
    // and `GRAPH ?g { ?s ?p ?o MINUS { ?a ?b ?c } }` would share the pushed graph variable between both sides of MINUS.
    if (isGraphVariable) {
      return 'unknown';
    }

    // For a graph IRI, only one graph is selected, so these follow their input.
    // E.g. `GRAPH <g> { SELECT ?s { ?s ?p ?o } LIMIT 1 }` equals `SELECT ?s { ?s ?p ?o <g> } LIMIT 1`.
    if (isKnownOperation(operation, Algebra.Types.PROJECT) ||
      isKnownOperation(operation, Algebra.Types.DISTINCT) ||
      isKnownOperation(operation, Algebra.Types.REDUCED) ||
      isKnownOperation(operation, Algebra.Types.ORDER_BY) ||
      isKnownOperation(operation, Algebra.Types.SLICE)) {
      return dependenceOf(operation.input);
    }

    // MINUS only removes solutions from its left input, so it matches if that input does.
    // E.g. `GRAPH <g> { ?s ?p ?o MINUS { ?s a :X } }` matches, but `GRAPH <g> { VALUES ?s { :a } MINUS { … } }`
    // would have a solution even if <g> does not exist.
    if (isKnownOperation(operation, Algebra.Types.MINUS)) {
      return dependenceOf(operation.input[0]) === 'matching' ? 'matching' : 'unknown';
    }

    // Every group stems from solutions of the input, unless there are no grouping variables:
    // `GRAPH <missing> { SELECT (COUNT(*) AS ?c) { ?s ?p ?o } }` has no solutions, while its pushdown has `?c = 0`.
    if (isKnownOperation(operation, Algebra.Types.GROUP)) {
      return operation.variables.length > 0 ? dependenceOf(operation.input) : 'unknown';
    }

    return 'unknown';
  }

  /**
   * Check if a variable occurs anywhere in a value, including in the operations of EXISTS expressions.
   * @param value An operation, a term, or any value nested in an operation.
   * @param variable The variable to look for.
   * @return If the variable was found.
   */
  public static containsVariable(value: unknown, variable: RDF.Variable): boolean {
    return ActorOptimizeQueryOperationGraphPushdown.someNestedValue(value, (nested) => {
      const term = <RDF.Term> nested;
      return term.termType === 'Quad' ?
        someTermsNested(term, nestedTerm => nestedTerm.equals(variable)) :
        variable.equals(term);
    });
  }

  /**
   * Check if an EXISTS expression occurs anywhere in a value.
   * @param value An operation, or any value nested in an operation.
   * @return If an EXISTS expression was found.
   */
  public static containsExistence(value: unknown): boolean {
    return ActorOptimizeQueryOperationGraphPushdown.someNestedValue(value, nested =>
      (<Algebra.Expression> nested).subType === Algebra.ExpressionTypes.EXISTENCE);
  }

  /**
   * Check if a value, or a value nested in it, passes a test, without descending into terms and metadata.
   * @param value An operation, a term, or any value nested in an operation.
   * @param test The test for values that are objects.
   * @return If a value passed the test.
   */
  public static someNestedValue(value: unknown, test: (nested: object) => boolean): boolean {
    if (value === null || typeof value !== 'object') {
      return false;
    }
    let found = false;
    algebraTransformer().visitObject(value, () => {}, (nested) => {
      found ||= test(nested);
      return found ? { shortcut: true } : { continue: !('termType' in nested) };
    });
    return found;
  }
}
