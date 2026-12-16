import type { Algebra } from '@comunica/types';
import { TypesComunica } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import { AlgebraFactory as AlgebraFactoryBase } from '@traqula/algebra-transformations-1-2';
import type { QuadTermName } from 'rdf-terms';

type DistinctTerms = Algebra.DistinctTerms;
type Nodes = Algebra.Nodes;

export class AlgebraFactory extends AlgebraFactoryBase {
  public createNodes(graph: RDF.Term, variable: RDF.Variable): Nodes {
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
  ): DistinctTerms {
    return {
      type: TypesComunica.DISTINCT_TERMS,
      variables,
      terms,
      filters,
    };
  }
}
