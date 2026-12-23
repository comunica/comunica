import { KeysInitQuery } from '@comunica/context-entries';
import type {
  Bindings,
  BindingsStream,
  ComunicaDataFactory,
  FragmentSelectorShape,
  IActionContext,
  IJoinFilter,
  IQueryBindingsOptions,
  IQuerySource,
  QuerySourceReference,
} from '@comunica/types';
import { Algebra, isKnownOperation } from '@comunica/utils-algebra';
import { MetadataValidationState } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator } from 'asynciterator';
import {
  deskolemizeOperation,
  deskolemizePattern,
  hasSkolemizedTerms,
  skolemizeBindings,
  skolemizeBindingsStream,
  skolemizeQuadStream,
} from './utils';

/**
 * A IQuerySource wrapper that skolemizes outgoing quads and bindings.
 */
export class QuerySourceSkolemized implements IQuerySource {
  /**
   * The query source to wrap over.
   */
  public readonly innerSource: IQuerySource;
  /**
   * ID of the inner source, see KeysQuerySourceIdentify.sourceIds.
   */
  public readonly sourceId: string;

  public constructor(innerSource: IQuerySource, sourceId: string) {
    this.innerSource = innerSource;
    this.sourceId = sourceId;
  }

  public async getSelectorShape(context: IActionContext): Promise<FragmentSelectorShape> {
    return this.innerSource.getSelectorShape(context);
  }

  public async getFilterFactor(context: IActionContext): Promise<number> {
    return await this.innerSource.getFilterFactor(context);
  }

  /**
   * Check if skolemization would not change the given operation and its results.
   * @param operation An operation.
   */
  protected canPassThrough(operation: Algebra.Operation): boolean {
    return isKnownOperation(operation, Algebra.Types.PATTERN) && this.innerSource.canContainBlankNodes?.() === false &&
      !hasSkolemizedTerms(operation);
  }

  public canContainBlankNodes(): boolean {
    return this.innerSource.canContainBlankNodes?.() !== false;
  }

  public queryBindings(
    operation: Algebra.Operation,
    context: IActionContext,
    options: IQueryBindingsOptions | undefined,
  ): BindingsStream {
    if (this.canPassThrough(operation)) {
      return this.innerSource.queryBindings(operation, context, options);
    }
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const operationMapped = isKnownOperation(operation, Algebra.Types.PATTERN) ?
      deskolemizePattern(dataFactory, operation, this.sourceId) :
      deskolemizeOperation(dataFactory, operation, this.sourceId);
    if (!operationMapped) {
      const it: BindingsStream = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      it.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality: { type: 'exact', value: 0 },
        variables: [],
      });
      return it;
    }
    return skolemizeBindingsStream(
      dataFactory,
      this.innerSource.queryBindings(operationMapped, context, options),
      this.sourceId,
    );
  }

  public queryBindingsSynchronous(operation: Algebra.Operation, context: IActionContext): Bindings[] | undefined {
    if (!this.innerSource.queryBindingsSynchronous) {
      return undefined;
    }
    if (this.canPassThrough(operation)) {
      return this.innerSource.queryBindingsSynchronous(operation, context);
    }
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const operationMapped = isKnownOperation(operation, Algebra.Types.PATTERN) ?
      deskolemizePattern(dataFactory, operation, this.sourceId) :
      deskolemizeOperation(dataFactory, operation, this.sourceId);
    if (!operationMapped) {
      return [];
    }
    return this.innerSource.queryBindingsSynchronous(operationMapped, context)
      ?.map(bindings => skolemizeBindings(dataFactory, bindings, this.sourceId));
  }

  public prepareLookups(operations: Algebra.Operation[], filters: IJoinFilter[], context: IActionContext): void {
    if (this.innerSource.prepareLookups) {
      const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
      const operationsMapped = operations
        .map(operation => deskolemizeOperation(dataFactory, operation, this.sourceId));
      // Nothing is looked up after an operation that has terms of other sources
      if (operationsMapped.every(operation => operation !== undefined)) {
        this.innerSource.prepareLookups(operationsMapped, filters, context);
      }
    }
  }

  public queryBoolean(operation: Algebra.Ask, context: IActionContext): Promise<boolean> {
    return this.innerSource.queryBoolean(operation, context);
  }

  public queryQuads(operation: Algebra.Operation, context: IActionContext): AsyncIterator<RDF.Quad> {
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const operationMapped = deskolemizeOperation(dataFactory, operation, this.sourceId);
    if (!operationMapped) {
      const it: AsyncIterator<RDF.Quad> = new ArrayIterator<RDF.Quad>([], { autoStart: false });
      it.setProperty('metadata', {
        state: new MetadataValidationState(),
        cardinality: { type: 'exact', value: 0 },
      });
      return it;
    }
    return skolemizeQuadStream(dataFactory, this.innerSource.queryQuads(operationMapped, context), this.sourceId);
  }

  public queryVoid(operation: Algebra.Operation, context: IActionContext): Promise<void> {
    return this.innerSource.queryVoid(operation, context);
  }

  public get referenceValue(): QuerySourceReference {
    return this.innerSource.referenceValue;
  }

  public toString(): string {
    return `${this.innerSource.toString()}(SkolemID:${this.sourceId})`;
  }
}
