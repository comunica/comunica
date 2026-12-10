import { ActionContext, Actor, Bus } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { ArrayIterator } from 'asynciterator';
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

    describe('getNestedVariables', () => {
      it('handles a variable', () => {
        expect(ActorAbstractPath.getNestedVariables(DF.variable('a'))).toEqual([ DF.variable('a') ]);
      });

      it('handles a named node', () => {
        expect(ActorAbstractPath.getNestedVariables(DF.namedNode('a'))).toEqual([]);
      });

      it('handles a triple term without variables', () => {
        expect(ActorAbstractPath.getNestedVariables(DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o'))))
          .toEqual([]);
      });

      it('handles a nested triple term with repeated variables', () => {
        expect(ActorAbstractPath.getNestedVariables(DF.quad(
          DF.variable('a'),
          DF.namedNode('p'),
          DF.quad(DF.variable('b'), DF.variable('a'), DF.namedNode('o')),
        ))).toEqual([ DF.variable('a'), DF.variable('b') ]);
      });
    });

    describe('unifyTerm', () => {
      it('binds an unbound variable', () => {
        expect(ActorAbstractPath.unifyTerm(DF.variable('a'), DF.namedNode('1'), BF.bindings()))
          .toEqualBindings(BF.bindings([[ DF.variable('a'), DF.namedNode('1') ]]));
      });

      it('accepts a variable that is bound to the same term', () => {
        const bindings = BF.bindings([[ DF.variable('a'), DF.namedNode('1') ]]);
        expect(ActorAbstractPath.unifyTerm(DF.variable('a'), DF.namedNode('1'), bindings)).toBe(bindings);
      });

      it('rejects a variable that is bound to another term', () => {
        const bindings = BF.bindings([[ DF.variable('a'), DF.namedNode('1') ]]);
        expect(ActorAbstractPath.unifyTerm(DF.variable('a'), DF.namedNode('2'), bindings)).toBeUndefined();
      });

      it('accepts an equal term', () => {
        const bindings = BF.bindings();
        expect(ActorAbstractPath.unifyTerm(DF.namedNode('1'), DF.namedNode('1'), bindings)).toBe(bindings);
      });

      it('rejects a different term', () => {
        expect(ActorAbstractPath.unifyTerm(DF.namedNode('1'), DF.namedNode('2'), BF.bindings())).toBeUndefined();
      });

      it('rejects a triple term pattern for a term that is not a triple term', () => {
        expect(ActorAbstractPath.unifyTerm(
          DF.quad(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
          DF.namedNode('1'),
          BF.bindings(),
        )).toBeUndefined();
      });

      it('binds variables in a triple term pattern', () => {
        expect(ActorAbstractPath.unifyTerm(
          DF.quad(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
          DF.quad(DF.namedNode('1'), DF.namedNode('p'), DF.namedNode('2')),
          BF.bindings(),
        )).toEqualBindings(BF.bindings([
          [ DF.variable('a'), DF.namedNode('1') ],
          [ DF.variable('b'), DF.namedNode('2') ],
        ]));
      });

      it('binds variables in a nested triple term pattern', () => {
        expect(ActorAbstractPath.unifyTerm(
          DF.quad(DF.variable('a'), DF.namedNode('p'), DF.quad(DF.namedNode('1'), DF.variable('b'), DF.variable('c'))),
          DF.quad(
            DF.namedNode('1'),
            DF.namedNode('p'),
            DF.quad(DF.namedNode('1'), DF.namedNode('2'), DF.namedNode('3')),
          ),
          BF.bindings(),
        )).toEqualBindings(BF.bindings([
          [ DF.variable('a'), DF.namedNode('1') ],
          [ DF.variable('b'), DF.namedNode('2') ],
          [ DF.variable('c'), DF.namedNode('3') ],
        ]));
      });

      it('rejects a triple term with a different constant', () => {
        expect(ActorAbstractPath.unifyTerm(
          DF.quad(DF.variable('a'), DF.namedNode('p'), DF.variable('b')),
          DF.quad(DF.namedNode('1'), DF.namedNode('q'), DF.namedNode('2')),
          BF.bindings(),
        )).toBeUndefined();
      });

      it('rejects a triple term with different terms for a repeated variable', () => {
        expect(ActorAbstractPath.unifyTerm(
          DF.quad(DF.variable('a'), DF.namedNode('p'), DF.variable('a')),
          DF.quad(DF.namedNode('1'), DF.namedNode('p'), DF.namedNode('2')),
          BF.bindings(),
        )).toBeUndefined();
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
              cardinality: { value: subResults.length },
              variables: Object.keys(Object.fromEntries(subResults.flat()))
                .map(name => ({ variable: DF.variable(name), canBeUndef: false })),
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
        )).resolves.toBeUndefined();
        expect(mediatorQueryOperation.mediate).not.toHaveBeenCalled();
      });

      it('returns undefined for triple terms without variables', async() => {
        await expect(actorMediated.runOperationTripleTermPatterns(
          AF.createPath(tt1, predicate, tt2),
          context,
          AF,
        )).resolves.toBeUndefined();
        expect(mediatorQueryOperation.mediate).not.toHaveBeenCalled();
      });

      it('handles a triple term with variables as object', async() => {
        subResults = [
          [[ 's', DF.namedNode('1') ], [ 'tt', tt1 ]],
          [[ 's', DF.namedNode('2') ], [ 'tt', DF.namedNode('3') ]],
          [[ 's', DF.namedNode('4') ], [ 'tt', tt2 ]],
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
        ))!;
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
          context,
          operation: AF.createPath(DF.variable('s'), predicate, DF.variable('tt'), DF.namedNode('g')),
        });
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { value: 3 },
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('y'), canBeUndef: false },
          ],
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
          [[ 'tt', tt1 ], [ 'x', DF.namedNode('a') ]],
          [[ 'tt', tt2 ], [ 'x', DF.namedNode('a') ]],
        ];
        const output = (await actorMediated.runOperationTripleTermPatterns(
          AF.createPath(
            DF.quad(DF.variable('x'), DF.namedNode('b'), DF.variable('y')),
            predicate,
            DF.variable('x'),
          ),
          context,
          AF,
        ))!;
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
          context,
          operation: AF.createPath(DF.variable('tt'), predicate, DF.variable('x')),
        });
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { value: 2 },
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

      it('handles triple terms with variables as subject and object without variable name clashes', async() => {
        subResults = [
          [[ 'ttt', tt1 ], [ 'tttt', tt2 ], [ 'tt', DF.namedNode('g') ]],
          [[ 'ttt', tt1 ], [ 'tttt', tt1 ], [ 'tt', DF.namedNode('g') ]],
          [[ 'ttt', DF.namedNode('1') ], [ 'tttt', tt2 ], [ 'tt', DF.namedNode('g') ]],
        ];
        const output = (await actorMediated.runOperationTripleTermPatterns(
          AF.createPath(
            DF.quad(DF.variable('x'), DF.namedNode('b'), DF.variable('y')),
            predicate,
            DF.quad(DF.variable('y'), DF.namedNode('b'), DF.variable('x')),
            DF.variable('tt'),
          ),
          context,
          AF,
        ))!;
        expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
          context,
          operation: AF.createPath(DF.variable('ttt'), predicate, DF.variable('tttt'), DF.variable('tt')),
        });
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { value: 3 },
          variables: [
            { variable: DF.variable('tt'), canBeUndef: false },
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('y'), canBeUndef: false },
          ],
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('tt'), DF.namedNode('g') ],
            [ DF.variable('x'), DF.namedNode('a') ],
            [ DF.variable('y'), DF.namedNode('c') ],
          ]),
        ]);
      });
    });
  });
});
