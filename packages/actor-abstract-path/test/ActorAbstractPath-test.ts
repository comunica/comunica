import { ActionContext, Actor, Bus } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { BufferedIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { termToString } from 'rdf-string';
import { ActorAbstractPath } from '../lib/ActorAbstractPath';

const DF = new DataFactory();
const AF = new AlgebraFactory();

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
      }).toThrow(`Class constructor ActorAbstractPath cannot be invoked without 'new'`);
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
});
