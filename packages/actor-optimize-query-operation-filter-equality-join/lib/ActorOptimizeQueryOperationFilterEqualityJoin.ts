import type { OperationVariableNamesLookup } from '@comunica/bus-analyze-query-operation';
import {
  analyzeVariableNamesOf,
  createSyntacticVariableNamesLookup,
  seeJoinValues,
} from '@comunica/bus-analyze-query-operation';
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
import {
  Algebra,
  AlgebraFactory,
  algebraTransformer,
  algebraUtils,
  isKnownOperation,
  isKnownSubType,
} from '@comunica/utils-algebra';
import { getExpressionVariables, getOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';

/**
 * A comunica Filter Equality Join Optimize Query Operation Actor.
 *
 * It rewrites a filter over a join, with an equality such as FILTER(STR(?a) = STR(?b)) between join entries that
 * are not joined otherwise, so both entries bind their side of the equality to a new variable.
 * The entries are then joined on that variable, instead of filtering their cross product.
 */
export class ActorOptimizeQueryOperationFilterEqualityJoin extends ActorOptimizeQueryOperation {
  public static readonly KEY_VARIABLE_PREFIX = '__comunica_join_key_';

  public constructor(args: IActorOptimizeQueryOperationArgs) {
    super(args);
  }

  public async test(_action: IActionOptimizeQueryOperation): Promise<TestResult<IActorTest>> {
    return passTestVoid();
  }

  public async run(action: IActionOptimizeQueryOperation): Promise<IActorOptimizeQueryOperationOutput> {
    if (!algebraUtils.hasOperationType(action.operation, [ Algebra.Types.FILTER ])) {
      return { operation: action.operation, context: action.context };
    }
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const algebraFactory = new AlgebraFactory(dataFactory);

    // A helper to ensure newly minted variables don't clash with existing ones.
    const variableNames = algebraUtils.getVariableNames(action.operation);
    let counter = 0;
    const createKeyVariable = (): RDF.Variable => {
      let name: string;
      do {
        name = `${ActorOptimizeQueryOperationFilterEqualityJoin.KEY_VARIABLE_PREFIX}${counter++}`;
      } while (variableNames.has(name));
      return dataFactory.variable(name);
    };

    const operation = await algebraTransformer().transformNodeAsync(action.operation, {
      [Algebra.Types.FILTER]: {
        transform: async(filter: Algebra.Filter) => ActorOptimizeQueryOperationFilterEqualityJoin.joinOnEqualities(
          filter,
          algebraFactory,
          createKeyVariable,
          isKnownOperation(filter.input, Algebra.Types.JOIN) ?
            await analyzeVariableNamesOf(filter.input.input, action.context) :
            undefined,
        ),
      },
    });
    return { operation, context: action.context };
  }

  /**
   * Rewrite a filter over a join, so that the join entries that are only related via equalities in the filter
   * are joined on these equalities.
   * @param filter A filter operation.
   * @param algebraFactory An algebra factory.
   * @param createKeyVariable A function that returns a new variable.
   * @param variableNamesOf Gives the variable names of each entry of the join below the filter.
   * @return The rewritten operation, or the given filter if it can not be rewritten.
   */
  public static joinOnEqualities(
    filter: Algebra.Filter,
    algebraFactory: AlgebraFactory,
    createKeyVariable: () => RDF.Variable,
    variableNamesOf: OperationVariableNamesLookup = createSyntacticVariableNamesLookup(),
  ): Algebra.Operation {
    // Bind joins can be applied on filters of a left join or of a source, but not on extends, so these are kept
    if (!isKnownOperation(filter.input, Algebra.Types.JOIN) || filter.metadata?.isHoistedLeftJoinFilter ||
      getOperationSource(filter)) {
      return filter;
    }

    const entries = [ ...filter.input.input ];
    const entryNames = entries.map((entry) => {
      const { possible, certain } = variableNamesOf(entry);
      return { possible: new Set(possible), certain: new Set(certain) };
    });
    const entryVariables = entryNames.map(({ possible }) => possible);
    const entryCertainVariables = entryNames.map(({ certain }) => certain);

    // Group the entries that are joined with each other via shared variables
    const groups = entries.map((_, i) => i);
    const mergeGroups = (groupA: number, groupB: number): void => {
      for (const [ i, group ] of groups.entries()) {
        if (group === groupB) {
          groups[i] = groupA;
        }
      }
    };
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        if ([ ...entryVariables[i] ].some(variable => entryVariables[j].has(variable))) {
          mergeGroups(groups[i], groups[j]);
        }
      }
    }

    // Join the groups that are only related via an equality on a key
    let modified = false;
    for (const [ left, right ] of ActorOptimizeQueryOperationFilterEqualityJoin.getKeyEqualities(filter.expression)) {
      const leftIndex = ActorOptimizeQueryOperationFilterEqualityJoin
        .getEntryIndex(entryVariables, left, entryCertainVariables);
      const rightIndex = ActorOptimizeQueryOperationFilterEqualityJoin
        .getEntryIndex(entryVariables, right, entryCertainVariables);
      if (leftIndex >= 0 && rightIndex >= 0 && groups[leftIndex] !== groups[rightIndex]) {
        const key = createKeyVariable();
        entries[leftIndex] = ActorOptimizeQueryOperationFilterEqualityJoin
          .bindKey(entries[leftIndex], key, left, algebraFactory);
        entries[rightIndex] = ActorOptimizeQueryOperationFilterEqualityJoin
          .bindKey(entries[rightIndex], key, right, algebraFactory);
        for (const index of [ leftIndex, rightIndex ]) {
          entryVariables[index].add(key.value);
          entryCertainVariables[index].add(key.value);
        }
        mergeGroups(groups[leftIndex], groups[rightIndex]);
        modified = true;
      }
    }
    if (!modified) {
      return filter;
    }

    const filterJoined = algebraUtils
      .copyMetadata(algebraFactory.createFilter(algebraFactory.createJoin(entries, false), filter.expression), filter);
    return algebraFactory.createProject(filterJoined, algebraUtils.inScopeVariables(filter));
  }

  /**
   * Bind an expression to a key variable over an operation, keeping only the results where the key is bound.
   * This lets joins on the key assume that it is never undefined.
   * @param operation An operation.
   * @param key The key variable.
   * @param expression The expression to bind.
   * @param algebraFactory An algebra factory.
   * @return The operation with the bound key.
   */
  public static bindKey(
    operation: Algebra.Operation,
    key: RDF.Variable,
    expression: Algebra.Expression,
    algebraFactory: AlgebraFactory,
  ): Algebra.Operation {
    return algebraFactory.createFilter(
      algebraFactory.createExtend(operation, key, expression),
      algebraFactory.createOperatorExpression('bound', [ algebraFactory.createTermExpression(key) ]),
    );
  }

  /**
   * Get the equalities in an expression that are true only if both sides are the same term.
   * These are sameTerm calls, and equalities of STR calls.
   * @param expression An expression.
   * @return Pairs of the expressions on both sides of the equalities.
   */
  public static getKeyEqualities(expression: Algebra.Expression): [ Algebra.Expression, Algebra.Expression ][] {
    if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
      if (expression.operator === '&&') {
        return expression.args
          .flatMap(arg => ActorOptimizeQueryOperationFilterEqualityJoin.getKeyEqualities(arg));
      }
      if (expression.operator === 'sameterm' || (expression.operator === '=' && expression.args
        .every(arg => isKnownSubType(arg, Algebra.ExpressionTypes.OPERATOR) && arg.operator === 'str'))) {
        return [[ expression.args[0], expression.args[1] ]];
      }
    }
    return [];
  }

  /**
   * Find the join entry that binds all variables of an expression to the same values as the join,
   * so the expression can be bound within that entry.
   * @param entryVariables The names of the variables each join entry may bind.
   * @param expression An expression.
   * @param entryCertainVariables The names of the variables each join entry binds in every solution.
   * @return The index of the entry, or -1 if no single entry binds all variables, or the expression has none.
   */
  public static getEntryIndex(
    entryVariables: Set<string>[],
    expression: Algebra.Expression,
    entryCertainVariables: Set<string>[] = [],
  ): number {
    const names = getExpressionVariables(expression).map(variable => variable.value);
    if (names.length === 0) {
      return -1;
    }
    const seesJoinValues = seeJoinValues(
      entryVariables.map((possible, index) => ({ possible, certain: entryCertainVariables[index] ?? new Set() })),
      names,
    );
    return entryVariables
      .findIndex((possible, index) => seesJoinValues[index] && names.every(name => possible.has(name)));
  }
}
