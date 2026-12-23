import type { MediatorQueryOperation } from '@comunica/bus-query-operation';
import type { BindingsStream, IActionContext } from '@comunica/types';
import type { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { termsToCompactString } from '@comunica/utils-bindings-factory';
import { getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { BufferedIterator, EmptyIterator } from 'asynciterator';

/**
 * A term in a graph over which a path is walked.
 */
export interface IPathNode {
  term: RDF.Term;
  graph: RDF.Term;
  /**
   * The nodes that are one step away from this node, or undefined if these have not been looked up yet.
   */
  neighbours?: IPathNode[];
  /**
   * Resolves when the neighbours have been looked up.
   */
  lookup?: Promise<void>;
  /**
   * The nodes that were reached by walks that start from this node.
   */
  reached?: Set<IPathNode>;
}

/**
 * Walks a multi-length property path (* and +) from many terms, while looking up the neighbours of each term only once.
 */
export class PathWalker {
  /**
   * The number of nodes for which a single walk can look up neighbours concurrently.
   */
  public static readonly MAX_LOOKUPS = 16;

  private readonly nodes: Map<string, IPathNode> = new Map();
  private readonly runningLookups: Set<BindingsStream> = new Set();

  public constructor(
    private readonly algebraFactory: AlgebraFactory,
    private readonly predicate: Algebra.Operation,
    private readonly context: IActionContext,
    private readonly mediatorQueryOperation: MediatorQueryOperation,
  ) {}

  /**
   * Find all terms that can be reached from a term.
   * Terms that were already returned by a previous walk with the same start and graph are not returned again.
   * @param start The start of the path.
   * @param reached A term that is known to be reachable from the start, of which the neighbours will be followed.
   * @param graph The graph in which the path is walked.
   */
  public walk(start: RDF.Term, reached: RDF.Term, graph: RDF.Term): AsyncIterator<RDF.Term> {
    const startNode = this.getNode(start, graph);
    startNode.reached ??= new Set();
    const reachedNode = this.getNode(reached, graph);
    return startNode.reached.has(reachedNode) ?
      new EmptyIterator() :
      new PathWalkIterator(this, reachedNode, startNode.reached);
  }

  /**
   * Look up the neighbours of the last node, and start doing so for some of the nodes before it.
   * @param nodes A non-empty array of nodes.
   */
  public async lookUpNeighbours(nodes: IPathNode[]): Promise<void> {
    for (const node of nodes.slice(-PathWalker.MAX_LOOKUPS)) {
      if (!node.lookup) {
        node.lookup = this.lookUpNeighboursOf(node);
        // Errors are handled when the walk arrives at this node
        node.lookup.catch(() => {});
      }
    }
    await nodes.at(-1)!.lookup;
  }

  /**
   * Stop all running lookups.
   */
  public destroy(): void {
    for (const bindingsStream of this.runningLookups) {
      bindingsStream.destroy();
    }
  }

  private async lookUpNeighboursOf(node: IPathNode): Promise<void> {
    const variable = this.algebraFactory.dataFactory.variable!('b');
    const { bindingsStream } = getSafeBindings(await this.mediatorQueryOperation.mediate({
      operation: this.algebraFactory.createPath(node.term, this.predicate, variable, node.graph),
      context: this.context,
    }));
    this.runningLookups.add(bindingsStream);
    const bindings = await bindingsStream.toArray();
    this.runningLookups.delete(bindingsStream);
    node.neighbours = bindings.map(entry => this.getNode(entry.get(variable)!, node.graph));
  }

  private getNode(term: RDF.Term, graph: RDF.Term): IPathNode {
    const key = termsToCompactString([ term, graph ]);
    let node = this.nodes.get(key);
    if (!node) {
      node = { term, graph };
      this.nodes.set(key, node);
    }
    return node;
  }
}

/**
 * Iterates over the terms of a single walk.
 */
class PathWalkIterator extends BufferedIterator<RDF.Term> {
  private readonly pendingNodes: IPathNode[] = [];

  public constructor(
    private readonly walker: PathWalker,
    first: IPathNode,
    private readonly reached: Set<IPathNode>,
  ) {
    super({ autoStart: false, maxBufferSize: 128 });
    this.reach(first);
  }

  private reach(node: IPathNode): void {
    this.reached.add(node);
    this.pendingNodes.push(node);
    this._push(node.term);
  }

  protected override _read(count: number, done: () => void): void {
    while (count > 0 && this.pendingNodes.length > 0) {
      const { neighbours } = this.pendingNodes.at(-1)!;
      if (!neighbours) {
        this.walker.lookUpNeighbours(this.pendingNodes)
          .then(() => this.done ? done() : this._read(count, done))
          .catch(error => this.destroy(error));
        return;
      }
      this.pendingNodes.pop();
      for (const neighbour of neighbours) {
        if (!this.reached.has(neighbour)) {
          this.reach(neighbour);
          count--;
        }
      }
    }
    if (this.pendingNodes.length === 0) {
      this.close();
    }
    done();
  }
}
