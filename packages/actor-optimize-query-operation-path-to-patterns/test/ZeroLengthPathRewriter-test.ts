import { KeysQueryOperation, KeysQuerySourceIdentify } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { ZeroLengthPathRewriter } from '../lib/ZeroLengthPathRewriter';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('ZeroLengthPathRewriter', () => {
  const s = DF.variable('s');
  const o = DF.variable('o');
  const x = DF.variable('x');
  const g = DF.variable('g');
  const pathEnd = DF.variable('__comunica_path_end');
  const p = DF.namedNode('ex:p');
  const link = AF.createLink(p);
  const sequence = AF.createSeq([ link, link ]);
  const zeroOrOne = AF.createZeroOrOnePath(link);
  const zeroOrMore = AF.createZeroOrMorePath(link);
  const oneOrMore = AF.createOneOrMorePath(link);
  const pattern = AF.createPattern(s, DF.namedNode('ex:q'), x);
  const path = AF.createPath(s, zeroOrOne, o);

  let context: IActionContext;

  beforeEach(() => {
    context = new ActionContext({
      [KeysQueryOperation.querySources.name]: [{ source: {}}],
    });
  });

  function rewrite(operation: Algebra.Operation): Algebra.Operation {
    return new ZeroLengthPathRewriter(AF, context).rewrite(operation);
  }

  function zeroLength(
    nodes: Algebra.Operation,
    joinedEnd: RDF.Variable,
    otherEnd: RDF.Variable,
    projected = [ joinedEnd ],
  ): Algebra.Extend {
    return AF.createExtend(
      AF.createDistinct(AF.createProject(nodes, projected)),
      otherEnd,
      AF.createTermExpression(joinedEnd),
    );
  }

  function rewritten(
    nonZeroLengthPath: Algebra.Path,
    zeroLengthSolutions: Algebra.Extend,
    replacedPath: Algebra.Path,
  ): Algebra.Union {
    const isSelfLoop = AF.createOperatorExpression('sameterm', [
      AF.createTermExpression(nonZeroLengthPath.subject),
      AF.createTermExpression(nonZeroLengthPath.object),
    ]);
    const nonZeroLengthSolutions = AF
      .createFilter(nonZeroLengthPath, AF.createOperatorExpression('!', [ isSelfLoop ]));
    return { ...AF.createUnion([ nonZeroLengthSolutions, zeroLengthSolutions ]), replacedPath };
  }

  function rewrittenWithNodesOf(nodes: Algebra.Operation): Algebra.Operation {
    return rewritten(AF.createPath(s, link, o), zeroLength(nodes, s, o), path);
  }

  describe('should rewrite', () => {
    it('zero-or-one paths', () => {
      expect(rewrite(AF.createJoin([ pattern, path ])))
        .toEqual(AF.createJoin([ pattern, rewrittenWithNodesOf(pattern) ]));
    });

    it('zero-or-more paths', () => {
      const zeroOrMorePath = AF.createPath(s, zeroOrMore, o);
      expect(rewrite(AF.createJoin([ pattern, zeroOrMorePath ])))
        .toEqual(AF.createJoin([
          pattern,
          rewritten(AF.createPath(s, oneOrMore, o), zeroLength(pattern, s, o), zeroOrMorePath),
        ]));
    });

    it('paths of which the object is bound', () => {
      const inversePath = AF.createPath(o, zeroOrOne, x);
      expect(rewrite(AF.createJoin([ pattern, inversePath ])))
        .toEqual(AF.createJoin([
          pattern,
          rewritten(AF.createPath(o, link, x), zeroLength(pattern, x, o), inversePath),
        ]));
    });

    it('paths in a variable graph', () => {
      const graphPattern = AF.createPattern(s, p, x, g);
      const graphPath = AF.createPath(s, zeroOrOne, o, g);
      expect(rewrite(AF.createJoin([ graphPattern, graphPath ])))
        .toEqual(AF.createJoin([
          graphPattern,
          rewritten(AF.createPath(s, link, o, g), zeroLength(graphPattern, s, o, [ s, g ]), graphPath),
        ]));
    });

    it('with the nodes of the operation with the fewest variables', () => {
      const selectivePattern = AF.createPattern(s, p, DF.namedNode('ex:o'));
      expect(rewrite(AF.createJoin([ pattern, path, selectivePattern ])))
        .toEqual(AF.createJoin([ pattern, rewrittenWithNodesOf(selectivePattern), selectivePattern ]));
    });

    it('with the nodes of a path', () => {
      const alternatives = AF.createPath(s, AF.createAlt([ link, link ]), x);
      expect(rewrite(AF.createJoin([ alternatives, path ])))
        .toEqual(AF.createJoin([ alternatives, rewrittenWithNodesOf(alternatives) ]));
    });

    it.each([
      [ 'subject', AF.createPath(s, oneOrMore, x), AF.createPath(s, link, pathEnd) ],
      [ 'object', AF.createPath(x, oneOrMore, s), AF.createPath(pathEnd, link, s) ],
    ])('with the nodes of a single step for the %s of a repeated path', (_end, repeatedPath, singleStep) => {
      expect(rewrite(AF.createJoin([ repeatedPath, path ])))
        .toEqual(AF.createJoin([ repeatedPath, rewrittenWithNodesOf(singleStep) ]));
    });

    it('with the nodes of another rewritten path', () => {
      const nextPath = AF.createPath(o, zeroOrMore, g);
      expect(rewrite(AF.createJoin([ nextPath, path, pattern ])))
        .toEqual(AF.createJoin([
          rewritten(
            AF.createPath(o, oneOrMore, g),
            zeroLength(AF.createUnion([ AF.createPath(pathEnd, link, o), zeroLength(pattern, s, o) ]), o, g),
            nextPath,
          ),
          rewrittenWithNodesOf(pattern),
          pattern,
        ]));
    });

    it('paths within an EXISTS', () => {
      const wrap = (wrappedPath: Algebra.Operation): Algebra.Operation =>
        AF.createFilter(pattern, AF.createExistenceExpression(false, AF.createJoin([ pattern, wrappedPath ])));
      expect(rewrite(wrap(path))).toEqual(wrap(rewrittenWithNodesOf(pattern)));
    });

    it('paths that are joined within other operations', () => {
      const expression = AF.createTermExpression(DF.literal('a'));
      const wrap = (wrappedPath: Algebra.Operation): Algebra.Operation => AF.createJoin([
        AF.createLeftJoin(AF.createMinus(AF.createBgp([ pattern ]), AF.createNop()), AF.createNop(), expression),
        AF.createExtend(AF.createFilter(wrappedPath, expression), g, expression),
      ], false);
      expect(rewrite(wrap(path)))
        .toEqual(wrap(rewrittenWithNodesOf(pattern)));
    });
  });

  describe('should only make the non-zero-length path distinct if needed', () => {
    function isDistinct(predicate: Algebra.KnownPropertyPathSymbol): boolean {
      const join = <Algebra.Join> rewrite(
        AF.createJoin([ pattern, AF.createPath(s, AF.createZeroOrOnePath(predicate), o) ]),
      );
      return (<Algebra.Union> join.input[1]).input[0].type === 'distinct';
    }

    it.each([
      [ 'a predicate', link, false ],
      [ 'an inverse predicate', AF.createInv(link), false ],
      [ 'a one-or-more path', oneOrMore, false ],
      [ 'a sequence', sequence, true ],
      [ 'an alternative', AF.createAlt([ link, link ]), true ],
      [ 'a negated property set', AF.createNps([ p ]), true ],
      [ 'an inverse sequence', AF.createInv(sequence), true ],
    ])('for %s', (_name, predicate, distinct) => {
      expect(isDistinct(predicate)).toBe(distinct);
    });

    it.each<[string, Record<string, any>, boolean]>([
      [ 'multiple sources', { [KeysQueryOperation.querySources.name]: [{}, {}]}, true ],
      [ 'a union default graph', { [KeysQueryOperation.unionDefaultGraph.name]: true }, true ],
      [ 'a source with a union default graph', { [KeysQueryOperation.querySources.name]: [
        { context: new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true }) },
      ]}, true ],
      [ 'traversed documents', { [KeysQuerySourceIdentify.traverse.name]: true }, true ],
      [ 'unidentified sources', { [KeysQueryOperation.querySources.name]: undefined }, true ],
    ])('for a predicate over %s', (_name, entries, distinct) => {
      context = context.merge(new ActionContext(entries));
      expect(isDistinct(link)).toBe(distinct);
    });
  });

  describe('should not rewrite', () => {
    it.each<[string, Algebra.Operation[]]>([
      [ 'a path of which the nodes are only bound as predicate', [ AF.createPattern(x, s, x), path ]],
      [ 'a path of which the nodes are only bound in another graph', [ AF.createPattern(s, p, x, g), path ]],
      [ 'a path of which the nodes are only bound by VALUES', [ AF.createValues([ s ], [{ s: p }]), path ]],
      [ 'a path of which the nodes are only bound by BIND', [
        AF.createExtend(AF.createNop(), s, AF.createTermExpression(p)),
        path,
      ]],
      [ 'a path of which the nodes are only bound by an OPTIONAL', [
        AF.createLeftJoin(AF.createPattern(x, p, x), pattern),
        path,
      ]],
      [ 'a path of which the nodes are only bound within a triple term', [
        AF.createPattern(x, p, DF.quad(s, p, x)),
        path,
      ]],
      [ 'a path that is joined with a zero-length path from a term', [
        AF.createPath(s, AF.createAlt([ link, zeroOrOne ]), p),
        path,
      ]],
      [ 'a path with a term as end', [ pattern, AF.createPath(s, zeroOrOne, p) ]],
      [ 'a path with equal ends', [ pattern, AF.createPath(s, zeroOrOne, s) ]],
      [ 'a path with an end that is also its graph', [
        AF.createPattern(s, p, x, o),
        AF.createPath(s, zeroOrOne, o, o),
      ]],
      [ 'a path that repeats a zero-length sequence', [
        pattern,
        AF.createPath(s, AF.createZeroOrMorePath(AF.createSeq([ zeroOrOne, AF.createInv(zeroOrMore) ])), o),
      ]],
    ])('%s', (_name, input) => {
      const operation = AF.createJoin(input);
      expect(rewrite(operation))
        .toEqual(operation);
    });

    it('a path that is not joined', () => {
      const operation = AF.createUnion([ pattern, path ]);
      expect(rewrite(operation))
        .toEqual(operation);
    });
  });
});
