import { KeysInitQuery } from '@comunica/context-entries';
import type { IActionContext, MetadataVariable, RdfVariant } from '@comunica/types';
import { Algebra } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { indexVariables } from './OperationVariables';
import type { TermType } from './TermTypes';
import { ANY_TERM_TYPES, termTypesOf, termTypesOfPosition, TRIPLE_POSITIONS, uniteTermTypes } from './TermTypes';

const XSD = 'http://www.w3.org/2001/XMLSchema#';

/**
 * The term types of the value of each operator whose arguments do not decide it.
 * An operator missing here can evaluate to any term.
 */
const OPERATOR_TERM_TYPES = new Map(([
  [[ 'Literal' ], `
    ! != && < <= = > >= || bound contains haslang haslangdir in isblank isiri isliteral isnumeric istriple isuri
    langmatches notin regex sameterm strends strstarts
    * + - / abs ceil day floor hours minutes month rand round seconds strlen uminus uplus year
    concat encode_for_uri lang langdir lcase md5 replace sha1 sha256 sha384 sha512 str strafter strbefore struuid
    substr tz ucase
    now strdt strlang strlangdir timezone
  ` ],
  [[ 'NamedNode' ], 'datatype iri uri uuid' ],
  [[ 'BlankNode' ], 'bnode' ],
  [[ 'Quad' ], 'triple' ],
] satisfies [TermType[], string][]).flatMap(([ termTypes, operators ]) =>
  operators.trim().split(/\s+/u).map(operator => <const> [ operator, termTypes ])));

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
   * The term types an expression can evaluate to, for an engine that replaces no error with a value.
   * @param expression The expression, such as `?v`, `STR(?v)` or `COUNT(?v)`.
   * @return Its term types, any where the expression does not decide them.
   */
  public termTypesOf(expression: Algebra.Expression): readonly TermType[] {
    switch (expression.subType) {
      case Algebra.ExpressionTypes.TERM:
        return this.termTypesOfTerm((<Algebra.TermExpression> expression).term);
      case Algebra.ExpressionTypes.OPERATOR:
        return this.termTypesOfOperator(<Algebra.OperatorExpression> expression);
      case Algebra.ExpressionTypes.AGGREGATE: {
        // MIN, MAX and SAMPLE give one of the values they aggregate, the others compute a literal.
        const { aggregator, expression: aggregated } = <Algebra.AggregateExpression> expression;
        return [ 'max', 'min', 'sample' ].includes(aggregator) ? this.termTypesOf(aggregated) : [ 'Literal' ];
      }
      case Algebra.ExpressionTypes.EXISTENCE:
        return [ 'Literal' ];
      case Algebra.ExpressionTypes.NAMED: {
        // A function of the XSD namespace is a cast to one of its datatypes, unlike an extension aggregate.
        const { name, aggregate } = <Algebra.NamedExpression> expression;
        return !aggregate && name.value.startsWith(XSD) ? [ 'Literal' ] : ANY_TERM_TYPES;
      }
      default:
        return ANY_TERM_TYPES;
    }
  }

  /**
   * Whether an expression evaluates without error in every solution:
   * it is a term that certainly evaluates, a `TRIPLE` of expressions that certainly evaluate to terms their position
   * admits, or a `SUBJECT`, `PREDICATE` or `OBJECT` of an expression that certainly evaluates to a triple term.
   * @param expression The expression, such as `?v`, `<<( ?s ?p ?o )>>` or `SUBJECT(?v)`.
   * @return Whether it certainly evaluates, false where this cannot be told.
   */
  public certainlyEvaluates(expression: Algebra.Expression): boolean {
    if (expression.subType === Algebra.ExpressionTypes.TERM) {
      return this.termCertainlyEvaluates((<Algebra.TermExpression> expression).term);
    }
    if (expression.subType !== Algebra.ExpressionTypes.OPERATOR) {
      return false;
    }
    const { operator, args } = <Algebra.OperatorExpression> expression;
    if (operator === 'triple' && args.length === TRIPLE_POSITIONS.length) {
      return TRIPLE_POSITIONS.every((position, index) =>
        this.certainlyEvaluates(args[index]) && this.positionAdmits(position, this.termTypesOf(args[index])));
    }
    return isTripleAccessor(operator, args) &&
      this.certainlyEvaluates(args[0]) &&
      admitsOnly(this.termTypesOf(args[0]), [ 'Quad' ]);
  }

  /**
   * The term types a term evaluates to.
   * @param term The term, such as `?v` or `<ex:a>`.
   * @return Those of the input variable for a variable, none where the input does not have it in scope.
   */
  protected termTypesOfTerm(term: RDF.Term): readonly TermType[] {
    return term.termType === 'Variable' ? termTypesOf(this.inputVariables.get(term.value)) : [ term.termType ];
  }

  /**
   * The term types an operator evaluates to.
   * @param expression The operator expression.
   * @return Its term types.
   */
  protected termTypesOfOperator(expression: Algebra.OperatorExpression): readonly TermType[] {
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
      return term.graph.termType === 'DefaultGraph' && TRIPLE_POSITIONS.every(position =>
        this.termCertainlyEvaluates(term[position]) &&
        this.positionAdmits(position, this.termTypesOfTerm(term[position])));
    }
    return true;
  }

  /**
   * Whether a position of a triple term admits every term of the given term types.
   * @param position The position.
   * @param termTypes The term types.
   * @return Whether the position admits them, false for no term types, as no value then exists.
   */
  protected positionAdmits(position: typeof TRIPLE_POSITIONS[number], termTypes: readonly TermType[]): boolean {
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
function admitsOnly(termTypes: readonly TermType[], admitted: readonly TermType[]): boolean {
  return termTypes.length > 0 && termTypes.every(termType => admitted.includes(termType));
}
