import type { Bindings } from '@comunica/types';
import type { AlgebraFactory } from '@comunica/utils-algebra';
import { Algebra, algebraUtils } from '@comunica/utils-algebra';
import type { BindingsFactory } from '@comunica/utils-bindings-factory';
import type * as RDF from '@rdfjs/types';
import type { Variable } from 'rdf-data-factory';
import { termToString } from 'rdf-string';
import { mapTermsNested, someTermsNested } from 'rdf-terms';
import { getExpressionVariables } from './Expressions';

/**
 * Materialize a term with the given binding.
 *
 * If the given term is a variable,
 * and that variable exist in the given bindings object,
 * the value of that binding is returned.
 * In all other cases, the term itself is returned.
 *
 * @param {RDF.Term} term A term.
 * @param {Bindings} bindings A bindings object.
 * @return {RDF.Term} The materialized term.
 */
export function materializeTerm(term: RDF.Term, bindings: Bindings): RDF.Term {
  if (term.termType === 'Variable') {
    const value = bindings.get(term);
    if (value) {
      return value;
    }
  }
  if (term.termType === 'Quad' && someTermsNested(term, value => value.termType === 'Variable')) {
    return mapTermsNested(term, subTerm => materializeTerm(subTerm, bindings));
  }
  return term;
}

/**
 * The operation and bindings a materialized operation was made from.
 */
export interface IMaterializationOrigin {
  /**
   * The operation the bindings were materialized into.
   */
  operation: Algebra.Operation;
  /**
   * The bindings.
   */
  bindings: Bindings;
}

/**
 * The types of operations into which `materializeOperation` only substitutes the bound terms, keeping their shape.
 */
export const SUBSTITUTED_OPERATION_TYPES: ReadonlySet<string> = new Set<string>([
  Algebra.Types.BGP,
  Algebra.Types.DISTINCT,
  Algebra.Types.JOIN,
  Algebra.Types.LEFT_JOIN,
  Algebra.Types.MINUS,
  Algebra.Types.NOP,
  Algebra.Types.ORDER_BY,
  Algebra.Types.PATH,
  Algebra.Types.PATTERN,
  Algebra.Types.REDUCED,
  Algebra.Types.SLICE,
  Algebra.Types.UNION,
]);

const materializationOrigins = new WeakMap<Algebra.Operation, IMaterializationOrigin>();

/**
 * The operation and bindings `materializeOperation` made the given operation from.
 * @param operation An operation.
 * @return Its origin, or undefined if it is not the result of materializing bindings into another operation.
 */
export function getMaterializationOrigin(operation: Algebra.Operation): IMaterializationOrigin | undefined {
  return materializationOrigins.get(operation);
}

/**
 * Materialize the given operation (recursively) with the given bindings.
 * Essentially, the variables in the given operation
 * which don't appear in the projection operation will be replaced
 * by the terms bound to the variables in the given bindings.
 * @param {Algebra.Operation} operation SPARQL algebra operation.
 * And the variables that appear in the projection operation
 * will be added to a new values operation.
 * @param {Bindings} bindings A bindings object.
 * @param algebraFactory The algebra factory.
 * @param bindingsFactory The bindings factory.
 * @param options Options for materializations.
 * @param options.strictTargetVariables If target variable bindings (such as on SELECT or BIND) should not be allowed.
 * @param options.bindFilter If filter expressions should be materialized.
 * @param options.originalBindings The bindings object as it was at the top level call of materializeOperation.
 * @return Algebra.Operation A new operation materialized with the given bindings.
 */
export function materializeOperation(
  operation: Algebra.Operation,
  bindings: Bindings,
  algebraFactory: AlgebraFactory,
  bindingsFactory: BindingsFactory,
  options: {
    strictTargetVariables?: boolean;
    bindFilter?: boolean;
    originalBindings?: Bindings;
  } = {},
): Algebra.Operation {
  options = {
    strictTargetVariables: options.strictTargetVariables ?? false,
    bindFilter: options.bindFilter ?? true,
    originalBindings: options.originalBindings ?? bindings,
  };

  // A filter is only materialized when there are bindings to re-inject and its expression is one this
  // function knows how to handle. When it is not, its descendants are left untouched as well, so this
  // decides both whether to traverse into a filter and what to do with it afterwards.
  const materializesFilter = (filterOp: Algebra.Filter): boolean =>
    (<Bindings> options.originalBindings).size > 0 &&
    (filterOp.expression.subType === 'existence' || filterOp.expression.subType === 'operator');

  const materialized = algebraUtils.mapOperation(operation, {
    [Algebra.Types.SERVICE]: {
      // Materialize the target of a SERVICE clause, which is not traversed by default.
      transform: serviceOp => algebraUtils.copyMetadata(algebraFactory.createService(
        materializeOperation(serviceOp.input, bindings, algebraFactory, bindingsFactory, options),
        <RDF.Variable | RDF.NamedNode> materializeTerm(serviceOp.name, bindings),
        serviceOp.silent,
      ), serviceOp),
      preVisitor: () => ({ continue: false }),
    },
    [Algebra.Types.PATH]: {
      preVisitor: () => ({ continue: false }),
      transform: pathOp =>
        // Materialize variables in a path expression.
        // The predicate expression will be recursed.
        algebraUtils.copyMetadata(algebraFactory.createPath(
          materializeTerm(pathOp.subject, bindings),
          pathOp.predicate,
          materializeTerm(pathOp.object, bindings),
          materializeTerm(pathOp.graph, bindings),
        ), pathOp),
    },
    [Algebra.Types.PATTERN]: {
      preVisitor: () => ({ continue: false }),
      transform: patternOp =>
        // Materialize variables in the quad pattern.
        algebraUtils.copyMetadata(algebraFactory.createPattern(
          materializeTerm(patternOp.subject, bindings),
          materializeTerm(patternOp.predicate, bindings),
          materializeTerm(patternOp.object, bindings),
          materializeTerm(patternOp.graph, bindings),
        ), patternOp),
    },
    [Algebra.Types.JOIN]: {
      transform: (op, origOp) =>
      // Materialize join operation, and ensure metadata is taken into account.
      // Join entries with metadata should not be flattened, which is decided by the entries as they were
      // before materialization, since materializing an entry may drop its metadata.
        algebraUtils.copyMetadata(
          algebraFactory.createJoin(op.input, origOp.input.every(input => !input.metadata)),
          op,
        ),
    },
    [Algebra.Types.EXTEND]: { transform: (extendOp) => {
      // Materialize an extend operation.
      // If strictTargetVariables is true, we throw if the extension target variable is attempted to be bound.
      // Otherwise, we remove the extend operation.
      if (bindings.has(extendOp.variable)) {
        if (options.strictTargetVariables) {
          throw new Error(`Tried to bind variable ${termToString(extendOp.variable)} in a BIND operator.`);
        } else {
          return extendOp.input;
        }
      }
      return extendOp;
    } },
    [Algebra.Types.GROUP]: { transform: (groupOp) => {
      // Materialize a group operation.
      // If strictTargetVariables is true, we throw if the group target variable is attempted to be bound.
      // Otherwise, we just filter out the bound variables.
      if (options.strictTargetVariables) {
        for (const variable of groupOp.variables) {
          if (bindings.has(variable)) {
            throw new Error(`Tried to bind variable ${termToString(variable)} in a GROUP BY operator.`);
          }
        }
        return groupOp;
      }
      const variables = groupOp.variables.filter(variable => !bindings.has(variable));
      return algebraFactory.createGroup(
        groupOp.input,
        variables,
        groupOp.aggregates,
      );
    } },
    [Algebra.Types.FILTER]: {
      preVisitor: filterOp => ({ continue: materializesFilter(filterOp) }),
      transform: (filterOp, origFilterOp) => {
        if (!materializesFilter(origFilterOp)) {
          return origFilterOp;
        }

        if (origFilterOp.expression.subType === 'existence') {
          // For existence expressions (EXISTS/NOT EXISTS), the filter input and expression are materialized
          // without adding VALUES clauses, since existence evaluation handles bindings directly.
          return algebraUtils.copyMetadata(
            algebraFactory.createFilter(filterOp.input, filterOp.expression),
            filterOp,
          );
        }

        // The expression is an operator one, the only other kind materializesFilter accepts.
        // Make a values clause for the variables from originalBindings that are used by this filter operation:
        // the variables in scope of its input, and the variables its expression refers to.
        // Both are read from the operation as it was before materialization, since materializing replaces the
        // bound variables with their terms, which would leave nothing to re-inject.
        const values: Algebra.Operation[] = createValuesFromBindings(
          algebraFactory,
          <Bindings> options.originalBindings,
          [
            ...algebraUtils.inScopeVariables(origFilterOp.input),
            ...getExpressionVariables(origFilterOp.expression),
          ],
        );

        const subOperation = values.length > 0 ?
          algebraFactory.createJoin([ ...values, filterOp.input ]) :
          filterOp.input;

        // Keep metadata such as source annotations, as these would otherwise be lost for the input.
        return algebraUtils.copyMetadata(
          algebraFactory.createFilter(subOperation, filterOp.expression),
          filterOp,
        );
      },
    },
    [Algebra.Types.PROJECT]: {
      transform: (projectOp) => {
      // Materialize a project operation.

        // Find projected variables which are present in the originalBindings.
        // This will result in projected variables being handled via a values clause.
        const values: Algebra.Operation[] =
          createValuesFromBindings(algebraFactory, <Bindings> options.originalBindings, projectOp.variables);

        const subOperation = values.length > 0 ?
          algebraFactory.createJoin([ ...values, projectOp.input ]) :
          projectOp.input;

        return algebraFactory.createProject(subOperation, projectOp.variables);
      },
    },
    [Algebra.Types.VALUES]: {
      preVisitor: () => ({ continue: !options.strictTargetVariables }),
      transform: (valuesOp) => {
        // Materialize a values operation.
        // If strictTargetVariables is true, we throw if the values target variable is attempted to be bound.
        // Otherwise, we just filter out the bound variables and their bindings.
        if (options.strictTargetVariables) {
          for (const variable of valuesOp.variables) {
            if (bindings.has(variable)) {
              throw new Error(`Tried to bind variable ${termToString(variable)} in a VALUES operator.`);
            }
          }
          return valuesOp;
        }
        const variables = valuesOp.variables.filter(variable => !bindings.has(variable));
        const valueBindings: Algebra.Values['bindings'] = <any> valuesOp.bindings.map((binding) => {
          const newBinding = { ...binding };
          let valid = true;
          // eslint-disable-next-line unicorn/no-array-for-each
          bindings.forEach((value: RDF.Term, key: RDF.Variable) => {
            if (key.value in newBinding) {
              if (!value.equals(newBinding[key.value])) {
                // If the value of the binding is not equal, remove this binding completely from the VALUES clause
                valid = false;
              }
              delete newBinding[key.value];
            }
          });
          return valid ? newBinding : undefined;
        }).filter(Boolean);
        return algebraFactory.createValues(variables, valueBindings);
      },
    },
    [Algebra.Types.EXPRESSION]: {
      preVisitor: (expressionOp) => {
        if (!options.bindFilter) {
          return { continue: false };
        }
        if (expressionOp.subType === 'term') {
          return { continue: false };
        }
        if (expressionOp.subType === 'operator' &&
          (expressionOp.operator === 'bound' && expressionOp.args.length === 1 &&
            expressionOp.args[0].subType === 'term' && [ ...bindings.keys() ]
            .some(variable => (<Algebra.TermExpression>expressionOp.args[0]).term.equals(variable)))) {
          return { continue: false };
        }
        return { continue: true };
      },
      transform: (expressionOp) => {
        if (!options.bindFilter) {
          return expressionOp;
        }

        if (expressionOp.subType === 'term') {
          // Materialize a term expression
          return algebraFactory.createTermExpression(materializeTerm(expressionOp.term, bindings));
        }
        if (expressionOp.subType === 'operator') {
          if (expressionOp.operator === 'bound' && expressionOp.args.length === 1 &&
        expressionOp.args[0].subType === 'term' && [ ...bindings.keys() ]
            .some(variable => (<Algebra.TermExpression>expressionOp.args[0]).term.equals(variable))) {
            return algebraFactory.createTermExpression(algebraFactory.dataFactory.literal(
              'true',
              algebraFactory.dataFactory.namedNode('http://www.w3.org/2001/XMLSchema#boolean'),
            ));
          }
          return expressionOp;
        }
        if (((expressionOp.subType === 'aggregate' && 'variable' in expressionOp) ||
          algebraFactory.isBoundNamedAggregate(expressionOp)) &&
          bindings.has(expressionOp.variable)) {
          // Materialize a bound aggregate operation, which can also be an extension aggregate.
          // If strictTargetVariables is true, we throw if the expression target variable is attempted to be bound.
          // Otherwise, we ignore this operation.
          if (options.strictTargetVariables) {
            const aggregator = expressionOp.subType === 'aggregate' ?
              expressionOp.aggregator :
              termToString(expressionOp.name);
            throw new Error(`Tried to bind ${termToString(expressionOp.variable)} in a ${aggregator} aggregate.`);
          } else {
            return expressionOp;
          }
        }
        return expressionOp;
      },
    },
  });
  if (materialized !== operation) {
    materializationOrigins.set(materialized, { operation, bindings });
  }
  return materialized;
}

/**
 * Make a values operation containing the values that are present in `bindings` for variables present in `variables`.
 * If no `variables` argument is given, this method returns a values operation
 * containing every binding from `bindings`.
 * @param {AlgebraFactory} factory The Factory used to create the values operation.
 * @param {Bindings} bindings A bindings object.
 * @param {Variable[]} variables A list of variables.
 * @returns Algebra.Values A new values operation the given bindings.
 */
function createValuesFromBindings(
  factory: AlgebraFactory,
  bindings: Bindings,
  variables?: Variable[],
): Algebra.Values[] {
  const values: Algebra.Values[] = [];

  for (const [ variable, binding ] of bindings) {
    if (!variables || variables.some(v => v.equals(variable))) {
      const newBinding = { [variable.value]: <RDF.NamedNode | RDF.Literal> binding };

      values.push(factory.createValues([ variable ], [ newBinding ]));
    }
  }

  return values;
}
