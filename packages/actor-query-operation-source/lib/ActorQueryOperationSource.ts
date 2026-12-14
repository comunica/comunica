import type { MediatorAnalyzeQueryOperation } from '@comunica/bus-analyze-query-operation';
import { tightenOutputVariables } from '@comunica/bus-analyze-query-operation';
import type { IActionQueryOperation, IActorQueryOperationArgs } from '@comunica/bus-query-operation';
import { ActorQueryOperation } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { failTest, passTest } from '@comunica/core';
import type {
  ComunicaDataFactory,
  IActionContext,
  IPhysicalQueryPlanLogger,
  IPhysicalQueryPlanNode,
  IQueryOperationResult,
  IQuerySourceWrapper,
} from '@comunica/types';
import { Algebra, algebraUtils } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { getMetadataBindings, getMetadataQuads } from '@comunica/utils-metadata';
import { doesShapeAcceptOperation, getOperationSource, getSourceSelectorShape } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { SilencedBindingsIterator } from './SilencedBindingsIterator';

/**
 * A comunica Source Query Operation Actor.
 */
export class ActorQueryOperationSource extends ActorQueryOperation {
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorQueryOperationSourceArgs) {
    super(args);
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async test(action: IActionQueryOperation): Promise<TestResult<IActorTest>> {
    const source = getOperationSource(action.operation);
    if (!source) {
      return failTest(`Actor ${this.name} requires an operation with source annotation.`);
    }
    if (!doesShapeAcceptOperation(
      await getSourceSelectorShape(source, action.context),
      action.operation,
      { wildcardAcceptAllExtensionFunctions: true },
    )) {
      return failTest(`Actor ${this.name} does not accept the operation ${action.operation.type}.`);
    }
    return passTest({ httpRequests: 1 });
  }

  public async run(action: IActionQueryOperation): Promise<IQueryOperationResult> {
    // Log to physical plan
    const physicalQueryPlanLogger: IPhysicalQueryPlanLogger | undefined = action.context
      .get(KeysInitQuery.physicalQueryPlanLogger);
    let planNode: IPhysicalQueryPlanNode | undefined;
    if (physicalQueryPlanLogger) {
      planNode = physicalQueryPlanLogger.logOperation({
        logicalOperator: action.operation.type,
        parentNode: action.context.get(KeysInitQuery.physicalQueryPlanNode),
        actor: this.name,
        operation: action.operation,
      });
      action.context = action.context.set(KeysInitQuery.physicalQueryPlanNode, planNode);

      // The source handles the whole operation itself, so no actor below reports what it contains.
      // Record the shape that was handed to it, so that the plan does not stop at a single node.
      this.logDelegatedOperations(physicalQueryPlanLogger, planNode, action.operation);
    }

    const output = await this.runDelegated(action);
    tightenOutputVariables(this.mediatorAnalyzeQueryOperation, output, action.operation, action.context);

    // Allow consumers of this output to find the node that produced it
    planNode?.setOutput(output);

    return output;
  }

  /**
   * Log the operations below the given one, which the source handles itself.
   * @param logger The physical query plan logger.
   * @param parentNode The node of the operation that was delegated.
   * @param operation The operation that was delegated.
   */
  protected logDelegatedOperations(
    logger: IPhysicalQueryPlanLogger,
    parentNode: IPhysicalQueryPlanNode,
    operation: Algebra.Operation,
  ): void {
    for (const subOperation of algebraUtils.getSubOperations(operation)) {
      const node = logger.logOperation({
        logicalOperator: subOperation.type,
        parentNode,
        actor: this.name,
        operation: subOperation,
        metadata: { delegated: true },
      });
      this.logDelegatedOperations(logger, node, subOperation);
    }
  }

  /**
   * Delegate the operation of the given action to its source.
   * @param action A query operation action with a source annotation.
   */
  protected async runDelegated(action: IActionQueryOperation): Promise<IQueryOperationResult> {
    const sourceWrapper: IQuerySourceWrapper = getOperationSource(action.operation)!;
    const mergedContext = sourceWrapper.context ? action.context.merge(sourceWrapper.context) : action.context;

    // Check if the operation is a CONSTRUCT query
    // We recurse because it may be wrapped in other operations such as SLICE and FROM
    let construct = false;
    algebraUtils.visitOperation(action.operation, {
      [Algebra.Types.CONSTRUCT]: { preVisitor: () => {
        construct = true;
        return { shortcut: true };
      } },
    });
    // If so, delegate to queryQuads
    if (construct) {
      const quadStream = sourceWrapper.source.queryQuads(action.operation, mergedContext);
      const metadata = getMetadataQuads(quadStream);
      return {
        type: 'quads',
        quadStream,
        metadata,
      };
    }

    switch (action.operation.type) {
      case Algebra.Types.ASK:
        return {
          type: 'boolean',
          execute: () => sourceWrapper.source.queryBoolean(<Algebra.Ask>action.operation, mergedContext),
        };
      case Algebra.Types.COMPOSITE_UPDATE:
      case Algebra.Types.DELETE_INSERT:
      case Algebra.Types.LOAD:
      case Algebra.Types.CLEAR:
      case Algebra.Types.CREATE:
      case Algebra.Types.DROP:
      case Algebra.Types.ADD:
      case Algebra.Types.MOVE:
      case Algebra.Types.COPY:
        return {
          type: 'void',
          execute: () => sourceWrapper.source.queryVoid(action.operation, mergedContext),
        };
    }

    let bindingsStream = sourceWrapper.source.queryBindings(action.operation, mergedContext);
    // Targets of a SERVICE SILENT clause must swallow their errors, and produce a single empty solution instead.
    if (mergedContext.get(KeysQueryOperation.silent)) {
      bindingsStream = new SilencedBindingsIterator(
        bindingsStream,
        this.createEmptyBindings(action.context),
        error => this.logWarn(action.context, `An error occurred in a SERVICE SILENT clause: ${error.message}`),
      );
    }
    const metadata = getMetadataBindings(bindingsStream);
    return {
      type: 'bindings',
      bindingsStream,
      metadata,
    };
  }

  protected createEmptyBindings(context: IActionContext): RDF.Bindings {
    const dataFactory: ComunicaDataFactory = context.getSafe(KeysInitQuery.dataFactory);
    // The empty solution carries no values, so it needs no context merge handlers.
    // TODO: add mediatorMergeBindingsContext in next major
    return new BindingsFactory(dataFactory).bindings();
  }
}

export interface IActorQueryOperationSourceArgs extends IActorQueryOperationArgs {
  /**
   * The mediator over the analyze query operation bus, to tighten the variables of results with.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
