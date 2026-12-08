import type { MediatorAnalyzeQueryOperation } from '@comunica/bus-analyze-query-operation';
import {
  analyzeQueryOperation,
  PROPERTY_VARIABLES,
  tightenVariables,
  withAnalysisCache,
} from '@comunica/bus-analyze-query-operation';
import type {
  IActionQueryOperation,
  IActorQueryOperationArgs,
  MediatorQueryOperation,
} from '@comunica/bus-query-operation';
import { ActorQueryOperation } from '@comunica/bus-query-operation';
import type { IActorTest, TestResult } from '@comunica/core';
import { ActionContextKey, failTest, passTest } from '@comunica/core';
import type { IQueryOperationResult, MetadataBindings } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { cachifyMetadata } from '@comunica/utils-metadata';

/**
 * A comunica Tighten Variables Query Operation Actor.
 * It wraps every query operation, tightening the variables in the metadata of its output
 * with those the analyze query operation bus computes for the operation.
 */
export class ActorQueryOperationTightenVariables extends ActorQueryOperation {
  public readonly mediatorQueryOperation: MediatorQueryOperation;
  public readonly mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorQueryOperationTightenVariablesArgs) {
    super(args);
    this.mediatorQueryOperation = args.mediatorQueryOperation;
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async test(action: IActionQueryOperation): Promise<TestResult<IActorTest>> {
    if (action.context.get(KEY_CONTEXT_TIGHTENED_OPERATION) === action.operation) {
      return failTest(`Actor ${this.name} already tightens this operation`);
    }
    // Always wrap an operation that is not wrapped yet.
    return passTest({ httpRequests: Number.NEGATIVE_INFINITY });
  }

  public async run(action: IActionQueryOperation): Promise<IQueryOperationResult> {
    const { operation } = action;
    const context = withAnalysisCache(action.context).set(KEY_CONTEXT_TIGHTENED_OPERATION, operation);
    const output = await this.mediatorQueryOperation.mediate({ ...action, context });
    if (output.type === 'bindings') {
      const { metadata } = output;
      output.metadata = cachifyMetadata(async(): Promise<MetadataBindings> => {
        const [ outputMetadata, staticVariables ] = await Promise.all([
          metadata(),
          analyzeQueryOperation(this.mediatorAnalyzeQueryOperation, PROPERTY_VARIABLES, operation, context),
        ]);
        return { ...outputMetadata, variables: tightenVariables(outputMetadata.variables, staticVariables) };
      });
    }
    return output;
  }
}

export interface IActorQueryOperationTightenVariablesArgs extends IActorQueryOperationArgs {
  /**
   * The mediator that runs the wrapped query operation.
   */
  mediatorQueryOperation: MediatorQueryOperation;
  /**
   * The mediator computing properties of query operations, such as their variables.
   */
  mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;
}

/**
 * Key that stores the operation being tightened, so the wrapped run of that operation is not wrapped again.
 */
export const KEY_CONTEXT_TIGHTENED_OPERATION = new ActionContextKey<Algebra.Operation>(
  '@comunica/actor-query-operation-tighten-variables:tightened',
);
