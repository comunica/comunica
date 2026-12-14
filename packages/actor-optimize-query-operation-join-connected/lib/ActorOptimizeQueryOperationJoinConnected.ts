import type {
  MediatorAnalyzeQueryOperation,
  OperationVariableNamesLookup,
} from '@comunica/bus-analyze-query-operation';
import { analyzeVariableNamesOf, createSyntacticVariableNamesLookup } from '@comunica/bus-analyze-query-operation';
import type {
  IActionOptimizeQueryOperation,
  IActorOptimizeQueryOperationOutput,
  IActorOptimizeQueryOperationArgs,
} from '@comunica/bus-optimize-query-operation';
import { ActorOptimizeQueryOperation } from '@comunica/bus-optimize-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { passTestVoid } from '@comunica/core';
import type { ComunicaDataFactory } from '@comunica/types';
import { Algebra, algebraTransformer, algebraUtils, AlgebraFactory } from '@comunica/utils-algebra';

/**
 * A comunica Join Connected Optimize Query Operation Actor.
 */
export class ActorOptimizeQueryOperationJoinConnected extends ActorOptimizeQueryOperation {
  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorOptimizeQueryOperationJoinConnectedArgs) {
    super(args);
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
  }

  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const factory = new AlgebraFactory(dataFactory);

    const operation = await algebraTransformer().transformNodeAsync(action.operation, {
      [Algebra.Types.JOIN]: {
        transform: async(op: Algebra.Join) => {
          const entries = ActorOptimizeQueryOperationJoinConnected.getFlattenedEntries(op);
          return ActorOptimizeQueryOperationJoinConnected
            .cluster(op, factory, await analyzeVariableNamesOf(
              this.mediatorAnalyzeQueryOperation,
              entries,
              action.context,
            ));
        },
      },
    });
    return { operation, context: action.context };
  }

  /**
   * Iteratively cluster join entries based on their overlapping variables.
   * TODO(next major): make `variableNamesOf` mandatory.
   * @param op A join operation.
   * @param factory An algebra factory.
   * @param variableNamesOf Gives the variable names of each flattened entry of the join.
   */
  public static cluster(
    op: Algebra.Join,
    factory: AlgebraFactory,
    variableNamesOf: OperationVariableNamesLookup = createSyntacticVariableNamesLookup(),
  ): Algebra.Operation {
    // Initialize each entry to be in a separate cluster, after flattening nested joins
    const initialClusters: IJoinCluster[] = ActorOptimizeQueryOperationJoinConnected.getFlattenedEntries(op)
      .map(subOp => ({
        inScopeVariables: Object.fromEntries([ ...variableNamesOf(subOp).possible ].map(name => [ name, true ])),
        entries: [ subOp ],
      }));

    // Iteratively merge clusters until they don't change anymore
    let oldClusters: IJoinCluster[];
    let newClusters: IJoinCluster[] = initialClusters;
    do {
      oldClusters = newClusters;
      newClusters = ActorOptimizeQueryOperationJoinConnected.clusterIteration(oldClusters);
    } while (oldClusters.length !== newClusters.length);

    // Create new join operation of latest clusters
    const subJoins = newClusters
      .map(cluster => cluster.entries.length === 1 ? cluster.entries[0] : factory.createJoin(cluster.entries));
    return subJoins.length === 1 ? subJoins[0] : factory.createJoin(subJoins, false);
  }

  /**
   * The entries of a join, with the entries of nested joins in place of those joins.
   * @param op A join operation.
   * @return The flattened entries.
   */
  public static getFlattenedEntries(op: Algebra.Join): Algebra.Operation[] {
    return op.input
      .flatMap(subOp => algebraUtils.isKnownOperation(subOp, Algebra.Types.JOIN) ? subOp.input : [ subOp ]);
  }

  /**
   * Perform a single clustering iteration.
   * Clusters will be joined if they have overlapping variables.
   * @param oldCluster
   */
  public static clusterIteration(oldCluster: IJoinCluster[]): IJoinCluster[] {
    const newClusters: IJoinCluster[] = [];

    for (const entry of oldCluster) {
      // Try to add entry to a join cluster
      let joined = false;
      for (const newEntry of newClusters) {
        if (ActorOptimizeQueryOperationJoinConnected
          .haveOverlappingVariables(entry.inScopeVariables, newEntry.inScopeVariables)) {
          newEntry.entries = [ ...newEntry.entries, ...entry.entries ];
          newEntry.inScopeVariables = { ...newEntry.inScopeVariables, ...entry.inScopeVariables };
          joined = true;
          break;
        }
      }

      // If none was found, create new cluster
      if (!joined) {
        newClusters.push({
          inScopeVariables: entry.inScopeVariables,
          entries: entry.entries,
        });
      }
    }

    return newClusters;
  }

  /**
   * Check if the two given variable objects are overlapping.
   * @param variablesA A variables objects.
   * @param variablesB A variables objects.
   */
  public static haveOverlappingVariables(
    variablesA: Record<string, boolean>,
    variablesB: Record<string, boolean>,
  ): boolean {
    for (const variableA of Object.keys(variablesA)) {
      if (variablesB[variableA]) {
        return true;
      }
    }
    return false;
  }
}

/**
 * A cluster of join entries.
 */
export interface IJoinCluster {
  /**
   * Union of the names of all variables the join entries may bind.
   */
  inScopeVariables: Record<string, boolean>;
  /**
   * Join entries
   */
  entries: Algebra.Operation[];
}

export interface IActorOptimizeQueryOperationJoinConnectedArgs extends IActorOptimizeQueryOperationArgs {
  /**
   * The mediator over the analyze query operation bus, to analyze the variables of operations with.
   * Without it, the variables are taken from the syntax of operations.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
