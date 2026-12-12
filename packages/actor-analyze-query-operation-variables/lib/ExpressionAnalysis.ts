import {
  ANY_TERM_TYPES,
  indexVariables,
  termTypesOfVariable,
  uniteTermTypes,
} from '@comunica/bus-analyze-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { BoundTermType, IActionContext, MetadataVariable, RdfVariant } from '@comunica/types';
import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { termTypesOfPosition, TRIPLE_POSITIONS } from './PositionTermTypes';

const XSD = 'http://www.w3.org/2001/XMLSchema#';

/**
 * The functions of the XSD namespace that Comunica implements as casts to a literal of their datatype.
 * Any other function, even of that namespace, can be an extension function evaluating to any term.
 */
const XSD_CASTS = new Set([
  'boolean',
  'date',
  'dateTime',
  'dayTimeDuration',
  'decimal',
  'double',
  'duration',
  'float',
  'integer',
  'string',
  'time',
  'yearMonthDuration',
].map(name => `${XSD}${name}`));

/**
 * The aggregators that give one of the values they aggregate, rather than compute a literal.
 */
const SELECTING_AGGREGATORS = new Set([ 'max', 'min', 'sample' ]);

/**
 * The operators that evaluate to a literal, whatever their arguments.
 */
const LITERAL_OPERATORS = [
  // Logic, comparisons and tests
  '!',
  '!=',
  '&&',
  '<',
  '<=',
  '=',
  '>',
  '>=',
  '||',
  'bound',
  'contains',
  'haslang',
  'haslangdir',
  'in',
  'isblank',
  'isiri',
  'isliteral',
  'isnumeric',
  'istriple',
  'isuri',
  'langmatches',
  'notin',
  'regex',
  'sameterm',
  'strends',
  'strstarts',
  // Numerics
  '*',
  '+',
  '-',
  '/',
  'abs',
  'ceil',
  'day',
  'floor',
  'hours',
  'minutes',
  'month',
  'rand',
  'round',
  'seconds',
  'strlen',
  'uminus',
  'uplus',
  'year',
  // Strings
  'concat',
  'encode_for_uri',
  'lang',
  'langdir',
  'lcase',
  'md5',
  'replace',
  'sha1',
  'sha256',
  'sha384',
  'sha512',
  'str',
  'strafter',
  'strbefore',
  'struuid',
  'substr',
  'tz',
  'ucase',
  // Literal constructors and dates
  'now',
  'strdt',
  'strlang',
  'strlangdir',
  'timezone',
];

/**
 * The term types of the value of each operator whose arguments do not decide it.
 * An operator missing here can evaluate to any term.
 */
const OPERATOR_TERM_TYPES = new Map<string, readonly BoundTermType[]>([
  ...LITERAL_OPERATORS.map(operator => <const> [ operator, [ 'Literal' ]]),
  [ 'datatype', [ 'NamedNode' ]],
  [ 'iri', [ 'NamedNode' ]],
  [ 'uri', [ 'NamedNode' ]],
  [ 'uuid', [ 'NamedNode' ]],
  [ 'bnode', [ 'BlankNode' ]],
  [ 'triple', [ 'Quad' ]],
]);

/**
 * What expressions are evaluated over: the solutions of an operation, and the RDF variant of the data.
 */
export interface IExpressionScope {
  /**
   * The variables of those solutions, by name.
   */
  variables: Map<string, MetadataVariable>;
  /**
   * The RDF variant, which decides what a triple term admits.
   */
  rdfVariant: RdfVariant | undefined;
}

/**
 * The scope of expressions evaluated over the solutions of an operation.
 * @param inputVariables The variables of those solutions.
 * @param context The action context, whose RDF variant decides what a triple term admits.
 * @return The scope.
 */
export function expressionScope(inputVariables: MetadataVariable[], context: IActionContext): IExpressionScope {
  return { variables: indexVariables(inputVariables), rdfVariant: context.get(KeysInitQuery.rdfVariant) };
}

/**
 * The term types an expression can evaluate to without error.
 * @param expression The expression, such as `?v`, `STR(?v)` or `COUNT(?v)`.
 * @param scope What it is evaluated over.
 * @return Its term types, any where the expression does not decide them.
 */
export function termTypesOfExpression(
  expression: Algebra.Expression,
  scope: IExpressionScope,
): readonly BoundTermType[] {
  if (isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
    return termTypesOfTerm(expression.term, scope);
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return termTypesOfOperator(expression, scope);
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.AGGREGATE)) {
    // MIN, MAX and SAMPLE give one of the values they aggregate, the others compute a literal.
    const { aggregator, expression: aggregated } = expression;
    return SELECTING_AGGREGATORS.has(aggregator) ? termTypesOfExpression(aggregated, scope) : [ 'Literal' ];
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.EXISTENCE)) {
    return [ 'Literal' ];
  }
  if (isKnownSubType(expression, Algebra.ExpressionTypes.NAMED)) {
    // A cast evaluates to a literal, unlike an extension function or aggregate.
    return !expression.aggregate && XSD_CASTS.has(expression.name.value) ? [ 'Literal' ] : ANY_TERM_TYPES;
  }
  return ANY_TERM_TYPES;
}

/**
 * Whether an expression evaluates without error in every solution.
 * @param expression The expression, such as `?v`, `<<( ?s ?p ?o )>>` or `SUBJECT(?v)`.
 * @param scope What it is evaluated over.
 * @return Whether it certainly evaluates, false where this cannot be told.
 */
export function expressionCertainlyEvaluates(expression: Algebra.Expression, scope: IExpressionScope): boolean {
  if (isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
    return termCertainlyEvaluates(expression.term, scope);
  }
  if (!isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
    return false;
  }
  const { operator, args } = expression;
  // COALESCE evaluates if any of its arguments does.
  if (operator === 'coalesce') {
    return args.some(arg => expressionCertainlyEvaluates(arg, scope));
  }
  // TRIPLE evaluates if each argument evaluates to a term its position admits.
  if (operator === 'triple' && args.length === TRIPLE_POSITIONS.length) {
    return componentsCertainlyEvaluate(
      args,
      arg => expressionCertainlyEvaluates(arg, scope),
      arg => termTypesOfExpression(arg, scope),
      scope,
    );
  }
  // SUBJECT, PREDICATE and OBJECT evaluate if their argument evaluates to a triple term.
  return isTripleAccessor(operator, args) &&
    expressionCertainlyEvaluates(args[0], scope) &&
    admitsOnly(termTypesOfExpression(args[0], scope), [ 'Quad' ]);
}

/**
 * The term types a term evaluates to.
 * @param term The term, such as `?v` or `<ex:a>`.
 * @param scope What it is evaluated over.
 * @return Those of the input variable for a variable, none where the input does not have it in scope.
 */
function termTypesOfTerm(term: RDF.Term, scope: IExpressionScope): readonly BoundTermType[] {
  return term.termType === 'Variable' ?
    termTypesOfVariable(scope.variables.get(term.value)) :
      [ <BoundTermType> term.termType ];
}

/**
 * The term types an operator evaluates to.
 * @param expression The operator expression.
 * @param scope What it is evaluated over.
 * @return Its term types.
 */
function termTypesOfOperator(
  expression: Algebra.OperatorExpression,
  scope: IExpressionScope,
): readonly BoundTermType[] {
  const { operator, args } = expression;
  // COALESCE gives one of its arguments, IF one of its branches.
  if (operator === 'coalesce' || operator === 'if') {
    const choices = operator === 'if' ? args.slice(1) : args;
    return uniteTermTypes(choices.map(choice => termTypesOfExpression(choice, scope)));
  }
  if (isTripleAccessor(operator, args)) {
    return termTypesOfPosition(operator, scope.rdfVariant);
  }
  return OPERATOR_TERM_TYPES.get(operator) ?? ANY_TERM_TYPES;
}

/**
 * Whether a term evaluates in every solution: its variables are certainly bound,
 * and each component of a triple term in it is a term its position admits.
 * @param term The term, such as `?v`, `<ex:a>` or `<<( ?s ?p ?o )>>`.
 * @param scope What it is evaluated over.
 * @return Whether it certainly evaluates.
 */
function termCertainlyEvaluates(term: RDF.Term, scope: IExpressionScope): boolean {
  if (term.termType === 'Variable') {
    return scope.variables.get(term.value)?.canBeUndef === false;
  }
  if (term.termType === 'Quad') {
    // A triple term has no graph, so a quad with one is no term an expression can construct.
    return term.graph.termType === 'DefaultGraph' && componentsCertainlyEvaluate(
      TRIPLE_POSITIONS.map(position => term[position]),
      component => termCertainlyEvaluates(component, scope),
      component => termTypesOfTerm(component, scope),
      scope,
    );
  }
  return true;
}

/**
 * Whether the components of a triple term certainly evaluate, each to a term its position admits.
 * @param components The component at each position, in the order of TRIPLE_POSITIONS.
 * @param evaluates Whether a component certainly evaluates.
 * @param termTypesOf The term types a component evaluates to.
 * @param scope What the triple term is evaluated over.
 * @return Whether the triple term certainly evaluates.
 */
function componentsCertainlyEvaluate<C>(
  components: C[],
  evaluates: (component: C) => boolean,
  termTypesOf: (component: C) => readonly BoundTermType[],
  scope: IExpressionScope,
): boolean {
  return TRIPLE_POSITIONS.every((position, index) => evaluates(components[index]) &&
    admitsOnly(termTypesOf(components[index]), termTypesOfPosition(position, scope.rdfVariant)));
}

/**
 * Whether an operator is `SUBJECT`, `PREDICATE` or `OBJECT` of a single argument.
 * @param operator The operator.
 * @param args Its arguments.
 * @return Whether it accesses a component of a triple term.
 */
function isTripleAccessor(operator: string, args: Algebra.Expression[]): operator is typeof TRIPLE_POSITIONS[number] {
  return args.length === 1 && (<readonly string[]> TRIPLE_POSITIONS).includes(operator);
}

/**
 * Whether the given term types are some of the admitted ones.
 * @param termTypes The term types.
 * @param admitted The admitted term types.
 * @return Whether there is at least one term type, and every one is admitted.
 */
function admitsOnly(termTypes: readonly BoundTermType[], admitted: readonly BoundTermType[]): boolean {
  return termTypes.length > 0 && termTypes.every(termType => admitted.includes(termType));
}
