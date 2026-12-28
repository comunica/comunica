import { KeysInitQuery } from '@comunica/context-entries';
import type {
  Bindings,
  BindingsStream,
  ComunicaDataFactory,
  FragmentSelectorShape,
  IActionContext,
  IQueryBindingsOptions,
  IQuerySource,
  QuerySourceReference,
} from '@comunica/types';
import { Algebra, isKnownOperation } from '@comunica/utils-algebra';
import { MetadataValidationState } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator } from 'asynciterator';
import { EncodedBlankNodeMapping } from './EncodedBlankNodeMapping';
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
  /**
   * For sources that encode terms, the mapping of their blank nodes to skolemized ones.
   */
  protected readonly blankNodeMapping: EncodedBlankNodeMapping | undefined;

  public constructor(innerSource: IQuerySource, sourceId: string) {
    this.innerSource = innerSource;
    this.sourceId = sourceId;
    this.blankNodeMapping = innerSource.isEncodedTerm ?
      new EncodedBlankNodeMapping(term => this.isEncodedTerm(term)) :
      undefined;
  }

  public async getSelectorShape(context: IActionContext): Promise<FragmentSelectorShape> {
    return this.innerSource.getSelectorShape(context);
  }

  public async getFilterFactor(context: IActionContext): Promise<number> {
    return await this.innerSource.getFilterFactor(context);
  }

  /**
   * If a term is an encoded term of the inner source, which is kept as is.
   */
  public isEncodedTerm(term: RDF.Term): boolean {
    return Boolean(this.innerSource.isEncodedTerm?.(term));
  }

  /**
   * Check if skolemization would not change the given operation and its results.
   * @param operation An operation.
   */
  protected canPassThrough(operation: Algebra.Operation): boolean {
    return isKnownOperation(operation, Algebra.Types.PATTERN) && this.innerSource.canContainBlankNodes?.() === false &&
      !hasSkolemizedTerms(operation, (term: RDF.Term) => this.isEncodedTerm(term));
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
      deskolemizePattern(dataFactory, operation, this.sourceId, (term: RDF.Term) => this.isEncodedTerm(term)) :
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
      this.blankNodeMapping,
    );
  }

  public queryBindingsSynchronous(
    operation: Algebra.Operation,
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): Bindings[] | undefined {
    if (!this.innerSource.queryBindingsSynchronous) {
      return undefined;
    }
    if (this.canPassThrough(operation)) {
      return this.innerSource.queryBindingsSynchronous(operation, context, options);
    }
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    const operationMapped = isKnownOperation(operation, Algebra.Types.PATTERN) ?
      deskolemizePattern(dataFactory, operation, this.sourceId, (term: RDF.Term) => this.isEncodedTerm(term)) :
      deskolemizeOperation(dataFactory, operation, this.sourceId);
    if (!operationMapped) {
      return [];
    }
    return this.innerSource.queryBindingsSynchronous(operationMapped, context, options)
      ?.map(bindings => skolemizeBindings(dataFactory, bindings, this.sourceId, this.blankNodeMapping));
  }

  public queryBindingsBatch(
    operations: Algebra.Operation[],
    context: IActionContext,
    options?: IQueryBindingsOptions,
  ): Bindings[][] | Promise<Bindings[][]> | undefined {
    if (!this.innerSource.queryBindingsBatch) {
      return undefined;
    }
    if (operations.every(operation => this.canPassThrough(operation))) {
      return this.innerSource.queryBindingsBatch(operations, context, options);
    }
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    // Operations with terms of other sources have no results here
    const mapped: Algebra.Operation[] = [];
    const indexes: number[] = [];
    for (const [ i, operation ] of operations.entries()) {
      const operationMapped = isKnownOperation(operation, Algebra.Types.PATTERN) ?
        deskolemizePattern(dataFactory, operation, this.sourceId, (term: RDF.Term) => this.isEncodedTerm(term)) :
        deskolemizeOperation(dataFactory, operation, this.sourceId);
      if (operationMapped) {
        mapped.push(operationMapped);
        indexes.push(i);
      }
    }
    if (mapped.length === 0) {
      return operations.map(() => []);
    }
    const batches = this.innerSource.queryBindingsBatch(mapped, context, options);
    if (!batches) {
      return undefined;
    }
    const finish = (results: Bindings[][]): Bindings[][] => {
      const skolemized: Bindings[][] = operations.map(() => []);
      for (const [ j, i ] of indexes.entries()) {
        skolemized[i] = results[j]
          .map(bindings => skolemizeBindings(dataFactory, bindings, this.sourceId, this.blankNodeMapping));
      }
      return skolemized;
    };
    return Array.isArray(batches) ? finish(batches) : batches.then(finish);
  }

  public decodeTerms(terms: RDF.Term[]): Promise<void> | undefined {
    return this.innerSource.decodeTerms?.(terms);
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
