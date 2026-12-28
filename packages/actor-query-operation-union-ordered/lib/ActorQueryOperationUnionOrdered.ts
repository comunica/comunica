import { ActorQueryOperationUnion } from '@comunica/actor-query-operation-union';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperationTypedMediated } from '@comunica/bus-query-operation';
import type { MediatorRdfMetadataAccumulate } from '@comunica/bus-rdf-metadata-accumulate';
import type { IActorTest, TestResult } from '@comunica/core';
import { failTest, passTestVoid } from '@comunica/core';
import type {
  IActionContext,
  IIdOrder,
  IQueryOperationResult,
  IQueryOperationResultBindings,
  MetadataBindings,
  TermsOrder,
} from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { OrderedUnionIterator } from './OrderedUnionIterator';

/**
 * A union actor that keeps the term orders or id orders of its inputs.
 */
export class ActorQueryOperationUnionOrdered extends ActorQueryOperationTypedMediated<Algebra.Union> {
  public readonly mediatorRdfMetadataAccumulate: MediatorRdfMetadataAccumulate;

  public constructor(args: IActorQueryOperationUnionOrderedArgs) {
    super(args, Algebra.Types.UNION);
    this.mediatorRdfMetadataAccumulate = args.mediatorRdfMetadataAccumulate;
  }

  /**
   * The longest term order that all inputs are sorted on.
   * @param metadatas The metadata of the inputs.
   * @param variables The names of the variables on which an order is useful.
   */
  public static getUsefulOrder(
    metadatas: MetadataBindings[],
    variables: string[],
  ): TermsOrder<RDF.Variable> | undefined {
    return ActorQueryOperationUnionOrdered
      .getUsefulPrefix(metadatas.map(metadata => metadata.termOrder ?? []), metadatas, variables);
  }

  /**
   * The longest id order that all inputs are sorted on, in the same scope.
   * @param metadatas The metadata of the inputs.
   * @param variables The names of the variables on which an order is useful.
   */
  public static getUsefulIdOrder(
    metadatas: MetadataBindings[],
    variables: string[],
  ): IIdOrder<RDF.Variable> | undefined {
    const idOrder = metadatas[0]?.idOrder;
    if (!idOrder || metadatas.some(metadata => metadata.idOrder?.scope !== idOrder.scope)) {
      return undefined;
    }
    const order = ActorQueryOperationUnionOrdered
      .getUsefulPrefix(metadatas.map(metadata => metadata.idOrder!.order), metadatas, variables);
    return order && { ...idOrder, order };
  }

  /**
   * The longest prefix of the given orders that they share, on variables that all inputs bind.
   * @param orders The orders of the inputs.
   * @param metadatas The metadata of the inputs.
   * @param variables The names of the variables on which an order is useful.
   */
  protected static getUsefulPrefix(
    orders: TermsOrder<RDF.Variable>[],
    metadatas: MetadataBindings[],
    variables: string[],
  ): TermsOrder<RDF.Variable> | undefined {
    const prefix: TermsOrder<RDF.Variable> = [];
    for (let i = 0; i < Math.min(...orders.map(order => order.length)); i++) {
      const entry = orders[0][i];
      if (!orders.every(order => order[i].term.value === entry.term.value && order[i].direction === entry.direction) ||
        !metadatas.every(metadata => metadata.variables
          .some(variable => variable.variable.value === entry.term.value && !variable.canBeUndef))) {
        break;
      }
      prefix.push(entry);
    }
    return prefix.length > 0 && variables.includes(prefix[0].term.value) ? prefix : undefined;
  }

  public async testOperation(operation: Algebra.Union, _context: IActionContext): Promise<TestResult<IActorTest>> {
    const variables = operation.metadata?.orderUseful;
    if (!Array.isArray(variables) || variables.length === 0) {
      return failTest(`${this.name} only handles unions whose order is useful to a join`);
    }
    return passTestVoid();
  }

  public async runOperation(operation: Algebra.Union, context: IActionContext): Promise<IQueryOperationResult> {
    const variables = <string[]> operation.metadata!.orderUseful;
    const outputs: IQueryOperationResultBindings[] = (await Promise.all(operation.input
      .map(subOperation => this.mediatorQueryOperation.mediate({ operation: subOperation, context }))))
      .map(getSafeBindings);

    const bindingsStream = new OrderedUnionIterator(outputs.map(output => output.bindingsStream));
    const metadata = async(): Promise<MetadataBindings> => {
      const metadatas = await Promise.all(outputs.map(output => output.metadata()));
      const unionMetadata = await ActorQueryOperationUnion
        .unionMetadata(metadatas, true, context, this.mediatorRdfMetadataAccumulate);
      const termOrder = ActorQueryOperationUnionOrdered.getUsefulOrder(metadatas, variables);
      const idOrder = termOrder ? undefined : ActorQueryOperationUnionOrdered.getUsefulIdOrder(metadatas, variables);
      const order = bindingsStream.useOrder(termOrder ?? idOrder?.order, idOrder?.compare);
      if (!order) {
        return unionMetadata;
      }
      return {
        ...unionMetadata,
        ...idOrder ? { idOrder: { ...idOrder, order }} : { termOrder: order },
        canSeek: metadatas.every(entry => entry.canSeek) || undefined,
      };
    };
    return { type: 'bindings', bindingsStream, metadata };
  }
}

export interface IActorQueryOperationUnionOrderedArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * A mediator for accumulating metadata.
   */
  mediatorRdfMetadataAccumulate: MediatorRdfMetadataAccumulate;
}
