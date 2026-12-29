import { KeysQueryOperation, KeysQuerySourceIdentify } from '@comunica/context-entries';
import type { IActionContext } from '@comunica/types';
import type { AlgebraFactory } from '@comunica/utils-algebra';
import { Algebra, algebraUtils, isKnownOperation } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { termsToUniqueKey } from 'rdf-string';
import { getVariables, uniqTerms } from 'rdf-terms';

/**
 * Rewrites `?` and `*` paths between two variables, which match every node of the graph with itself,
 * to only match the nodes of a pattern or path that they are joined with.
 */
export class ZeroLengthPathRewriter {
  private readonly canTriplesRepeat: boolean;
  private readonly rewrittenPaths = new Map<Algebra.Operation, Algebra.Union>();

  public constructor(
    private readonly algebraFactory: AlgebraFactory,
    context: IActionContext,
  ) {
    // Patterns match a triple once per source, graph, and traversed document that contains it.
    const sources = context.get(KeysQueryOperation.querySources);
    this.canTriplesRepeat = !sources || sources.length > 1 || [ context, ...sources.map(source => source.context) ]
      .some(sourceContext => [ KeysQueryOperation.unionDefaultGraph, KeysQuerySourceIdentify.traverse ]
        .some(key => sourceContext?.get(key)));
  }

  /**
   * Rewrite all paths in an operation for which another joined pattern or path provides the nodes.
   * @param operation An operation.
   * @return The operation with rewritten paths.
   */
  public rewrite(operation: Algebra.Operation): Algebra.Operation {
    return algebraUtils.mapOperation(operation, {
      [Algebra.Types.JOIN]: {
        preVisitor: (join) => {
          this.rewriteJoinedPaths(join);
          return {};
        },
      },
      [Algebra.Types.PATH]: {
        preVisitor: () => ({ continue: false }),
        transform: (path, originalPath) => this.rewrittenPaths.get(originalPath) ?? path,
      },
    });
  }

  /**
   * Rewrite the paths of a join for which another pattern or path of the join provides the nodes.
   * @param join A join.
   */
  private rewriteJoinedPaths(join: Algebra.Join): void {
    const joinedOperations = this.getJoinedPatternsAndPaths(join);
    const pathsByEnd: Record<string, IZeroLengthPathBetweenVariables[]> = {};
    for (const path of joinedOperations.filter(operation => this.isZeroLengthPathBetweenVariables(operation))) {
      for (const end of [ path.subject, path.object ]) {
        (pathsByEnd[termsToUniqueKey([ end, path.graph ])] ??= []).push(path);
      }
    }
    // Fewer variables usually means fewer nodes.
    const nodeProviders = joinedOperations
      .filter(operation => isKnownOperation(operation, Algebra.Types.PATTERN) ||
        !this.matchesZeroLength(operation.predicate))
      .sort((left, right) => algebraUtils.getVariableNames(left).size - algebraUtils.getVariableNames(right).size);

    for (const nodeProvider of nodeProviders) {
      for (const end of [ nodeProvider.subject, nodeProvider.object ]) {
        for (const path of pathsByEnd[termsToUniqueKey([ end, nodeProvider.graph ])] ?? []) {
          if (!this.rewrittenPaths.has(path)) {
            const joinedEnd = <RDF.Variable> end;
            this.rewrittenPaths
              .set(path, this.rewritePath(path, joinedEnd, this.getNodesOperation(nodeProvider, joinedEnd)));
            // Rewritten paths no longer need all nodes, so they can provide nodes to the remaining paths.
            nodeProviders.push(path);
          }
        }
      }
    }
  }

  /**
   * Get an operation that binds the joined end of a path to at least the nodes that a pattern or path binds it to.
   * For repeated paths, this only takes a single step, so that these are not walked twice.
   * @param nodeProvider A pattern or path.
   * @param joinedEnd The end of the pattern or path to bind.
   * @return The operation.
   */
  private getNodesOperation(
    nodeProvider: Algebra.Pattern | Algebra.Path,
    joinedEnd: RDF.Variable,
  ): Algebra.Operation {
    if (!isKnownOperation(nodeProvider, Algebra.Types.PATH)) {
      return nodeProvider;
    }
    const { subject, predicate, graph } = nodeProvider;
    if (!isKnownOperation(predicate, Algebra.Types.ONE_OR_MORE_PATH) &&
      !isKnownOperation(predicate, Algebra.Types.ZERO_OR_MORE_PATH) &&
      !isKnownOperation(predicate, Algebra.Types.ZERO_OR_ONE_PATH)) {
      return nodeProvider;
    }
    // A single step can have another other end than the whole path.
    const otherEnd = this.algebraFactory.dataFactory.variable!('__comunica_path_end');
    const singleStep = joinedEnd.equals(subject) ?
      this.algebraFactory.createPath(joinedEnd, predicate.path, otherEnd, graph) :
      this.algebraFactory.createPath(otherEnd, predicate.path, joinedEnd, graph);
    const rewrittenPath = this.rewrittenPaths.get(nodeProvider);
    return rewrittenPath ? this.algebraFactory.createUnion([ singleStep, rewrittenPath.input[1] ]) : singleStep;
  }

  /**
   * Rewrite a path into the union of its solutions of non-zero length and those of zero length.
   * @param path A path that also matches with zero length.
   * @param joinedEnd The end of the path that is bound by the nodes operation.
   * @param nodesOperation An operation that binds the joined end to at least the nodes that the path is joined on.
   * @return A union that replaces the path.
   */
  private rewritePath(
    path: IZeroLengthPathBetweenVariables,
    joinedEnd: RDF.Variable,
    nodesOperation: Algebra.Operation,
  ): Algebra.Union {
    const { algebraFactory } = this;
    const { subject, predicate, object, graph } = path;
    const nonZeroPredicate = isKnownOperation(predicate, Algebra.Types.ZERO_OR_MORE_PATH) ?
      algebraFactory.createOneOrMorePath(predicate.path) :
      predicate.path;

    // Exclude self-loops, as these also match with zero length.
    const nonZeroLength = algebraFactory.createFilter(
      algebraFactory.createPath(subject, nonZeroPredicate, object, graph),
      algebraFactory.createOperatorExpression('!', [ algebraFactory.createOperatorExpression('sameterm', [
        algebraFactory.createTermExpression(subject),
        algebraFactory.createTermExpression(object),
      ]) ]),
    );

    const zeroLength = algebraFactory.createExtend(
      algebraFactory.createDistinct(algebraFactory.createProject(nodesOperation, getVariables([ joinedEnd, graph ]))),
      joinedEnd.equals(subject) ? object : subject,
      algebraFactory.createTermExpression(joinedEnd),
    );

    const nonZeroLengthDistinct = this.canHaveDuplicates(nonZeroPredicate) ?
      algebraFactory.createDistinct(nonZeroLength) :
      nonZeroLength;
    return { ...algebraFactory.createUnion([ nonZeroLengthDistinct, zeroLength ]), replacedPath: path };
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
   * Check if an operation is a `?` or `*` path between two different variables that this actor can rewrite.
   * The repeated path itself must not match with zero length, as it would then still need all nodes.
   * @param operation An operation.
   * @return If the operation can be rewritten.
   */
  private isZeroLengthPathBetweenVariables(operation: Algebra.Operation): operation is IZeroLengthPathBetweenVariables {
    return isKnownOperation(operation, Algebra.Types.PATH) &&
      operation.subject.termType === 'Variable' && operation.object.termType === 'Variable' &&
      uniqTerms([ operation.subject, operation.object, operation.graph ]).length === 3 &&
      (isKnownOperation(operation.predicate, Algebra.Types.ZERO_OR_ONE_PATH) ||
        isKnownOperation(operation.predicate, Algebra.Types.ZERO_OR_MORE_PATH)) &&
      !this.matchesZeroLength(operation.predicate.path);
  }

  /**
   * Check if a path predicate matches with zero length, which can bind terms that are not nodes of the graph.
   * @param predicate A path predicate.
   * @return If the predicate matches with zero length.
   */
  private matchesZeroLength(predicate: Algebra.Operation): boolean {
    if (isKnownOperation(predicate, Algebra.Types.ALT)) {
      return predicate.input.some(subPredicate => this.matchesZeroLength(subPredicate));
    }
    if (isKnownOperation(predicate, Algebra.Types.SEQ)) {
      return predicate.input.every(subPredicate => this.matchesZeroLength(subPredicate));
    }
    if (isKnownOperation(predicate, Algebra.Types.INV) || isKnownOperation(predicate, Algebra.Types.ONE_OR_MORE_PATH)) {
      return this.matchesZeroLength(predicate.path);
    }
    return predicate.type === Algebra.Types.ZERO_OR_ONE_PATH || predicate.type === Algebra.Types.ZERO_OR_MORE_PATH;
  }

  /**
   * Check if a path predicate can match the same subject and object multiple times.
   * @param predicate A path predicate.
   * @return If the predicate can give duplicate solutions.
   */
  private canHaveDuplicates(predicate: Algebra.Operation): boolean {
    if (isKnownOperation(predicate, Algebra.Types.INV)) {
      return this.canHaveDuplicates(predicate.path);
    }
    return predicate.type === Algebra.Types.LINK ?
      this.canTriplesRepeat :
      predicate.type !== Algebra.Types.ONE_OR_MORE_PATH;
  }
}

/**
 * A `?` or `*` path between two variables.
 */
interface IZeroLengthPathBetweenVariables extends Algebra.Path {
  subject: RDF.Variable;
  predicate: Algebra.ZeroOrOnePath | Algebra.ZeroOrMorePath;
  object: RDF.Variable;
}
