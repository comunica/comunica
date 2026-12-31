import type { IBindingsContextMergeHandler } from '@comunica/bus-merge-bindings-context';
import { ActionContext } from '@comunica/core';
import type { ComunicaDataFactory, IActionContext, IActionContextKey } from '@comunica/types';
import type * as RDF from '@rdfjs/types';
import { BindingsShape } from './BindingsShape';
import { bindingsToString } from './bindingsToString';

/**
 * A Bindings object backed by an array of terms, which is never modified after construction.
 * The variables of these terms are in a shape, which is shared with other bindings.
 *
 * Bindings should be created via a BindingsFactory.
 */
export class Bindings implements RDF.Bindings {
  public readonly type = 'bindings';

  private readonly dataFactory: ComunicaDataFactory;
  private readonly shape: BindingsShape;
  private readonly terms: RDF.Term[];
  private readonly contextHolder: IContextHolder | undefined;

  /**
   * @param dataFactory The data factory.
   * @param shape The variables.
   * @param terms The term of each variable in the shape. This array must not be modified afterwards.
   * @param contextHolder The optional context.
   */
  public constructor(
    dataFactory: ComunicaDataFactory,
    shape: BindingsShape,
    terms: RDF.Term[],
    contextHolder?: IContextHolder,
  ) {
    this.dataFactory = dataFactory;
    this.shape = shape;
    this.terms = terms;
    this.contextHolder = contextHolder;
  }

  /**
   * Create bindings from entries, where later entries overwrite earlier ones with the same variable.
   * @param dataFactory The data factory.
   * @param entries The variables and their terms.
   * @param contextHolder The optional context.
   */
  public static fromEntries(
    dataFactory: ComunicaDataFactory,
    entries: [RDF.Variable, RDF.Term][],
    contextHolder?: IContextHolder,
  ): Bindings {
    let shape = BindingsShape.EMPTY;
    for (const entry of entries) {
      const name = entry[0].value;
      if (!shape.positions.has(name)) {
        shape = shape.extend(name);
      }
    }
    // eslint-disable-next-line unicorn/no-new-array
    const terms = new Array<RDF.Term>(shape.positions.size);
    for (const entry of entries) {
      terms[shape.positions.get(entry[0].value)!] = entry[1];
    }
    return new Bindings(dataFactory, shape, terms, contextHolder);
  }

  public has(key: RDF.Variable | string): boolean {
    return this.shape.positions.has(typeof key === 'string' ? key : key.value);
  }

  public get(key: RDF.Variable | string): RDF.Term | undefined {
    const position = this.shape.positions.get(typeof key === 'string' ? key : key.value);
    return position === undefined ? undefined : this.terms[position];
  }

  public set(key: RDF.Variable | string, value: RDF.Term): Bindings {
    const name = typeof key === 'string' ? key : key.value;
    const position = this.shape.positions.get(name);
    if (position === undefined) {
      return new Bindings(
        this.dataFactory,
        this.shape.extend(name),
        Bindings.appendTerms(this.terms, [ value ], [ 0 ]),
        this.contextHolder,
      );
    }
    const terms = [ ...this.terms ];
    terms[position] = value;
    return new Bindings(this.dataFactory, this.shape, terms, this.contextHolder);
  }

  public delete(key: RDF.Variable | string): Bindings {
    const name = typeof key === 'string' ? key : key.value;
    return this.filter((_value, variable) => variable.value !== name);
  }

  public keys(): Iterable<RDF.Variable> {
    return this.shape.getVariables(this.dataFactory).values();
  }

  public values(): Iterable<RDF.Term> {
    return this.terms.values();
  }

  public forEach(fn: (value: RDF.Term, key: RDF.Variable) => any): void {
    let position = 0;
    for (const variable of this.shape.getVariables(this.dataFactory)) {
      fn(this.terms[position++], variable);
    }
  }

  public get size(): number {
    return this.terms.length;
  }

  public* [Symbol.iterator](): Iterator<[RDF.Variable, RDF.Term]> {
    for (const [ position, variable ] of this.shape.getVariables(this.dataFactory).entries()) {
      yield [ variable, this.terms[position] ];
    }
  }

  public equals(other: RDF.Bindings | null | undefined): boolean {
    if (!other) {
      return false;
    }
    if (this === other) {
      return true;
    }

    // First check if size is equal
    if (this.size !== other.size) {
      return false;
    }

    // Then check if keys and values are equal
    for (const key of this.keys()) {
      if (!this.get(key)?.equals(other.get(key))) {
        return false;
      }
    }

    return true;
  }

  public filter(fn: (value: RDF.Term, key: RDF.Variable) => boolean): Bindings {
    let shape = BindingsShape.EMPTY;
    const positions: number[] = [];
    let position = 0;
    for (const variable of this.shape.getVariables(this.dataFactory)) {
      if (fn(this.terms[position], variable)) {
        shape = shape.extend(variable.value);
        positions.push(position);
      }
      position++;
    }
    return new Bindings(this.dataFactory, shape, positions.map(i => this.terms[i]), this.contextHolder);
  }

  public map(fn: (value: RDF.Term, key: RDF.Variable) => RDF.Term): Bindings {
    const variables = this.shape.getVariables(this.dataFactory);
    return new Bindings(
      this.dataFactory,
      this.shape,
      this.terms.map((value, position) => fn(value, variables[position])),
      this.contextHolder,
    );
  }

  public merge(other: RDF.Bindings | Bindings): Bindings | undefined {
    if (!(other instanceof Bindings)) {
      return this.merge(this.fromBindings(other));
    }
    if (this.size < other.size) {
      return other.merge(this);
    }

    const { shape, common, added } = this.shape.merge(other.shape);
    for (const { left, right } of common) {
      if (!this.terms[left].equals(other.terms[right])) {
        return;
      }
    }
    return this.createBindingsWithContexts(shape, Bindings.appendTerms(this.terms, other.terms, added), other);
  }

  public mergeWith(
    merger: (self: RDF.Term, other: RDF.Term, key: RDF.Variable) => RDF.Term,
    other: RDF.Bindings | Bindings,
  ): Bindings {
    if (!(other instanceof Bindings)) {
      return this.mergeWith(merger, this.fromBindings(other));
    }
    if (this.size < other.size) {
      return other.mergeWith(merger, this);
    }

    const { shape, common, added } = this.shape.merge(other.shape);
    const terms = [ ...this.terms ];
    for (const { left, right } of common) {
      if (!terms[left].equals(other.terms[right])) {
        const variable = this.shape.getVariables(this.dataFactory)[left];
        terms[left] = merger(terms[left], other.terms[right], variable);
      }
    }
    return this.createBindingsWithContexts(shape, Bindings.appendTerms(terms, other.terms, added), other);
  }

  /**
   * Append the other terms at the given positions, which only copies the terms if there is something to append.
   */
  private static appendTerms(terms: RDF.Term[], otherTerms: RDF.Term[], positions: number[]): RDF.Term[] {
    if (positions.length === 0) {
      return terms;
    }
    // Pushing to a copy instead would reserve memory for many more terms
    // eslint-disable-next-line unicorn/no-new-array
    const appended = new Array<RDF.Term>(terms.length + positions.length);
    let length = 0;
    for (const term of terms) {
      appended[length++] = term;
    }
    for (const position of positions) {
      appended[length++] = otherTerms[position];
    }
    return appended;
  }

  /**
   * Convert bindings of another implementation.
   */
  private fromBindings(other: RDF.Bindings): Bindings {
    return Bindings.fromEntries(this.dataFactory, [ ...other ], (<Bindings> other).contextHolder);
  }

  protected createBindingsWithContexts(shape: BindingsShape, terms: RDF.Term[], other: Bindings): Bindings {
    // If any context is empty, we skip merging contexts
    if (this.contextHolder && this.contextHolder.context) {
      let mergedContext = this.contextHolder.context;
      // Only merge if the other has a context
      if (other.contextHolder && other.contextHolder.context) {
        mergedContext = Bindings
          .mergeContext(this.contextHolder.contextMergeHandlers, mergedContext, other.contextHolder.context);
      }
      return new Bindings(
        this.dataFactory,
        shape,
        terms,
        { contextMergeHandlers: this.contextHolder.contextMergeHandlers, context: mergedContext },
      );
    }

    // Otherwise, use optional context from other
    return new Bindings(this.dataFactory, shape, terms, other.contextHolder);
  }

  private static mergeContext(
    contextMergeHandlers: Record<string, IBindingsContextMergeHandler<any>>,
    context: IActionContext,
    otherContext: IActionContext,
  ): IActionContext {
    // All keys can contain duplicates, we prevent this by checking our built datamap for duplicates
    const allKeys = [ ...context.keys(), ...otherContext.keys() ];
    // Map we build up with merged context values
    const newContextData: Record<string, any> = {};
    const handledKeys: Record<string, number> = {};

    // Set of names of keys in other context to allow for constant time lookup
    const keysSetOtherContext = new Set(
      otherContext.keys().map(key => key.name),
    );
    const keysBothContext = context.keys().filter(
      key => keysSetOtherContext.has(key.name),
    );

    for (const key of allKeys) {
      // If duplicate key, we continue iterating
      if (handledKeys[key.name] === 1) {
        continue;
      }

      // We've processed this key and shouldn't repeat it
      handledKeys[key.name] = 1;

      // Determine whether this key occurs in both contexts
      const occursInBoth = keysBothContext.some(x => x.name === key.name);

      // If we execute this function, we already check for existence of context merge handlers
      // This if statement is first as the most likely case for non-empty contexts is that we have mergehandlers
      // and both contexts have an entry
      if (contextMergeHandlers[key.name] && occursInBoth) {
        newContextData[key.name] = contextMergeHandlers[key.name]
          .run(context.get(key), otherContext.get(key));
        continue;
      }
      // If we have no merge handler, but both contexts have entries for key, we don't add it to new context
      if (!contextMergeHandlers[key.name] && occursInBoth) {
        continue;
      }

      // If key doesn't occur in own context, it must be in other context
      // (if we get to this point, the key doesn't occur in both)
      newContextData[key.name] = context.get(key) || otherContext.get(key);
    }
    return new ActionContext(newContextData);
  }

  public setContextEntry<V>(key: IActionContextKey<V>, value: any): Bindings {
    return this.setContextEntryRaw(key, value);
  }

  public setContextEntryRaw<V>(key: IActionContextKey<V>, value: any): Bindings {
    if (this.contextHolder && this.contextHolder.context) {
      return new Bindings(
        this.dataFactory,
        this.shape,
        this.terms,
        {
          contextMergeHandlers: this.contextHolder.contextMergeHandlers,
          context: this.contextHolder.context.set(key, value),
        },
      );
    }
    return new Bindings(
      this.dataFactory,
      this.shape,
      this.terms,
      {
        contextMergeHandlers: this.contextHolder?.contextMergeHandlers ?? {},
        context: new ActionContext().set(key, value),
      },
    );
  }

  public deleteContextEntry<V>(key: IActionContextKey<V>): Bindings {
    return this.deleteContextEntryRaw(key);
  }

  public deleteContextEntryRaw<V>(key: IActionContextKey<V>): Bindings {
    if (this.contextHolder) {
      return new Bindings(
        this.dataFactory,
        this.shape,
        this.terms,
        {
          contextMergeHandlers: this.contextHolder.contextMergeHandlers,
          context: this.contextHolder.context?.delete(key),
        },
      );
    }
    return new Bindings(this.dataFactory, this.shape, this.terms);
  }

  public getContext(): IActionContext | undefined {
    return this.contextHolder?.context;
  }

  public getContextEntry<V>(key: IActionContextKey<V>): V | undefined {
    return this.getContext()?.get(key);
  }

  public toString(): string {
    return bindingsToString(this);
  }
}

export interface IContextHolder {
  contextMergeHandlers: Record<string, IBindingsContextMergeHandler<any>>;
  context?: IActionContext;
}
