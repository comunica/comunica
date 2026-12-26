import type { IBindingsContextMergeHandler, MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type { ComunicaDataFactory, IActionContext } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import type { IContextHolder } from './Bindings';
import { Bindings } from './Bindings';
import { BindingsShape } from './BindingsShape';

/**
 * A Bindings factory that provides Bindings backed by arrays of terms.
 */
export class BindingsFactory implements RDF.BindingsFactory {
  private readonly dataFactory: ComunicaDataFactory;
  /**
   * The initial context of all created bindings, which is never modified.
   */
  private readonly contextHolder: IContextHolder | undefined;

  public constructor(
    dataFactory: ComunicaDataFactory,
    contextMergeHandlers?: Record<string, IBindingsContextMergeHandler<any>>,
  ) {
    this.dataFactory = dataFactory;
    this.contextHolder = contextMergeHandlers ? { contextMergeHandlers } : undefined;
  }

  public static async create(
    mediatorMergeBindingsContext: MediatorMergeBindingsContext,
    context: IActionContext,
    dataFactory: ComunicaDataFactory,
  ): Promise<BindingsFactory> {
    return new BindingsFactory(
      dataFactory,
      (await mediatorMergeBindingsContext.mediate({ context })).mergeHandlers,
    );
  }

  public bindings(entries: [RDF.Variable, RDF.Term][] = []): Bindings {
    return Bindings.fromEntries(this.dataFactory, entries, this.contextHolder);
  }

  /**
   * Prepare the creation of many bindings with the same variables.
   * This is more efficient than calling `bindings` for each of them.
   * @param variables The variables, without duplicates.
   * @return A function that creates bindings from the terms of these variables, in the same order.
   *         The array of terms must not be modified afterwards.
   */
  public forVariables(variables: RDF.Variable[]): (terms: RDF.Term[]) => Bindings {
    let shape = BindingsShape.EMPTY;
    for (const variable of variables) {
      shape = shape.extend(variable.value);
    }
    return terms => new Bindings(this.dataFactory, shape, terms, this.contextHolder);
  }

  public fromBindings(bindings: RDF.Bindings): Bindings {
    return this.bindings([ ...bindings ]);
  }

  public fromRecord(record: Record<string, RDF.Term>): Bindings {
    return this.bindings(Object.entries(record).map(([ key, value ]) => [ this.dataFactory.variable(key), value ]));
  }
}
