import type { Algebra } from '@comunica/types';
import { TypesComunica } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import { AlgebraFactory as AlgebraFactoryBase } from '@traqula/algebra-transformations-1-2';
import type { QuadTermName } from 'rdf-terms';

export class AlgebraFactory extends AlgebraFactoryBase {
  /**
   * Create a path.
   * @param subject The subject.
   * @param predicate The path predicate.
   * @param object The object.
   * @param graph The graph, or undefined for the default graph.
   * @param nodes The nodes that the path starts from, or undefined for all nodes of the graph.
   * @return The path.
   */
  public override createPath(
    subject: RDF.Term,
    predicate: Algebra.Operation,
    object: RDF.Term,
    graph?: RDF.Term,
    nodes?: Algebra.Operation,
  ): ReturnType<AlgebraFactoryBase['createPath']> & Pick<Algebra.PathUnopened, 'nodes'> {
    const path = super.createPath(subject, predicate, object, graph);
    return nodes ? { ...path, nodes } : path;
  }

  public createNodes(graph: RDF.Term, variable: RDF.Variable): Algebra.Nodes {
    return {
      type: TypesComunica.NODES,
      graph,
      variable,
    };
  }

  public createDistinctTerms(
    variables: RDF.Variable[],
    terms: Record<string, QuadTermName>,
    filters?: Partial<Record<QuadTermName, RDF.Term>>,
  ): Algebra.DistinctTerms {
    return {
      type: TypesComunica.DISTINCT_TERMS,
      variables,
      terms,
      filters,
    };
  }
}
