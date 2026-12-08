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
import { failTest, passTest } from '@comunica/core';
import type { IQueryOperationResult, MetadataBindings } from '@comunica/types';
import { cachifyMetadata } from '@comunica/utils-metadata';

/**
 * A comunica Tighten Variables Query Operation Actor.
 * It wraps every query operation, tightening the variables in the metadata of its output
 * with those the analyze query operation bus computes for the operation,
 * where the output leaves a variable possibly undefined.
 */
export class ActorQueryOperationTightenVariables extends ActorQueryOperation {
  public readonly mediatorQueryOperation: MediatorQueryOperation;
  public readonly mediatorAnalyzeQueryOperation: MediatorAnalyzeQueryOperation;
  /**
   * The actions this actor runs the operations it wraps with, so it does not wrap them again.
   * Marking the action instead of its context saves copying the context for every operation.
   */
  private readonly wrappedActions = new WeakSet<IActionQueryOperation>();

  public constructor(args: IActorQueryOperationTightenVariablesArgs) {
    super(args);
    this.mediatorQueryOperation = args.mediatorQueryOperation;
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async test(action: IActionQueryOperation): Promise<TestResult<IActorTest>> {
    if (this.wrappedActions.has(action)) {
      return failTest(`Actor ${this.name} already tightens this operation`);
    }
    // Always wrap an operation that is not wrapped yet.
    return passTest({ httpRequests: Number.NEGATIVE_INFINITY });
  }

  public async run(action: IActionQueryOperation): Promise<IQueryOperationResult> {
    const { operation } = action;
    const wrappedAction = { ...action, context: withAnalysisCache(action.context) };
    this.wrappedActions.add(wrappedAction);
    const output = await this.mediatorQueryOperation.mediate(wrappedAction);
    if (output.type === 'bindings') {
      const { metadata } = output;
      output.metadata = cachifyMetadata(async(): Promise<MetadataBindings> => {
        const outputMetadata = await metadata();
        // Where every variable is certainly bound, the analysis could only add term types,
        // which consumers can compute themselves through analyzeQueryOperation.
        // This spares analyzing the operations created per binding, whose variables are typically all bound.
        if (!outputMetadata.variables.some(variable => variable.canBeUndef)) {
          return outputMetadata;
        }
        const staticVariables = await analyzeQueryOperation(
          this.mediatorAnalyzeQueryOperation,
          PROPERTY_VARIABLES,
          operation,
          wrappedAction.context,
        );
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
