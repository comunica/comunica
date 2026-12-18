import type { MediatorAnalyzeQueryOperation } from '@comunica/bus-analyze-query-operation';
import { tightenOutputVariables } from '@comunica/bus-analyze-query-operation';
import type { IActorQueryOperationTypedMediatedArgs } from '@comunica/bus-query-operation';
import {
  ActorQueryOperationTypedMediated,
} from '@comunica/bus-query-operation';
import type { MediatorRdfJoin } from '@comunica/bus-rdf-join';
import { ActorRdfJoin } from '@comunica/bus-rdf-join';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type {
  IQueryOperationResult,
  IActionContext,
  IJoinEntry,
  IPhysicalQueryPlanLogger,
} from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';

/**
 * A comunica Join Query Operation Actor.
 */
export class ActorQueryOperationJoin extends ActorQueryOperationTypedMediated<Algebra.Join> {
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
  public readonly mediatorJoin: MediatorRdfJoin;

  public constructor(args: IActorQueryOperationJoinArgs) {
    super(args, Algebra.Types.JOIN);
    this.mediatorJoin = args.mediatorJoin;
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async testOperation(_operation: Algebra.Join, _context: IActionContext): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async runOperation(
    operationOriginal: Algebra.Join,
    context: IActionContext,
  ): Promise<IQueryOperationResult> {
    const entries: IJoinEntry[] = (await Promise.all(operationOriginal.input
      .map(async subOperation => ({
        output: await this.mediatorQueryOperation.mediate({ operation: subOperation, context }),
        operation: subOperation,
      }))))
      .map(({ output, operation }) => ({
        output: getSafeBindings(output),
        operation,
      }));

    // Return immediately if one of the join entries has cardinality zero, to avoid actor testing overhead.
    if ((await Promise.all(entries.map(entry => entry.output.metadata())))
      .some(entry => (entry.cardinality.value === 0 && entry.cardinality.type === 'exact'))) {
      for (const entry of entries) {
        entry.output.bindingsStream.close();
      }

      // No physical join actor runs in this case, so record why the plan stops here.
      const physicalQueryPlanLogger: IPhysicalQueryPlanLogger | undefined = context
        .get(KeysInitQuery.physicalQueryPlanLogger);
      if (physicalQueryPlanLogger) {
        const planNode = physicalQueryPlanLogger.logOperation({
          logicalOperator: 'join-inner',
          physicalOperator: 'empty',
          parentNode: context.get(KeysInitQuery.physicalQueryPlanNode),
          actor: this.name,
        });
        for (const entry of entries) {
          const entryNode = physicalQueryPlanLogger.getNodeForOutput(entry.output);
          if (entryNode) {
            planNode.adoptInput(entryNode);
          }
        }
      }

      return {
        bindingsStream: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
        metadata: async() => ({
          state: new MetadataValidationState(),
          cardinality: { type: 'exact', value: 0 },
          variables: ActorRdfJoin.joinVariables(new DataFactory(), await ActorRdfJoin.getMetadatas(entries)),
        }),
        type: 'bindings',
      };
    }

    const output = await this.mediatorJoin.mediate({ type: 'inner', entries, context });
    tightenOutputVariables(this.mediatorAnalyzeQueryOperation, output, operationOriginal, context, entries);
    return output;
  }
}

export interface IActorQueryOperationJoinArgs extends IActorQueryOperationTypedMediatedArgs {
  /**
   * A mediator for joining Bindings streams
   */
  mediatorJoin: MediatorRdfJoin;
  /**
   * The mediator over the analyze query operation bus, to tighten the variables of the output with,
   * analyzing the operation from the variables of its inputs. Without it, the output keeps its runtime variables.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
