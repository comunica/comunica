import type {
  IActionQueryOperation,
  IActorQueryOperationArgs,
  MediatorQueryOperation,
} from '@comunica/bus-query-operation';
import { ActorQueryOperation } from '@comunica/bus-query-operation';
import type { MediatorQueryOperationVariables } from '@comunica/bus-query-operation-variables';
import {
  KEY_CONTEXT_OPERATION_VARIABLES_CACHE,
  mediateOperationVariables,
  tightenVariables,
} from '@comunica/bus-query-operation-variables';
import type { IActorTest, TestResult } from '@comunica/core';
import { ActionContextKey, failTest, passTest } from '@comunica/core';
import type { IActionContext, IQueryOperationResult, MetadataBindings } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { cachifyMetadata } from '@comunica/utils-metadata';

/**
 * A comunica Tighten Variables Query Operation Actor.
 * It wraps every query operation, tightening the variables in the metadata of its output
 * with those the query operation variables bus computes for the operation.
 */
export class ActorQueryOperationTightenVariables extends ActorQueryOperation {
  public readonly mediatorQueryOperation: MediatorQueryOperation;
  public readonly mediatorQueryOperationVariables: MediatorQueryOperationVariables;

  public constructor(args: IActorQueryOperationTightenVariablesArgs) {
    super(args);
    this.mediatorQueryOperation = args.mediatorQueryOperation;
    this.mediatorQueryOperationVariables = args.mediatorQueryOperationVariables;
  }

  public async test(action: IActionQueryOperation): Promise<TestResult<IActorTest>> {
    if (action.context.get(KEY_CONTEXT_TIGHTENED_OPERATION) === action.operation) {
      return failTest(`Actor ${this.name} already tightens this operation`);
    }
    // Always wrap an operation that is not wrapped yet.
    return passTest({ httpRequests: Number.NEGATIVE_INFINITY });
  }

  public async run(action: IActionQueryOperation): Promise<IQueryOperationResult> {
    const context = this.withOperationVariablesCache(action.context)
      .set(KEY_CONTEXT_TIGHTENED_OPERATION, action.operation);
    const output = await this.mediatorQueryOperation.mediate({ ...action, context });
    if (output.type === 'bindings') {
      const { metadata } = output;
      output.metadata = cachifyMetadata(async(): Promise<MetadataBindings> => {
        const [ outputMetadata, staticVariables ] = await Promise.all([
          metadata(),
          mediateOperationVariables(this.mediatorQueryOperationVariables, action.operation, context),
        ]);
        return { ...outputMetadata, variables: tightenVariables(outputMetadata.variables, staticVariables) };
      });
    }
    return output;
  }

  /**
   * Gives the context a cache of operation variables, shared by all operations of the query, if it has none yet.
   * @param context The action context.
   * @return The context with a cache.
   */
  protected withOperationVariablesCache(context: IActionContext): IActionContext {
    return context.has(KEY_CONTEXT_OPERATION_VARIABLES_CACHE) ?
      context :
      context.set(KEY_CONTEXT_OPERATION_VARIABLES_CACHE, new WeakMap());
  }
}

export interface IActorQueryOperationTightenVariablesArgs extends IActorQueryOperationArgs {
  /**
   * The mediator that runs the wrapped query operation.
   */
  mediatorQueryOperation: MediatorQueryOperation;
  /**
   * The mediator computing the variables of query operations.
   */
  mediatorQueryOperationVariables: MediatorQueryOperationVariables;
}

/**
 * Key that stores the operation being tightened, so the wrapped run of that operation is not wrapped again.
 */
export const KEY_CONTEXT_TIGHTENED_OPERATION = new ActionContextKey<Algebra.Operation>(
  '@comunica/actor-query-operation-tighten-variables:tightened',
);
