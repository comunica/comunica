import type {
  IOperationVariableNames,
  MediatorAnalyzeQueryOperation,
  OperationVariableNamesLookup,
} from '@comunica/bus-analyze-query-operation';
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

  public readonly mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;

  public constructor(args: IActorOptimizeQueryOperationFilterEqualityJoinArgs) {
    super(args);
    this.mediatorAnalyzeQueryOperation = args.mediatorAnalyzeQueryOperation;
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
        transform: async(filter: Algebra.Filter) => ActorOptimizeQueryOperationFilterEqualityJoin
          .isRewritable(filter) ?
          ActorOptimizeQueryOperationFilterEqualityJoin.joinOnEqualities(
            filter,
            algebraFactory,
            createKeyVariable,
            await analyzeVariableNamesOf(this.mediatorAnalyzeQueryOperation, filter.input.input, action.context),
          ) :
          filter,
      },
    });
    return { operation, context: action.context };
  }

  /**
   * Rewrite a filter over a join, so that the join entries that are only related via equalities in the filter
   * are joined on these equalities.
   * TODO(next major): make `variableNamesOf` mandatory.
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
    if (!ActorOptimizeQueryOperationFilterEqualityJoin.isRewritable(filter)) {
      return filter;
    }

    const entries = [ ...filter.input.input ];
    // Copied, as bound keys are added
    const entryNames = entries.map((entry) => {
      const { possible, certain } = variableNamesOf(entry);
      return { possible: new Set(possible), certain: new Set(certain) };
    });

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
        if ([ ...entryNames[i].possible ].some(variable => entryNames[j].possible.has(variable))) {
          mergeGroups(groups[i], groups[j]);
        }
      }
    }

    // Join the groups that are only related via an equality on a key
    let modified = false;
    for (const [ left, right ] of ActorOptimizeQueryOperationFilterEqualityJoin.getKeyEqualities(filter.expression)) {
      const leftIndex = ActorOptimizeQueryOperationFilterEqualityJoin.getSeeingEntryIndex(entryNames, left);
      const rightIndex = ActorOptimizeQueryOperationFilterEqualityJoin.getSeeingEntryIndex(entryNames, right);
      if (leftIndex >= 0 && rightIndex >= 0 && groups[leftIndex] !== groups[rightIndex]) {
        const key = createKeyVariable();
        entries[leftIndex] = ActorOptimizeQueryOperationFilterEqualityJoin
          .bindKey(entries[leftIndex], key, left, algebraFactory);
        entries[rightIndex] = ActorOptimizeQueryOperationFilterEqualityJoin
          .bindKey(entries[rightIndex], key, right, algebraFactory);
        for (const index of [ leftIndex, rightIndex ]) {
          entryNames[index].possible.add(key.value);
          entryNames[index].certain.add(key.value);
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
   * @return The index of the entry, or -1 if no single entry binds all variables, or the expression has none.
   * @deprecated Use `getSeeingEntryIndex`, which also checks that other entries can not change the values.
   * TODO(next major): remove.
   */
  public static getEntryIndex(entryVariables: Set<string>[], expression: Algebra.Expression): number {
    const variables = getExpressionVariables(expression);
    if (variables.length === 0) {
      return -1;
    }
    return entryVariables.findIndex(names => variables.every(variable => names.has(variable.value)));
  }

  /**
   * Find the join entry that binds all variables of an expression to the same values as the join,
   * so the expression can be bound within that entry.
   * @param entryNames The variable names of each join entry.
   * @param expression An expression.
   * @return The index of the entry, or -1 if no single entry binds all variables, or the expression has none.
   */
  public static getSeeingEntryIndex(entryNames: IOperationVariableNames[], expression: Algebra.Expression): number {
    const names = getExpressionVariables(expression).map(variable => variable.value);
    if (names.length === 0) {
      return -1;
    }
    const seesJoinValues = seeJoinValues(entryNames, names);
    return entryNames
      .findIndex(({ possible }, index) => seesJoinValues[index] && names.every(name => possible.has(name)));
  }

  /**
   * Check if a filter is over a join it can bind keys in, with equalities to bind.
   * Bind joins can be applied on filters of a left join or of a source, but not on extends, so these are kept.
   * @param filter A filter operation.
   * @return If the filter can be rewritten.
   */
  private static isRewritable(filter: Algebra.Filter): filter is Algebra.Filter & { input: Algebra.Join } {
    return isKnownOperation(filter.input, Algebra.Types.JOIN) && !filter.metadata?.isHoistedLeftJoinFilter &&
      !getOperationSource(filter) &&
      ActorOptimizeQueryOperationFilterEqualityJoin.getKeyEqualities(filter.expression).length > 0;
  }
}

export interface IActorOptimizeQueryOperationFilterEqualityJoinArgs extends IActorOptimizeQueryOperationArgs {
  /**
   * The mediator over the analyze query operation bus, to analyze the variables of operations with.
   * Without it, the variables are taken from the syntax of operations.
   * TODO(next major): make required.
   */
  mediatorAnalyzeQueryOperation?: MediatorAnalyzeQueryOperation;
}
