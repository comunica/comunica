import type * as RDF from '@rdfjs/types';

/**
 * Replaces blank nodes by fresh blank nodes of a data factory, using one fresh blank node per label.
 * Create one instance per scope in which equal labels denote the same blank node, such as a solution.
 */
export class BlankNodeLocalizer {
  private readonly freshBlankNodes = new Map<string, RDF.BlankNode>();

  /**
   * Create a localizer without any fresh blank nodes yet.
   * @param dataFactory The data factory that creates fresh blank nodes.
   */
  public constructor(private readonly dataFactory: RDF.DataFactory) {}

  /**
   * Get the fresh blank node for the label of the given blank node, creating it on first use.
   * @param blankNode The blank node to localize.
   * @return The fresh blank node.
   */
  public localize(blankNode: RDF.BlankNode): RDF.BlankNode {
    let freshBlankNode = this.freshBlankNodes.get(blankNode.value);
    if (!freshBlankNode) {
      freshBlankNode = this.dataFactory.blankNode();
      this.freshBlankNodes.set(blankNode.value, freshBlankNode);
    }
    return freshBlankNode;
  }
}
