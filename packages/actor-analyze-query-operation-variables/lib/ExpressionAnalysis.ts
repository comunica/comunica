import {
  ANY_TERM_TYPES,
  termTypesOfVariable,
  uniteTermTypes,
} from '@comunica/bus-analyze-query-operation';
import { KeysInitQuery } from '@comunica/context-entries';
import type { BoundTermType, IActionContext, MetadataVariable, RdfVariant } from '@comunica/types';
import { Algebra, isKnownSubType } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { termTypesOfPosition, TRIPLE_POSITIONS } from './PositionTermTypes';
import { indexVariables } from './VariableCombinations';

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
 * Analyses expressions evaluated over the solutions of an operation, from the variables of those solutions.
 */
export class ExpressionAnalysis {
  private readonly inputVariables: Map<string, MetadataVariable>;
  private readonly rdfVariant: RdfVariant | undefined;

  /**
   * @param inputVariables The variables of the solutions the expressions are evaluated over.
   * @param context The action context, whose RDF variant decides what a triple term admits.
   */
  public constructor(inputVariables: MetadataVariable[], context: IActionContext) {
    this.inputVariables = indexVariables(inputVariables);
    this.rdfVariant = context.get(KeysInitQuery.rdfVariant);
  }

  /**
   * The term types an expression can evaluate to without error.
   * @param expression The expression, such as `?v`, `STR(?v)` or `COUNT(?v)`.
   * @return Its term types, any where the expression does not decide them.
   */
  public termTypesOf(expression: Algebra.Expression): readonly BoundTermType[] {
    if (isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
      return this.termTypesOfTerm(expression.term);
    }
    if (isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
      return this.termTypesOfOperator(expression);
    }
    if (isKnownSubType(expression, Algebra.ExpressionTypes.AGGREGATE)) {
      // MIN, MAX and SAMPLE give one of the values they aggregate, the others compute a literal.
      const { aggregator, expression: aggregated } = expression;
      return [ 'max', 'min', 'sample' ].includes(aggregator) ? this.termTypesOf(aggregated) : [ 'Literal' ];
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
   * @return Whether it certainly evaluates, false where this cannot be told.
   */
  public certainlyEvaluates(expression: Algebra.Expression): boolean {
    if (isKnownSubType(expression, Algebra.ExpressionTypes.TERM)) {
      return this.termCertainlyEvaluates(expression.term);
    }
    if (!isKnownSubType(expression, Algebra.ExpressionTypes.OPERATOR)) {
      return false;
    }
    const { operator, args } = expression;
    // TRIPLE evaluates if each argument evaluates to a term its position admits.
    if (operator === 'triple' && args.length === TRIPLE_POSITIONS.length) {
      return this.componentsCertainlyEvaluate(
        args,
        arg => this.certainlyEvaluates(arg),
        arg => this.termTypesOf(arg),
      );
    }
    // SUBJECT, PREDICATE and OBJECT evaluate if their argument evaluates to a triple term.
    return isTripleAccessor(operator, args) &&
      this.certainlyEvaluates(args[0]) &&
      admitsOnly(this.termTypesOf(args[0]), [ 'Quad' ]);
  }

  /**
   * The term types a term evaluates to.
   * @param term The term, such as `?v` or `<ex:a>`.
   * @return Those of the input variable for a variable, none where the input does not have it in scope.
   */
  protected termTypesOfTerm(term: RDF.Term): readonly BoundTermType[] {
    return term.termType === 'Variable' ?
      termTypesOfVariable(this.inputVariables.get(term.value)) :
        [ <BoundTermType> term.termType ];
  }

  /**
   * The term types an operator evaluates to.
   * @param expression The operator expression.
   * @return Its term types.
   */
  protected termTypesOfOperator(expression: Algebra.OperatorExpression): readonly BoundTermType[] {
    const { operator, args } = expression;
    // COALESCE gives one of its arguments, IF one of its branches.
    if (operator === 'coalesce' || operator === 'if') {
      const choices = operator === 'if' ? args.slice(1) : args;
      return uniteTermTypes(choices.map(choice => this.termTypesOf(choice)));
    }
    if (isTripleAccessor(operator, args)) {
      return termTypesOfPosition(operator, this.rdfVariant);
    }
    return OPERATOR_TERM_TYPES.get(operator) ?? ANY_TERM_TYPES;
  }

  /**
   * Whether a term evaluates in every solution: its variables are certainly bound,
   * and each component of a triple term in it is a term its position admits.
   * @param term The term, such as `?v`, `<ex:a>` or `<<( ?s ?p ?o )>>`.
   * @return Whether it certainly evaluates.
   */
  protected termCertainlyEvaluates(term: RDF.Term): boolean {
    if (term.termType === 'Variable') {
      return this.inputVariables.get(term.value)?.canBeUndef === false;
    }
    if (term.termType === 'Quad') {
      // A triple term has no graph, so a quad with one is no term an expression can construct.
      return term.graph.termType === 'DefaultGraph' && this.componentsCertainlyEvaluate(
        TRIPLE_POSITIONS.map(position => term[position]),
        component => this.termCertainlyEvaluates(component),
        component => this.termTypesOfTerm(component),
      );
    }
    return true;
  }

  /**
   * Whether the components of a triple term certainly evaluate, each to a term its position admits.
   * @param components The component at each position, in the order of TRIPLE_POSITIONS.
   * @param evaluates Whether a component certainly evaluates.
   * @param termTypesOf The term types a component evaluates to.
   * @return Whether the triple term certainly evaluates.
   */
  protected componentsCertainlyEvaluate<C>(
    components: C[],
    evaluates: (component: C) => boolean,
    termTypesOf: (component: C) => readonly BoundTermType[],
  ): boolean {
    return TRIPLE_POSITIONS.every((position, index) =>
      evaluates(components[index]) && this.positionAdmits(position, termTypesOf(components[index])));
  }

  /**
   * Whether a position of a triple term admits every term of the given term types.
   * @param position The position.
   * @param termTypes The term types.
   * @return Whether the position admits them, false for no term types, as no value then exists.
   */
  protected positionAdmits(position: typeof TRIPLE_POSITIONS[number], termTypes: readonly BoundTermType[]): boolean {
    return admitsOnly(termTypes, termTypesOfPosition(position, this.rdfVariant));
  }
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
