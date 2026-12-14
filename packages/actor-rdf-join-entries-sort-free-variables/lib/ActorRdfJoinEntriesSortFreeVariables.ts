import { ActorRdfJoinSelectivityVariableCounting } from '@comunica/actor-rdf-join-selectivity-variable-counting';
import { operationVariableNames } from '@comunica/bus-analyze-query-operation';
import type {
  IActionRdfJoinEntriesSort,
  IActorRdfJoinEntriesSortArgs,
  IActorRdfJoinEntriesSortOutput,
  IActorRdfJoinEntriesSortTest,
} from '@comunica/bus-rdf-join-entries-sort';
import { ActorRdfJoinEntriesSort } from '@comunica/bus-rdf-join-entries-sort';
import type { TestResult } from '@comunica/core';
import { failTest, passTest } from '@comunica/core';
import type { IJoinEntryWithMetadata } from '@comunica/types';
import { Algebra, algebraUtils, areOperationsEqual, isKnownOperation } from '@comunica/utils-algebra';
import { getOperationSource } from '@comunica/utils-query-operation';

/**
 * An RDF Join Entries Sort actor for entries over sources of which the cardinalities are unknown.
 *
 * This actor implements the join ordering of FedX (Schwarte et al., ISWC 2011).
 * We order join entries greedily, each time picking the entry that is cheapest
 * given the variables that the earlier entries bind.
 *
 * Entries are compared by the following:
 * 1. Whether they have variables in common with the earlier entries, to avoid cross products.
 * 2. The lowest cost among their patterns with the variable counting heuristic (Stocker et al., WWW 2008)
 *    of {@link ActorRdfJoinSelectivityVariableCounting}.
 * 3. Whether all their patterns have the same subject.
 * 4. The number of sources that evaluate them.
 * 5. The number of their patterns.
 * 6. Their cardinality, if it is known.
 *
 * It applies if a cardinality is unknown.
 */
export class ActorRdfJoinEntriesSortFreeVariables extends ActorRdfJoinEntriesSort {
  public constructor(args: IActorRdfJoinEntriesSortArgs) {
    super(args);
  }

  public async test(action: IActionRdfJoinEntriesSort): Promise<TestResult<IActorRdfJoinEntriesSortTest>> {
    if (action.entries.every(entry => Number.isFinite(entry.metadata.cardinality.value))) {
      return failTest(`Actor ${this.name} can only sort entries of which a cardinality is unknown`);
    }
    return passTest({ accuracy: 1 });
  }

  public async run(action: IActionRdfJoinEntriesSort): Promise<IActorRdfJoinEntriesSortOutput> {
    // We handle entries of which the operation was already evaluated first,
    // for which we bind their variables.
    const sortedEntries: IJoinEntryWithMetadata[] = action.entries.filter(entry => entry.operationModified);
    const remainingEntries = action.entries.filter(entry => !entry.operationModified);
    const namesPerEntry = new Map(action.entries
      .map(entry => [ entry, operationVariableNames(entry.metadata.variables) ]));
    const possibleNamesPerEntry = new Map(action.entries
      .map(entry => [ entry, [ ...namesPerEntry.get(entry)!.possible ]]));
    // Variables that are only possibly bound still connect entries, but only certainly bound ones act as constants
    const possiblyBoundVariables = new Set<string>();
    const certainlyBoundVariables = new Set<string>();
    const addVariablesOf = (entry: IJoinEntryWithMetadata): void => {
      const { possible, certain } = namesPerEntry.get(entry)!;
      for (const name of possible) {
        possiblyBoundVariables.add(name);
      }
      for (const name of certain) {
        certainlyBoundVariables.add(name);
      }
    };
    for (const entry of sortedEntries) {
      addVariablesOf(entry);
    }

    // Repeatedly add the remaining entry with the lowest cost, given the variables bound by the entries before it.
    while (remainingEntries.length > 0) {
      let minIndex = 0;
      let minCost: number[] | undefined;
      for (const [ index, entry ] of remainingEntries.entries()) {
        const cost = [
          ...ActorRdfJoinEntriesSortFreeVariables.estimateCost(
            entry.operation,
            possiblyBoundVariables,
            possibleNamesPerEntry.get(entry),
            certainlyBoundVariables,
          ),
          entry.metadata.cardinality.value,
        ];
        if (!minCost || ActorRdfJoinEntriesSortFreeVariables.compareCosts(cost, minCost) < 0) {
          minIndex = index;
          minCost = cost;
        }
      }
      const entry = remainingEntries.splice(minIndex, 1)[0];
      sortedEntries.push(entry);
      addVariablesOf(entry);
    }

    return { entries: sortedEntries };
  }

  /**
   * Compare two costs lexicographically.
   * @param costA A cost.
   * @param costB A cost.
   * @return A negative number if costA is lower, a positive number if it is higher, or 0 if they are equal.
   */
  public static compareCosts(costA: number[], costB: number[]): number {
    for (const [ index, value ] of costA.entries()) {
      if (value !== costB[index]) {
        return value - costB[index];
      }
    }
    return 0;
  }

  /**
   * Estimate the cost of evaluating the given operation after operations that bound the given variables,
   * as a tuple that must be compared lexicographically.
   * TODO(next major): make `certainlyBoundVariables` mandatory.
   * @param operation An operation.
   * @param boundVariables The variables bound by earlier operations.
   * @param variables The names of the variables of the operation.
   * @param certainlyBoundVariables The variables bound by earlier operations in every solution.
   */
  public static estimateCost(
    operation: Algebra.Operation,
    boundVariables: Set<string>,
    variables = ActorRdfJoinEntriesSortFreeVariables.getVariables(operation),
    certainlyBoundVariables = boundVariables,
  ): number[] {
    const disconnected = boundVariables.size > 0 && !variables.some(variable => boundVariables.has(variable));
    let patternsOperation = operation;
    let sources = 1;
    if (!getOperationSource(operation) && isKnownOperation(operation, Algebra.Types.UNION) &&
      ActorRdfJoinEntriesSortFreeVariables.isSameOperationOverSources(operation)) {
      patternsOperation = operation.input[0];
      sources = operation.input.length;
    }
    const patterns = ActorRdfJoinEntriesSortFreeVariables.getPatterns(patternsOperation);
    const patternCost = Math.min(...patterns
      .map(pattern => ActorRdfJoinSelectivityVariableCounting.getPatternCost(pattern, certainlyBoundVariables)));
    const star = patterns.every(pattern => pattern.subject.equals(patterns[0].subject));
    return [
      disconnected ? 1 : 0,
      isKnownOperation(operation, Algebra.Types.VALUES) ? 0 : Math.min(patternCost, 1),
      star ? 0 : 1,
      sources,
      0 - patterns.length,
    ];
  }

  /**
   * Check if all inputs of the given union are the same operation, each assigned to a source.
   * @param union A union operation.
   */
  public static isSameOperationOverSources(union: Algebra.Union): boolean {
    if (union.input.length === 0 || !union.input.every(input => getOperationSource(input))) {
      return false;
    }
    return union.input.every(input => areOperationsEqual(input, union.input[0]));
  }

  /**
   * Get all patterns and paths in the given operation.
   * @param operation An operation.
   */
  public static getPatterns(operation: Algebra.Operation): (Algebra.Pattern | Algebra.Path)[] {
    const patterns: (Algebra.Pattern | Algebra.Path)[] = [];
    algebraUtils.visitOperation(operation, {
      [Algebra.Types.PATTERN]: { preVisitor: (pattern) => {
        patterns.push(pattern);
        return { continue: false };
      } },
      [Algebra.Types.PATH]: { preVisitor: (path) => {
        patterns.push(path);
        return { continue: false };
      } },
    });
    return patterns;
  }

  public static getVariables(operation: Algebra.Operation): string[] {
    return algebraUtils.inScopeVariables(operation).map(variable => variable.value);
  }

  /**
   * @deprecated Entries are sorted by the variables in their metadata.
   * TODO(next major): remove.
   */
  public static addVariables(operation: Algebra.Operation, variables: Set<string>): void {
    for (const variable of ActorRdfJoinEntriesSortFreeVariables.getVariables(operation)) {
      variables.add(variable);
    }
  }
}
