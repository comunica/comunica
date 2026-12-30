import type { Algebra } from '@comunica/utils-algebra';
import { AlgebraFactory } from '@comunica/utils-algebra';
import type * as RDF from '@rdfjs/types';
import { DataFactory } from 'rdf-data-factory';
import { PathNodesAssigner } from '../lib/PathNodesAssigner';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

describe('PathNodesAssigner', () => {
  const s = DF.variable('s');
  const o = DF.variable('o');
  const x = DF.variable('x');
  const g = DF.variable('g');
  const p = DF.namedNode('ex:p');
  const link = AF.createLink(p);
  const zeroOrOne = AF.createZeroOrOnePath(link);
  const zeroOrMore = AF.createZeroOrMorePath(link);
  const oneOrMore = AF.createOneOrMorePath(link);
  const pattern = AF.createPattern(s, DF.namedNode('ex:q'), x);
  const path = AF.createPath(s, zeroOrOne, o);
  const alternatives = AF.createPath(s, AF.createAlt([ link, link ]), x);

  function assignNodes(operation: Algebra.Operation): Algebra.Operation {
    return new PathNodesAssigner(AF).assignNodes(operation);
  }

  function withNodes(path: Algebra.Path, nodes: Algebra.Operation, variables: RDF.Variable[]): Algebra.Path {
    const { subject, predicate, object, graph } = path;
    return AF.createPath(subject, predicate, object, graph, AF.createDistinct(AF.createProject(nodes, variables)));
  }

  describe('should assign', () => {
    it.each([
      [ 'zero-or-one paths', zeroOrOne ],
      [ 'zero-or-more paths', zeroOrMore ],
    ])('nodes to %s', (_name, predicate) => {
      const zeroLengthPath = AF.createPath(s, predicate, o);
      expect(assignNodes(AF.createJoin([ pattern, zeroLengthPath ])))
        .toEqual(AF.createJoin([ pattern, withNodes(zeroLengthPath, pattern, [ s ]) ]));
    });

    it('nodes to the object of paths by inverting them', () => {
      const invertedPath = AF.createPath(x, AF.createZeroOrMorePath(AF.createInv(link)), o);
      expect(assignNodes(AF.createJoin([ pattern, AF.createPath(o, zeroOrMore, x) ])))
        .toEqual(AF.createJoin([ pattern, withNodes(invertedPath, pattern, [ x ]) ]));
    });

    it('nodes and their graphs to paths in a variable graph', () => {
      const graphPattern = AF.createPattern(s, p, x, g);
      const graphPath = AF.createPath(s, zeroOrOne, o, g);
      expect(assignNodes(AF.createJoin([ graphPattern, graphPath ])))
        .toEqual(AF.createJoin([ graphPattern, withNodes(graphPath, graphPattern, [ s, g ]) ]));
    });

    it.each([
      [ 'pattern with fewer variables', pattern, AF.createPattern(s, p, DF.namedNode('ex:o')) ],
      [ 'pattern over a path', alternatives, pattern ],
    ])('the nodes of a %s', (_name, expensive, cheap) => {
      expect(assignNodes(AF.createJoin([ expensive, path, cheap ])))
        .toEqual(AF.createJoin([ expensive, withNodes(path, cheap, [ s ]), cheap ]));
    });

    it('the nodes of a path', () => {
      expect(assignNodes(AF.createJoin([ alternatives, path ])))
        .toEqual(AF.createJoin([ alternatives, withNodes(path, alternatives, [ s ]) ]));
    });

    it('the nodes of a single step of a repeated path', () => {
      const repeatedPath = AF.createPath(s, oneOrMore, x);
      expect(assignNodes(AF.createJoin([ repeatedPath, path ])))
        .toEqual(AF.createJoin([ repeatedPath, withNodes(path, AF.createPath(s, link, x), [ s ]) ]));
    });

    it.each([
      [ 'to a term', AF.createPath(s, oneOrMore, p) ],
      [ 'to itself', AF.createPath(s, oneOrMore, s) ],
    ])('the nodes of a repeated path %s', (_name, repeatedPath) => {
      expect(assignNodes(AF.createJoin([ repeatedPath, path ])))
        .toEqual(AF.createJoin([ repeatedPath, withNodes(path, repeatedPath, [ s ]) ]));
    });

    it('the nodes of a single step of another path with nodes', () => {
      const previousPath = AF.createPath(s, zeroOrMore, o);
      const nextPath = AF.createPath(o, zeroOrMore, g);
      expect(assignNodes(AF.createJoin([ nextPath, previousPath, pattern ])))
        .toEqual(AF.createJoin([
          withNodes(nextPath, withNodes(path, pattern, [ s ]), [ o ]),
          withNodes(previousPath, pattern, [ s ]),
          pattern,
        ]));
    });

    it('nodes to paths within an EXISTS', () => {
      const wrap = (wrappedPath: Algebra.Operation): Algebra.Operation =>
        AF.createFilter(pattern, AF.createExistenceExpression(false, AF.createJoin([ pattern, wrappedPath ])));
      expect(assignNodes(wrap(path))).toEqual(wrap(withNodes(path, pattern, [ s ])));
    });

    it('nodes to paths that are joined within other operations', () => {
      const expression = AF.createTermExpression(DF.literal('a'));
      const wrap = (wrappedPath: Algebra.Operation): Algebra.Operation => AF.createJoin([
        AF.createLeftJoin(AF.createMinus(AF.createBgp([ pattern ]), AF.createNop()), AF.createNop(), expression),
        AF.createExtend(AF.createFilter(wrappedPath, expression), g, expression),
      ], false);
      expect(assignNodes(wrap(path))).toEqual(wrap(withNodes(path, pattern, [ s ])));
    });
  });

  describe('should not assign nodes to', () => {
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
        AF.createPath(s, AF.createAlt([ link, AF.createSeq([ zeroOrOne, AF.createInv(zeroOrMore) ]) ]), p),
        path,
      ]],
      [ 'a path with a term as end', [ pattern, AF.createPath(s, zeroOrOne, p) ]],
      [ 'a path with equal ends', [ pattern, AF.createPath(s, zeroOrOne, s) ]],
      [ 'a path with an end that is also its graph', [
        AF.createPattern(s, p, x, o),
        AF.createPath(s, zeroOrOne, o, o),
      ]],
    ])('%s', (_name, input) => {
      const operation = AF.createJoin(input);
      expect(assignNodes(operation)).toEqual(operation);
    });

    it('a path that is not joined', () => {
      const operation = AF.createUnion([ pattern, path ]);
      expect(assignNodes(operation)).toEqual(operation);
    });
  });
});
