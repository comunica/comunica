import {
  ActorRdfJoinSelectivityVariableCounting,
} from '@comunica/actor-rdf-join-selectivity-variable-counting';
import type { AlgebraFactory } from '@comunica/utils-algebra';
import { Algebra, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { termsToUniqueKey } from 'rdf-string';
import { getVariables, uniqTerms } from 'rdf-terms';

/**
 * Assigns the nodes that `?` and `*` paths between two variables start from,
 * if a pattern or path that they are joined with provides these.
 */
export class PathNodesAssigner {
  private readonly pathsWithNodes = new Map<Algebra.Operation, Algebra.Path>();

  public constructor(private readonly algebraFactory: AlgebraFactory) {}

  /**
   * Assign nodes to all paths in an operation for which another joined pattern or path provides these.
   * @param operation An operation.
   * @return The operation with these paths.
   */
  public assignNodes(operation: Algebra.Operation): Algebra.Operation {
    return algebraUtils.mapOperation(operation, {
      [Algebra.Types.JOIN]: { preVisitor: (join) => {
        this.assignNodesToJoinedPaths(join);
        return {};
      } },
      [Algebra.Types.PATH]: {
        preVisitor: () => ({ continue: false }),
        transform: (path, originalPath) => this.pathsWithNodes.get(originalPath) ?? path,
      },
    });
  }

  /**
   * Assign nodes to the paths of a join.
   * @param join A join.
   */
  private assignNodesToJoinedPaths(join: Algebra.Join): void {
    const joinedOperations = this.getJoinedPatternsAndPaths(join);
    const pathsByEnd: Record<string, IRepeatedPath[]> = {};
    const zeroLengthTypes = [ Algebra.Types.ZERO_OR_ONE_PATH, Algebra.Types.ZERO_OR_MORE_PATH ];
    for (const path of joinedOperations.filter(operation => this.isPathBetweenVariables(operation, zeroLengthTypes))) {
      for (const end of [ path.subject, path.object ]) {
        (pathsByEnd[termsToUniqueKey([ end, path.graph ])] ??= []).push(path);
      }
    }
    // A cheaper pattern or path usually has fewer nodes.
    const nodeProviders = joinedOperations
      .filter(operation => isKnownOperation(operation, Algebra.Types.PATTERN) ||
        !this.matchesZeroLength(operation.predicate))
      .sort((left, right) => ActorRdfJoinSelectivityVariableCounting.getPatternCost(left) -
        ActorRdfJoinSelectivityVariableCounting.getPatternCost(right));

    for (const nodeProvider of nodeProviders) {
      for (const end of [ nodeProvider.subject, nodeProvider.object ]) {
        for (const path of pathsByEnd[termsToUniqueKey([ end, nodeProvider.graph ])] ?? []) {
          if (!this.pathsWithNodes.has(path)) {
            this.pathsWithNodes.set(path, this.startPathFromNodes(path, <RDF.Variable> end, nodeProvider));
            // Paths with nodes no longer need all nodes, so they can provide nodes to the remaining paths.
            nodeProviders.push(path);
          }
        }
      }
    }
  }

  /**
   * Let a path start from the nodes that a pattern or path binds one of its ends to.
   * @param path A path.
   * @param start The end of the path to start from.
   * @param nodeProvider A pattern or path that binds this end.
   * @return The path with these nodes, which is inverted if it starts from its object.
   */
  private startPathFromNodes(
    path: IRepeatedPath,
    start: RDF.Variable,
    nodeProvider: Algebra.Pattern | Algebra.Path,
  ): Algebra.Path {
    const { algebraFactory } = this;
    const { subject, predicate, object, graph } = path;
    const nodes = algebraFactory.createDistinct(
      algebraFactory.createProject(this.getNodesOperation(nodeProvider), getVariables([ start, graph ])),
    );
    if (start.equals(subject)) {
      return algebraFactory.createPath(subject, predicate, object, graph, nodes);
    }
    const inversePredicate = { ...predicate, path: algebraFactory.createInv(predicate.path) };
    return algebraFactory.createPath(object, inversePredicate, subject, graph, nodes);
  }

  /**
   * Get an operation that gives all nodes that the ends of a pattern or path can be bound to, and possibly more.
   * Repeated paths are replaced by a single step, so that these are not walked twice.
   * @param nodeProvider A pattern or path.
   * @return The operation.
   */
  private getNodesOperation(nodeProvider: Algebra.Pattern | Algebra.Path): Algebra.Pattern | Algebra.Path {
    const { algebraFactory } = this;
    const pathWithNodes = this.pathsWithNodes.get(nodeProvider);
    if (pathWithNodes) {
      // The step of a `?` path is not limited to the assigned nodes, so it reaches all nodes that a `*` path reaches.
      const { subject, predicate, object, graph, nodes } = pathWithNodes;
      const step = algebraFactory.createZeroOrOnePath((<Algebra.ZeroOrMorePath> predicate).path);
      return algebraFactory.createPath(subject, step, object, graph, nodes);
    }
    if (this.isPathBetweenVariables(nodeProvider, [ Algebra.Types.ONE_OR_MORE_PATH ])) {
      const { subject, predicate, object, graph } = nodeProvider;
      return algebraFactory.createPath(subject, predicate.path, object, graph);
    }
    return nodeProvider;
  }

  /**
   * Get the patterns and paths within an operation that contribute to every solution of that operation.
   * @param operation An operation.
   * @return The patterns and paths, which are all joined with each other.
   */
  private getJoinedPatternsAndPaths(operation: Algebra.Operation): (Algebra.Pattern | Algebra.Path)[] {
    if (isKnownOperation(operation, Algebra.Types.PATTERN) || isKnownOperation(operation, Algebra.Types.PATH)) {
      return [ operation ];
    }
    const subOperations = algebraUtils.getSubOperations(operation);
    switch (operation.type) {
      case Algebra.Types.JOIN:
      case Algebra.Types.BGP:
      case Algebra.Types.FILTER:
      case Algebra.Types.EXTEND:
        return subOperations.flatMap(subOperation => this.getJoinedPatternsAndPaths(subOperation));
      case Algebra.Types.LEFT_JOIN:
      case Algebra.Types.MINUS:
        return this.getJoinedPatternsAndPaths(subOperations[0]);
      default:
        return [];
    }
  }

  /**
   * Check if an operation is a path between two different variables, which are also not its graph.
   * @param operation An operation.
   * @param predicateTypes The types that the predicate of the path can have.
   * @return If the operation is such a path.
   */
  private isPathBetweenVariables(operation: Algebra.Operation, predicateTypes: string[]): operation is IRepeatedPath {
    return isKnownOperation(operation, Algebra.Types.PATH) && predicateTypes.includes(operation.predicate.type) &&
      operation.subject.termType === 'Variable' && operation.object.termType === 'Variable' &&
      uniqTerms([ operation.subject, operation.object, operation.graph ]).length === 3;
  }

  /**
   * Check if a path predicate matches with zero length, which can bind terms that are not nodes of the graph.
   * @param predicate A path predicate.
   * @return If the predicate matches with zero length.
   */
  private matchesZeroLength(predicate: Algebra.Operation): boolean {
    const subPredicates = algebraUtils.getSubOperations(predicate);
    switch (predicate.type) {
      case Algebra.Types.ZERO_OR_ONE_PATH:
      case Algebra.Types.ZERO_OR_MORE_PATH:
        return true;
      case Algebra.Types.SEQ:
        return subPredicates.every(subPredicate => this.matchesZeroLength(subPredicate));
      default:
        return subPredicates.some(subPredicate => this.matchesZeroLength(subPredicate));
    }
  }
}

/**
 * A path that takes at most one step, or repeats a step.
 */
interface IRepeatedPath extends Algebra.Path {
  predicate: Algebra.ZeroOrOnePath | Algebra.ZeroOrMorePath | Algebra.OneOrMorePath;
}
