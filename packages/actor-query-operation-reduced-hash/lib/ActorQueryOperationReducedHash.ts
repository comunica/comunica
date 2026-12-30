import type { MediatorHashBindings } from '@comunica/bus-hash-bindings';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperationTypedMediated } from '@comunica/bus-query-operation';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type {
  Bindings,
  BindingsStream,
  IActionContext,
  IQueryOperationResult,
  IQueryOperationResultBindings,
} from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { bindingsToCompactString } from '@comunica/utils-bindings-factory';
import { setCardinalityType } from '@comunica/utils-metadata';
import { getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { LRUCache } from 'lru-cache';

/**
 * A comunica Reduced Hash Query Operation Actor.
 */
export class ActorQueryOperationReducedHash extends ActorQueryOperationTypedMediated<Algebra.Reduced> {
  // TODO (next major): remove, as it's unused
  public readonly mediatorHashBindings: MediatorHashBindings;
  public readonly cacheSize: number;

  public constructor(args: IActorQueryOperationReducedHashArgs) {
    super(args, Algebra.Types.REDUCED);
    this.mediatorHashBindings = args.mediatorHashBindings;
    this.cacheSize = args.cacheSize;
  }

  public async testOperation(_operation: Algebra.Reduced, _context: IActionContext): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async runOperation(operation: Algebra.Reduced, context: IActionContext): Promise<IQueryOperationResult> {
    const output: IQueryOperationResultBindings = getSafeBindings(
      await this.mediatorQueryOperation.mediate({ operation: operation.input, context }),
    );
    const variables = (await output.metadata()).variables.map(v => v.variable);
    const bindingsStream: BindingsStream = output.bindingsStream.filter(await this.newHashFilter(context, variables));
    return {
      type: 'bindings',
      bindingsStream,
      metadata: async() => setCardinalityType(await output.metadata(), 'estimate'),
    };
  }

  /**
   * Create a new filter function that only returns false for bindings that equal recently filtered bindings.
   * @param _context The action context, which is unused.
   * @param variables The variables to compare bindings by.
   * @return {(bindings: Bindings) => boolean} A reduced filter for bindings.
   */
  public async newHashFilter(
    // TODO (next major): remove, as it's unused
    _context: IActionContext,
    variables: RDF.Variable[],
  ): Promise<(bindings: Bindings) => boolean> {
    const recentBindings = new LRUCache<string, boolean>({ max: this.cacheSize });
    return (bindings: Bindings) => {
      const bindingsKey = bindingsToCompactString(bindings, variables);
      if (recentBindings.has(bindingsKey)) {
        return false;
      }
      recentBindings.set(bindingsKey, true);
      return true;
    };
  }
}

export interface IActorQueryOperationReducedHashArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * This is unused.
   * TODO (next major): remove.
   */
  mediatorHashBindings: MediatorHashBindings;
  /**
   * @range {integer}
   * @default {100}
   */
  cacheSize: number;
}
