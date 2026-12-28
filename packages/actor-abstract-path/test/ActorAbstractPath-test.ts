import { ActionContext, Actor, Bus } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { termToString } from 'rdf-string';
import { ActorAbstractPath } from '../lib/ActorAbstractPath';
import '@comunica/utils-jest';

const DF = new DataFactory();
const AF = new AlgebraFactory();
const BF = new BindingsFactory(DF);

describe('ActorAbstractPath', () => {
  const bus = new Bus({ name: 'bus' });
  const factory: AlgebraFactory = new AlgebraFactory();

  describe('The ActorAbstractPath module', () => {
    it('should be a function', () => {
      expect(ActorAbstractPath).toBeInstanceOf(Function);
    });

    it('should be a ActorAbstractPath constructor', () => {
      expect(new (<any> ActorAbstractPath)({ bus: new Bus({ name: 'bus' }), name: 'actor' }))
        .toBeInstanceOf(ActorAbstractPath);
      expect(new (<any> ActorAbstractPath)({ bus: new Bus({ name: 'bus' }), name: 'actor' }))
        .toBeInstanceOf(Actor);
    });

    it('should not be able to create new ActorAbstractPath objects without \'new\'', () => {
      expect(() => {
        (<any> ActorAbstractPath)();
      }).toThrow(TypeError);
    });
  });

  describe('hasDistinctVariables', () => {
    const [ s, o, g ] = [ 's', 'o', 'g' ].map(name => DF.variable(name));
    const path = (subject: RDF.Term, object: RDF.Term, graph: RDF.Term = DF.defaultGraph()): any =>
      factory.createPath(subject, factory.createLink(DF.namedNode('ex:p')), object, graph);

    it('should be true for different variables', () => {
      expect(ActorAbstractPath.hasDistinctVariables(path(s, o))).toBe(true);
      expect(ActorAbstractPath.hasDistinctVariables(path(s, o, g))).toBe(true);
    });

    it('should be false for terms or equal variables', () => {
      expect(ActorAbstractPath.hasDistinctVariables(path(DF.namedNode('ex:s'), o))).toBe(false);
      expect(ActorAbstractPath.hasDistinctVariables(path(s, DF.namedNode('ex:o')))).toBe(false);
      expect(ActorAbstractPath.hasDistinctVariables(path(s, s))).toBe(false);
    });

    it('should be false if the graph is the subject or object', () => {
      expect(ActorAbstractPath.hasDistinctVariables(path(g, o, g))).toBe(false);
      expect(ActorAbstractPath.hasDistinctVariables(path(s, g, g))).toBe(false);
    });
  });

  describe('An ActorAbstractPath instance', () => {
    const actor: ActorAbstractPath = new (<any> ActorAbstractPath)({ bus, name: 'actor' });
    const source1: IQuerySourceWrapper = <any> {};
    const source2: IQuerySourceWrapper = <any> {};

    it('generates unique variable', () => {
      const path = factory.createPath(
        DF.namedNode('s'),
        factory.createLink(DF.namedNode('p')),
        DF.variable('b'),
      );
      expect(termToString(actor.generateVariable(DF, path))).not.toEqual(path.object.value);
    });

    it('generates a variable that differs from the graph', () => {
      const path = factory.createPath(
        DF.variable('s'),
        factory.createLink(DF.namedNode('p')),
        DF.variable('o'),
        DF.variable('b'),
      );
      expect(actor.generateVariable(DF, path)).toEqual(DF.variable('bb'));
    });

    it('generates a variable that differs from variables nested in triple terms', () => {
      const path = factory.createPath(
        DF.quad(DF.variable('bb'), DF.namedNode('p'), DF.variable('o')),
        factory.createLink(DF.namedNode('p')),
        DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.quad(DF.variable('b'), DF.namedNode('p'), DF.variable('o'))),
      );
      expect(actor.generateVariable(DF, path)).toEqual(DF.variable('bbb'));
    });

    describe('getPathSources', () => {
      it('handles alt', () => {
        expect(actor.getPathSources(AF.createAlt([
          assignOperationSource(AF.createLink(DF.namedNode('a')), source1),
          assignOperationSource(AF.createLink(DF.namedNode('a')), source2),
        ]))).toEqual([
          source1,
          source2,
        ]);
      });

      it('handles nested alt', () => {
        expect(actor.getPathSources(AF.createInv(
          AF.createAlt([
            assignOperationSource(AF.createLink(DF.namedNode('a')), source1),
            assignOperationSource(AF.createLink(DF.namedNode('a')), source2),
          ]),
        ))).toEqual([
          source1,
          source2,
        ]);
      });

      it('handles seq', () => {
        expect(actor.getPathSources(AF.createSeq([
          assignOperationSource(AF.createLink(DF.namedNode('a')), source1),
          assignOperationSource(AF.createLink(DF.namedNode('a')), source2),
        ]))).toEqual([
          source1,
          source2,
        ]);
      });

      it('handles inv', () => {
        expect(actor.getPathSources(AF.createInv(
          assignOperationSource(AF.createLink(DF.namedNode('a')), source1),
        ))).toEqual([
          source1,
        ]);
      });

      it('handles link', () => {
        expect(actor.getPathSources(
          assignOperationSource(AF.createLink(DF.namedNode('a')), source1),
        )).toEqual([
          source1,
        ]);
      });

      it('throws on unknown type', () => {
        const noLink = AF.createLink(DF.namedNode('a'));
        noLink.type = <any> 'unknown type';
        expect(() => actor.getPathSources(
          assignOperationSource(noLink, source1),
        )).toThrow(`Can not extract path sources from operation of type`);
      });

      it('throws on link without source', () => {
        expect(() => actor.getPathSources(
          AF.createLink(DF.namedNode('a')),
        )).toThrow(`Could not find a required source on a link path operation`);
      });
    });

    describe('assignPatternSources', () => {
      it('throws for no sources', () => {
        expect(() => actor.assignPatternSources(AF, <any> AF.createNop(), []))
          .toThrow(new Error(`Attempted to assign zero sources to a pattern during property path handling`));
      });

      it('handles a single source', () => {
        expect(actor.assignPatternSources(
          AF,
          AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
          [ source1 ],
        )).toEqual(assignOperationSource(
          AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
          source1,
        ));
      });

      it('handles multiple sources', () => {
        expect(actor.assignPatternSources(
          AF,
          AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
          [ source1, source2 ],
        )).toEqual(AF.createUnion([
          assignOperationSource(
            AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
            source1,
          ),
          assignOperationSource(
            AF.createPattern(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
            source2,
          ),
        ]));
      });
    });

    describe('getPathMetadata', () => {
      it('sets the variables of the path, estimates the cardinality, and drops the order', () => {
        const path = AF.createPath(
          DF.variable('x'),
          AF.createOneOrMorePath(AF.createLink(DF.namedNode('p'))),
          DF.variable('x'),
          DF.variable('g'),
        );
        expect(actor.getPathMetadata(path, <any> {
          cardinality: { type: 'exact', value: 3 },
          variables: [{ variable: DF.variable('b'), canBeUndef: false }],
          termOrder: [{ term: DF.variable('b'), direction: 'asc' }],
          canSeek: true,
        })).toEqual({
          cardinality: { type: 'estimate', value: 3 },
          variables: [
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('g'), canBeUndef: false },
          ],
        });
      });

      it('keeps the order on the given terms', () => {
        const [ x, y, g ] = [ 'x', 'y', 'g' ].map(name => DF.variable(name));
        const order = [ g, x, y ].map(term => ({ term, direction: 'asc' }));
        const path = AF.createPath(x, AF.createOneOrMorePath(AF.createLink(DF.namedNode('p'))), y, g);
        expect(actor.getPathMetadata(path, <any> {
          cardinality: { type: 'estimate', value: 3 },
          order,
          termOrder: order,
          canSeek: true,
        }, [ x, g ])).toEqual({
          cardinality: { type: 'estimate', value: 3 },
          variables: [ x, y, g ].map(variable => ({ variable, canBeUndef: false })),
          termOrder: order.slice(0, 2),
        });
      });
    });

    describe('runOperationTripleTermPatterns', () => {
      const context = new ActionContext();
      const predicate = AF.createOneOrMorePath(AF.createLink(DF.namedNode('p')));
      const tt1 = DF.quad(DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('c'));
      const tt2 = DF.quad(DF.namedNode('c'), DF.namedNode('b'), DF.namedNode('a'));
      let mediatorQueryOperation: any;
      let actorMediated: ActorAbstractPath;
      let subResults: [string, any][][];

      beforeEach(() => {
        subResults = [];
        mediatorQueryOperation = {
          mediate: jest.fn(async() => ({
            type: 'bindings',
            bindingsStream: new ArrayIterator(subResults.map(entries => BF.bindings(entries
              .map(([ name, term ]) => [ DF.variable(name), term ]))), { autoStart: false }),
            metadata: async() => ({
              cardinality: { type: 'exact', value: subResults.length },
              variables: Object.keys(Object.fromEntries(subResults.flat()))
                .map(name => ({ variable: DF.variable(name), canBeUndef: false })),
              termOrder: subResults[0].map(([ name ]) => ({ term: DF.variable(name), direction: 'asc' })),
              canSeek: true,
            }),
          })),
        };
        actorMediated = new (<any> ActorAbstractPath)({ bus, name: 'actor', mediatorQueryOperation });
      });

      it('returns undefined for variables and concrete terms', async() => {
        await expect(actorMediated.runOperationTripleTermPatterns(
          AF.createPath(DF.variable('s'), predicate, DF.namedNode('o')),
          context,
          AF,
          BF,
        )).resolves.toBeUndefined();
        expect(mediatorQueryOperation.mediate).not.toHaveBeenCalled();
      });

      it('returns undefined for triple terms without variables', async() => {
        await expect(actorMediated.runOperationTripleTermPatterns(
          AF.createPath(tt1, predicate, tt2),
          context,
          AF,
          BF,
        )).resolves.toBeUndefined();
        expect(mediatorQueryOperation.mediate).not.toHaveBeenCalled();
      });

      it('handles a triple term with variables as object', async() => {
        subResults = [
          [[ 's', DF.namedNode('1') ], [ 'tto', tt1 ]],
          [[ 's', DF.namedNode('2') ], [ 'tto', DF.namedNode('3') ]],
          [[ 's', DF.namedNode('4') ], [ 'tto', tt2 ]],
        ];
        const output = (await actorMediated.runOperationTripleTermPatterns(
          AF.createPath(
            DF.variable('s'),
            predicate,
            DF.quad(DF.variable('x'), DF.namedNode('b'), DF.variable('y')),
            DF.namedNode('g'),
          ),
          context,
          AF,
          BF,
        ))!;
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
          context,
          operation: AF.createPath(DF.variable('s'), predicate, DF.variable('tto'), DF.namedNode('g')),
        });
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { type: 'estimate', value: 3 },
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('y'), canBeUndef: false },
          ],
          // Not on the internal variable of the triple term
          termOrder: [{ term: DF.variable('s'), direction: 'asc' }],
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('1') ],
            [ DF.variable('x'), DF.namedNode('a') ],
            [ DF.variable('y'), DF.namedNode('c') ],
          ]),
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('4') ],
            [ DF.variable('x'), DF.namedNode('c') ],
            [ DF.variable('y'), DF.namedNode('a') ],
          ]),
        ]);
      });

      it('handles a triple term with variables as subject that shares a variable with the object', async() => {
        subResults = [
          [[ 'tts', tt1 ], [ 'x', DF.namedNode('a') ]],
          [[ 'tts', tt2 ], [ 'x', DF.namedNode('a') ]],
        ];
        const output = (await actorMediated.runOperationTripleTermPatterns(
          AF.createPath(
            DF.quad(DF.variable('x'), DF.namedNode('b'), DF.variable('y')),
            predicate,
            DF.variable('x'),
          ),
          context,
          AF,
          BF,
        ))!;
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
          context,
          operation: AF.createPath(DF.variable('tts'), predicate, DF.variable('x')),
        });
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { type: 'estimate', value: 2 },
          variables: [
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('y'), canBeUndef: false },
          ],
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('x'), DF.namedNode('a') ],
            [ DF.variable('y'), DF.namedNode('c') ],
          ]),
        ]);
      });

      it('handles a nested triple term pattern with a repeated variable', async() => {
        subResults = [
          [[ 's', DF.namedNode('1') ], [ 'tto', DF.quad(DF.namedNode('a'), DF.namedNode('b'), tt2) ]],
          [[ 's', DF.namedNode('2') ], [ 'tto', DF.quad(DF.namedNode('a'), DF.namedNode('b'), tt1) ]],
          [[ 's', DF.namedNode('3') ], [ 'tto', tt1 ]],
        ];
        const output = (await actorMediated.runOperationTripleTermPatterns(
          AF.createPath(
            DF.variable('s'),
            predicate,
            DF.quad(
              DF.variable('x'),
              DF.namedNode('b'),
              DF.quad(DF.variable('y'), DF.namedNode('b'), DF.variable('x')),
            ),
          ),
          context,
          AF,
          BF,
        ))!;
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('s'), DF.namedNode('1') ],
            [ DF.variable('x'), DF.namedNode('a') ],
            [ DF.variable('y'), DF.namedNode('c') ],
          ]),
        ]);
      });

      it('handles triple terms with variables as subject and object without variable name clashes', async() => {
        subResults = [
          [[ 'ttsb', tt1 ], [ 'ttob', tt2 ], [ 'tts', DF.namedNode('g') ]],
          [[ 'ttsb', tt1 ], [ 'ttob', tt1 ], [ 'tts', DF.namedNode('g') ]],
          [[ 'ttsb', DF.namedNode('1') ], [ 'ttob', tt2 ], [ 'tts', DF.namedNode('g') ]],
        ];
        const output = (await actorMediated.runOperationTripleTermPatterns(
          AF.createPath(
            DF.quad(DF.variable('x'), DF.namedNode('b'), DF.variable('tto')),
            predicate,
            DF.quad(DF.variable('tto'), DF.namedNode('b'), DF.variable('x')),
            DF.variable('tts'),
          ),
          context,
          AF,
          BF,
        ))!;
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
          context,
          operation: AF.createPath(DF.variable('ttsb'), predicate, DF.variable('ttob'), DF.variable('tts')),
        });
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { type: 'estimate', value: 3 },
          variables: [
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('tto'), canBeUndef: false },
            { variable: DF.variable('tts'), canBeUndef: false },
          ],
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('tts'), DF.namedNode('g') ],
            [ DF.variable('x'), DF.namedNode('a') ],
            [ DF.variable('tto'), DF.namedNode('c') ],
          ]),
        ]);
      });
    });
  });

  describe('An ActorAbstractPath instance whose output is closed during a search', () => {
    const context = new ActionContext();
    const predicate = AF.createLink(DF.namedNode('p'));
    const bindingsFactory: any = { bindings: () => ({}) };
    let steps: BufferedIterator<any>[];
    let actor: ActorAbstractPath;

    beforeEach(() => {
      steps = [];
      actor = new (<any> ActorAbstractPath)({
        bus,
        name: 'actor',
        mediatorQueryOperation: {
          async mediate() {
            const bindingsStream = new BufferedIterator<any>({ autoStart: false });
            steps.push(bindingsStream);
            return { type: 'bindings', bindingsStream, metadata: async() => ({}) };
          },
        },
      });
    });

    it('does not search the objects of a closed output', async() => {
      const it = new BufferedIterator<RDF.Term>();
      it.destroy();
      await actor.getObjectsPredicateStar(AF, DF.namedNode('s'), predicate, DF.defaultGraph(), context, {}, it, {
        count: 0,
      });
      expect(steps).toHaveLength(0);
    });

    it('stops searching the objects once the output is closed', async() => {
      const it = new BufferedIterator<RDF.Term>();
      await actor.getObjectsPredicateStar(AF, DF.namedNode('s'), predicate, DF.defaultGraph(), context, {}, it, {
        count: 0,
      });
      expect(steps).toHaveLength(1);

      it.destroy();
      steps[0].emit('data', { get: () => DF.namedNode('o') });

      expect(steps[0].destroyed).toBe(true);
      await new Promise(resolve => setImmediate(resolve));
      expect(steps).toHaveLength(1);
    });

    it('does not search the subject and object bindings of a closed output', async() => {
      const it = new BufferedIterator<any>();
      it.destroy();
      await actor.getSubjectAndObjectBindingsPredicateStar(
        DF.variable('s'),
        DF.variable('o'),
        DF.namedNode('s'),
        DF.namedNode('s'),
        predicate,
        DF.defaultGraph(),
        context,
        {},
        {},
        it,
        { count: 0 },
        AF,
        bindingsFactory,
      );
      await new Promise(resolve => setImmediate(resolve));
      expect(steps).toHaveLength(0);
    });

    it('stops searching the subject and object bindings once the output is closed', async() => {
      const it = new BufferedIterator<any>();
      await actor.getSubjectAndObjectBindingsPredicateStar(
        DF.variable('s'),
        DF.variable('o'),
        DF.namedNode('s'),
        DF.namedNode('s'),
        predicate,
        DF.defaultGraph(),
        context,
        {},
        {},
        it,
        { count: 0 },
        AF,
        bindingsFactory,
      );
      await new Promise(resolve => setImmediate(resolve));
      expect(steps).toHaveLength(1);

      it.destroy();
      steps[0].emit('data', { get: () => DF.namedNode('o') });

      expect(steps[0].destroyed).toBe(true);
      await new Promise(resolve => setImmediate(resolve));
      expect(steps).toHaveLength(1);
    });
  });

  describe('getSubjectAndObjectBindingsPredicateStar', () => {
    it('finds the subject and object bindings while reusing steps between subjects', async() => {
      const edges: Record<string, string[]> = { a: [ 'c' ], b: [ 'c' ], c: [ 'd' ], d: [ 'c' ]};
      const mediate = jest.fn(async({ operation }: any) => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator(edges[operation.subject.value]
          .map(value => BF.bindings([[ operation.object, DF.namedNode(value) ]])), { autoStart: false }),
      }));
      const actorEdges: ActorAbstractPath = new (<any> ActorAbstractPath)({
        bus: new Bus({ name: 'bus' }),
        name: 'actor',
        mediatorQueryOperation: { mediate },
      });
      const termHashes = {};
      for (const subject of [ 'a', 'b' ]) {
        const it = new BufferedIterator<any>();
        await actorEdges.getSubjectAndObjectBindingsPredicateStar(
          DF.variable('s'),
          DF.variable('o'),
          DF.namedNode(subject),
          DF.namedNode(subject),
          AF.createLink(DF.namedNode('p')),
          DF.defaultGraph(),
          new ActionContext(),
          termHashes,
          {},
          it,
          { count: 0 },
          AF,
          BF,
        );
        await expect(it).toEqualBindingsStream([ subject, 'c', 'd' ].map(object => BF.bindings([
          [ DF.variable('s'), DF.namedNode(subject) ],
          [ DF.variable('o'), DF.namedNode(object) ],
        ])));
      }
      expect(mediate).toHaveBeenCalledTimes(4);
    });
  });
});
