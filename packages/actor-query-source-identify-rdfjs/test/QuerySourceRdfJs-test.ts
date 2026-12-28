import { Readable } from 'node:stream';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import { Algebra, AlgebraFactory, TypesComunica } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import type * as RDF from '@rdfjs/types';
import arrayifyStream from 'arrayify-stream';
import { ArrayIterator, BufferedIterator } from 'asynciterator';
import { Store } from 'n3';
import { DataFactory } from 'rdf-data-factory';
import { RdfStore } from 'rdf-stores';
import { termsToUniqueKey } from 'rdf-string';
import { QuerySourceRdfJs } from '../lib';
import '@comunica/utils-jest';
import 'jest-rdf';

const DF = new DataFactory();
const AF = new AlgebraFactory();
const BF = new BindingsFactory(DF);

describe('QuerySourceRdfJs', () => {
  let ctx: IActionContext;

  let store: RdfStore | Store;
  let source: QuerySourceRdfJs;
  beforeEach(() => {
    ctx = new ActionContext({});
    store = RdfStore.createDefault(true);
    source = new QuerySourceRdfJs(store, DF, BF);
  });

  describe('getSelectorShape', () => {
    it('should return a selector shape when indexNodes and indexDistinctTerms are false', async() => {
      store = RdfStore.createDefault();
      store.features.indexDistinctTerms = false;
      source = new QuerySourceRdfJs(store, DF, BF);
      await expect(source.getSelectorShape()).resolves.toEqual({
        type: 'operation',
        operation: {
          operationType: 'pattern',
          pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
        },
        variablesOptional: [
          DF.variable('s'),
          DF.variable('p'),
          DF.variable('o'),
        ],
        synchronous: true,
      });
    });

    it('should return a selector shape with batch lookups for sources with getBindingsBatch', async() => {
      store = RdfStore.createDefault();
      store.features.indexDistinctTerms = false;
      Object.assign(store, { getBindingsBatch: () => []});
      source = new QuerySourceRdfJs(store, DF, BF);
      await expect(source.getSelectorShape()).resolves.toEqual(expect.objectContaining({
        type: 'operation',
        synchronous: true,
        batch: true,
      }));
    });

    it('should return a selector shape with encoded terms for sources that produce them', async() => {
      store = RdfStore.createDefault();
      store.features.indexDistinctTerms = false;
      (<any> store.features).encodedTerms = true;
      source = new QuerySourceRdfJs(store, DF, BF);
      await expect(source.getSelectorShape()).resolves.toEqual(expect.objectContaining({
        type: 'operation',
        encodedTerms: true,
      }));
    });

    it('should return a selector shape without synchronous lookups for sources without getBindings', async() => {
      source = new QuerySourceRdfJs(new Store(), DF, BF);
      await expect(source.getSelectorShape()).resolves.toEqual({
        type: 'operation',
        operation: {
          operationType: 'pattern',
          pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
        },
        variablesOptional: [
          DF.variable('s'),
          DF.variable('p'),
          DF.variable('o'),
        ],
      });
    });

    it('should return a selector shape', async() => {
      await expect(source.getSelectorShape()).resolves.toEqual({
        type: 'disjunction',
        children: [
          {
            type: 'operation',
            operation: {
              operationType: 'pattern',
              pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
            },
            variablesOptional: [
              DF.variable('s'),
              DF.variable('p'),
              DF.variable('o'),
            ],
            synchronous: true,
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: TypesComunica.NODES,
            },
          },
          {
            type: 'operation',
            operation: {
              operationType: 'type',
              type: TypesComunica.DISTINCT_TERMS,
            },
          },
        ],
      });
    });
  });

  describe('getSelectorShape for sources that skip to offsets', () => {
    const patternShape = {
      type: 'operation',
      operation: {
        operationType: 'pattern',
        pattern: AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
      },
      variablesOptional: [
        DF.variable('s'),
        DF.variable('p'),
        DF.variable('o'),
      ],
      synchronous: true,
    };

    beforeEach(() => {
      store = RdfStore.createDefault();
      store.features.indexDistinctTerms = false;
      (<any> store.features).offsetLimit = true;
    });

    it('should accept slices of patterns', async() => {
      source = new QuerySourceRdfJs(store, DF, BF);
      await expect(source.getSelectorShape()).resolves.toEqual({
        type: 'disjunction',
        children: [
          patternShape,
          {
            type: 'operation',
            operation: { operationType: 'type', type: Algebra.Types.SLICE },
            children: [ patternShape ],
          },
        ],
      });
    });

    it('should not accept slices without matchBindings', async() => {
      (<any> store).matchBindings = undefined;
      source = new QuerySourceRdfJs(store, DF, BF);
      await expect(source.getSelectorShape()).resolves.toEqual(patternShape);
    });
  });

  describe('getFilterFactor', () => {
    it('should return a filter factor', async() => {
      await expect(source.getFilterFactor()).resolves.toBe(0);
    });
  });

  describe('toString', () => {
    it('should return a string representation', async() => {
      expect(source.toString()).toBe('QuerySourceRdfJs(RdfStore)');
    });
  });

  describe('queryBindings', () => {
    it('should throw when passing non-pattern', async() => {
      expect(() => source.queryBindings(
        AF.createNop(),
        ctx,
      )).toThrow(`Attempted to pass non-pattern operation 'nop' to QuerySourceRdfJs`);
    });

    it('should return triples in the default graph', async() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false, distinctValues: 2 },
          ],
          requestTime: 0,
        });
    });

    it('should not count distinct values for sources that can not count distinct objects cheaply', async() => {
      store = RdfStore.createDefault(true);
      // As a source that can count distinct terms, but does not declare that this is cheap
      store.features.indexDistinctObjectCounts = false;
      const countDistinctTerms = jest.spyOn(store, 'countDistinctTerms');
      source = new QuerySourceRdfJs(store, DF, BF);
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({ s: DF.namedNode('s1'), o: DF.namedNode('o1') }),
        BF.fromRecord({ s: DF.namedNode('s2'), o: DF.namedNode('o2') }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
          ],
          requestTime: 0,
        });
      expect(countDistinctTerms).not.toHaveBeenCalled();
    });

    it('should not count distinct values of a variable that occurs multiple times', async() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('s1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('s')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({ s: DF.namedNode('s1') }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'estimate', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it('should not override metadata if already set', async() => {
      (<any> store).matchBindings = () => {
        const it = new ArrayIterator([], { autoStart: false });
        it.setProperty('metadata', { a: 1 });
        return it;
      };

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({ a: 1 });
    });

    it('should report the order a scan varies over, and forward a seek to it', async() => {
      const sought: [string, string][] = [];
      (<any> store).matchBindings = () => {
        const it: any = new ArrayIterator([
          BF.bindings([[ DF.variable('s'), DF.namedNode('s1') ], [ DF.variable('o'), DF.namedNode('o1') ]]),
        ], { autoStart: false });
        it.resultOrder = [ 'subject', 'object' ];
        it.seekTo = (component: string, term: any) => sought.push([ component, term.value ]);
        return it;
      };

      const data: any = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({
          termOrder: [
            { term: DF.variable('s'), direction: 'asc' },
            { term: DF.variable('o'), direction: 'asc' },
          ],
          canSeek: true,
        });

      // The seek goes to the first component of that order, in the store's own terms.
      data.seek(BF.bindings([[ DF.variable('s'), DF.namedNode('s9') ]]));
      expect(sought).toEqual([[ 'subject', 's9' ]]);

      // A target that binds nothing the scan is ordered on has nothing to skip to.
      data.seek(BF.bindings([[ DF.variable('other'), DF.namedNode('x') ]]));
      expect(sought).toEqual([[ 'subject', 's9' ]]);

      await expect(data).toEqualBindingsStream([
        BF.bindings([[ DF.variable('s'), DF.namedNode('s1') ], [ DF.variable('o'), DF.namedNode('o1') ]]),
      ]);
    });

    it('should stop the reported order at a variable the pattern repeats', async() => {
      (<any> store).matchBindings = () => {
        const it: any = new ArrayIterator([], { autoStart: false });
        it.resultOrder = [ 'subject', 'object' ];
        return it;
      };

      const data: any = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('s')),
        ctx,
      );
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ termOrder: [{ term: DF.variable('s'), direction: 'asc' }], canSeek: false });
      // The scan cannot skip ahead, so neither can the stream.
      expect(data.seek).toBeUndefined();
    });

    it('should report no order when the scan varies over nothing the pattern binds', async() => {
      (<any> store).matchBindings = () => {
        const it: any = new ArrayIterator([], { autoStart: false });
        it.resultOrder = [ 'predicate' ];
        it.seekTo = () => {
          throw new Error('should not be sought');
        };
        return it;
      };

      const data: any = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      const metadata: any = await new Promise(resolve => data.getProperty('metadata', resolve));
      expect(metadata.termOrder).toBeUndefined();
      expect(data.seek).toBeUndefined();
    });

    it('should not expose a seek once something has wrapped the scan', async() => {
      (<any> store).matchBindings = () => {
        const it: any = new ArrayIterator([], { autoStart: false });
        it.resultOrder = [ 'graph', 'subject' ];
        it.seekTo = () => {
          throw new Error('should not be sought');
        };
        return it;
      };

      // A variable graph without union default graph semantics filters the scan.
      const data: any = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.variable('g')),
        ctx,
      );
      const metadata: any = await new Promise(resolve => data.getProperty('metadata', resolve));
      expect(metadata.termOrder).toBeUndefined();
      expect(data.seek).toBeUndefined();
    });

    describe('for patterns with unused variables', () => {
      let calls: any[][];

      // A pattern of which the query does not use the object elsewhere
      function patternWithUnused(names: string[], subject: RDF.Term = DF.variable('s')): Algebra.Pattern {
        const pattern = AF.createPattern(subject, DF.namedNode('p'), DF.variable('o'));
        return { ...pattern, metadata: { unusedVariables: names }};
      }

      beforeEach(() => {
        calls = [];
        (<any> store).matchBindings = (...args: any[]) => {
          calls.push(args);
          const it: any = new ArrayIterator([
            BF.bindings([[ DF.variable('s'), DF.namedNode('s1') ]]),
          ], { autoStart: false });
          it.resultOrder = [ 'subject', 'object' ];
          it.seekTo = () => {};
          return it;
        };
      });

      it('should pass them to sources that support them, and not report them as variables', async() => {
        (<any> store).features.unusedVariables = true;
        const data: any = source.queryBindings(patternWithUnused([ 'o' ]), ctx);
        await expect(data).toEqualBindingsStream([ BF.bindings([[ DF.variable('s'), DF.namedNode('s1') ]]) ]);
        expect(calls[0][5]).toEqual({ unusedVariables: [ DF.variable('o') ]});
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves.toMatchObject({
          variables: [{ variable: DF.variable('s'), canBeUndef: false }],
          // The bindings are not ordered on the object, which they do not bind
          termOrder: [{ term: DF.variable('s'), direction: 'asc' }],
          canSeek: true,
        });
      });

      it('should not report an order that starts at an unused variable', async() => {
        (<any> store).features.unusedVariables = true;
        const data: any = source.queryBindings({
          ...AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
          metadata: { unusedVariables: [ 's' ]},
        }, ctx);
        const metadata: any = await new Promise(resolve => data.getProperty('metadata', resolve));
        expect(metadata.variables.map((entry: any) => entry.variable)).toEqual([ DF.variable('o') ]);
        expect(metadata.termOrder).toBeUndefined();
        expect(data.seek).toBeUndefined();
      });

      it('should not pass them to sources that do not support them', async() => {
        const data: any = source.queryBindings(patternWithUnused([ 'o' ]), ctx);
        await expect(data).toEqualBindingsStream([ BF.bindings([[ DF.variable('s'), DF.namedNode('s1') ]]) ]);
        expect(calls[0]).toHaveLength(5);
        const metadata: any = await new Promise(resolve => data.getProperty('metadata', resolve));
        expect(metadata.variables.map((entry: any) => entry.variable)).toEqual([ DF.variable('s'), DF.variable('o') ]);
      });

      it('should not pass names that are not variables of the pattern', async() => {
        (<any> store).features.unusedVariables = true;
        const data: any = source.queryBindings(patternWithUnused([ 'x', 's' ], DF.namedNode('s1')), ctx);
        await expect(data).toEqualBindingsStream([ BF.bindings([[ DF.variable('s'), DF.namedNode('s1') ]]) ]);
        expect(calls[0]).toHaveLength(5);
      });

      it('should pass them to synchronous lookups of sources that support them', () => {
        (<any> store).features.unusedVariables = true;
        const getBindings = jest.spyOn(<RdfStore> store, 'getBindings');
        source.queryBindingsSynchronous(patternWithUnused([ 'o' ]), ctx);
        expect((<any[]> getBindings.mock.calls[0])[5]).toEqual({ unusedVariables: [ DF.variable('o') ]});
        source.queryBindingsSynchronous(AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')), ctx);
        expect(getBindings.mock.calls[1]).toHaveLength(5);
      });
    });

    it('should return triples in the default graph when matchBindings is unavailable', async() => {
      (<any> store).matchBindings = undefined;
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it('should not override metadata if already set when matchBindings is unavailable', async() => {
      (<any> store).matchBindings = undefined;
      (<any> store).match = () => {
        const it = new ArrayIterator([], { autoStart: false });
        it.setProperty('metadata', { a: 1, cardinality: { type: 'exact', value: 2 }});
        return it;
      };

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          a: 1,
          cardinality: { type: 'exact', value: 2 },
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
          ],
        });
    });

    it('should return triples in a named graph', async() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2'), DF.namedNode('g2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3'), DF.namedNode('g3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.namedNode('g1')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 1 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false, distinctValues: 1 },
          ],
          requestTime: 0,
        });
    });

    it('should return triples in a named graph when matchBindings is unavailable', async() => {
      (<any> store).matchBindings = undefined;
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2'), DF.namedNode('g2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3'), DF.namedNode('g3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.namedNode('g1')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 1 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it('should return quads in named graphs', async() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.variable('g')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
          g: DF.namedNode('g1'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'estimate', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
            { variable: DF.variable('g'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it('should return quads in named graphs when matchBindings is unavailable', async() => {
      (<any> store).matchBindings = undefined;
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.variable('g')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
          g: DF.namedNode('g1'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'estimate', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
            { variable: DF.variable('g'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it('should return triples in named graphs and the default graph with union default graph', async() => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);

      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    // eslint-disable-next-line max-len
    it('should return triples in named graphs and the default graph with union default graph when matchBindings is unavailable', async() => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);

      (<any> store).matchBindings = undefined;
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it.each([
      [ 'with', false ],
      [ 'without', true ],
    ])('should not modify the pattern with union default graph %s matchBindings', async(_, noMatchBindings) => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);
      if (noMatchBindings) {
        (<any> store).matchBindings = undefined;
      }
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));

      const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'));
      const data = source.queryBindings(pattern, ctx);
      await expect(data.toArray()).resolves.toHaveLength(1);
      await new Promise(resolve => data.getProperty('metadata', resolve));
      expect(pattern.graph).toEqual(DF.defaultGraph());
    });

    it('should keep the metadata of the pattern with union default graph', async() => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);
      const setMetadata = jest.spyOn(<any> source, 'setMetadata');
      const pattern = Object.assign(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        { metadata: { key: 'value' }},
      );
      const data = source.queryBindings(pattern, ctx);
      await new Promise(resolve => data.getProperty('metadata', resolve));
      const matched: any = setMetadata.mock.calls[0][1];
      expect(matched).not.toBe(pattern);
      expect(matched.graph).toEqual(DF.variable('__comunica:defaultGraph'));
      expect(matched.metadata).toEqual({ key: 'value' });
    });

    it('should return quads in named graphs and the default graph with union default graph', async() => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);

      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.variable('g')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
          g: DF.namedNode('g1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
          g: DF.defaultGraph(),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
            { variable: DF.variable('g'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    // eslint-disable-next-line max-len
    it('should return quads in named graphs and the default graph with union default graph when matchBindings is unavailable', async() => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);

      (<any> store).matchBindings = undefined;
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.namedNode('g1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.variable('g')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
          g: DF.namedNode('g1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
          g: DF.defaultGraph(),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
            { variable: DF.variable('g'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it('should use countQuads if available', async() => {
      (<any> store).countQuads = () => 123;

      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 123 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false, distinctValues: 2 },
          ],
          requestTime: 0,
        });
    });

    it('should use countQuadsCardinality instead of countQuads if available', async() => {
      const countQuads = jest.fn(() => 123);
      (<any> store).countQuads = countQuads;
      (<any> store).countQuadsCardinality = () => ({ type: 'estimate', value: 5 });
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({ s: DF.namedNode('s1'), o: DF.namedNode('o1') }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'estimate', value: 5 }});
      expect(countQuads).not.toHaveBeenCalled();
    });

    it('should keep exact counts of countQuadsCardinality exact', async() => {
      (<any> store).countQuads = undefined;
      (<any> store).countQuadsCardinality = async() => ({ type: 'exact', value: 1 });
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 1 }});
    });

    it('should not make exact counts of countQuadsCardinality exact for repeated variables', async() => {
      (<any> store).countQuadsCardinality = () => ({ type: 'exact', value: 3 });

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('s')),
        ctx,
      );
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'estimate', value: 3 }});
    });

    it('should fallback to match if countQuads is not available', async() => {
      store = new Store();
      (<any> store).countQuads = undefined;
      source = new QuerySourceRdfJs(store, DF, BF);

      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
          o: DF.namedNode('o1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
          o: DF.namedNode('o2'),
        }),
      ]);
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toEqual({
          cardinality: { type: 'exact', value: 2 },
          state: expect.any(MetadataValidationState),
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('o'), canBeUndef: false },
          ],
          requestTime: 0,
        });
    });

    it('should stop counting with match once the matches are destroyed', async() => {
      const streams: BufferedIterator<RDF.Quad>[] = [];
      source = new QuerySourceRdfJs(<any> {
        match() {
          const stream = new BufferedIterator<RDF.Quad>({ autoStart: false });
          streams.push(stream);
          return stream;
        },
      }, DF, BF);

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      expect(streams).toHaveLength(2);
      data.destroy();
      streams[1].emit('data', DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));

      expect(streams[0].destroyed).toBe(true);
      expect(streams[1].destroyed).toBe(true);
    });

    it('should delegate errors', async() => {
      const it = new Readable();
      it._read = () => {
        it.emit('error', new Error('RdfJsSource error'));
      };
      store = <any> { matchBindings: () => it, match: () => it };
      source = new QuerySourceRdfJs(store, DF, BF);

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(arrayifyStream(data)).rejects.toThrow(new Error('RdfJsSource error'));
    });

    it('should delegate errors of counting once the metadata is requested', async() => {
      store = <any> {
        matchBindings: () => new ArrayIterator([], { autoStart: false }),
        countQuads: async() => {
          throw new Error('Count error');
        },
      };
      source = new QuerySourceRdfJs(store, DF, BF);

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      const error = new Promise(resolve => data.on('error', resolve));
      data.getProperty('metadata');
      await expect(error).resolves.toEqual(new Error('Count error'));
    });

    it('should delegate errors when matchBindings is unavailable', async() => {
      const it = new Readable();
      it._read = () => {
        it.emit('error', new Error('RdfJsSource error'));
      };
      store = <any> { match: () => it };
      source = new QuerySourceRdfJs(store, DF, BF);

      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      await expect(arrayifyStream(data)).rejects.toThrow(new Error('RdfJsSource error'));
    });

    describe('for quoted triples', () => {
      describe('with a store supporting quoted triple filtering', () => {
        beforeEach(() => {
          store = RdfStore.createDefault();
          source = new QuerySourceRdfJs(store, DF, BF);
        });

        it('should run when containing quoted triples', async() => {
          store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
          store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.quad(
            DF.namedNode('sa3'),
            DF.namedNode('pax'),
            DF.namedNode('oa3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.namedNode('ob3'),
          )));

          const data = source.queryBindings(
            AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
            ctx,
          );
          await expect(data).toEqualBindingsStream([
            BF.fromRecord({
              s: DF.namedNode('s1'),
              o: DF.namedNode('o1'),
            }),
            BF.fromRecord({
              s: DF.namedNode('s2'),
              o: DF.namedNode('o2'),
            }),
            BF.fromRecord({
              s: DF.namedNode('s3'),
              o: DF.quad(
                DF.namedNode('sa3'),
                DF.namedNode('pax'),
                DF.namedNode('oa3'),
              ),
            }),
          ]);
          await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
            .toEqual({
              cardinality: { type: 'exact', value: 3 },
              state: expect.any(MetadataValidationState),
              variables: [
                { variable: DF.variable('s'), canBeUndef: false },
                { variable: DF.variable('o'), canBeUndef: false, distinctValues: 3 },
              ],
              requestTime: 0,
            });
        });

        it('should run when containing quoted triples with a quoted pattern (1)', async() => {
          store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
          store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.quad(
            DF.namedNode('sa3'),
            DF.namedNode('pax'),
            DF.namedNode('oa3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.namedNode('ob3'),
          )));

          const data = source.queryBindings(
            AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.quad(
              DF.variable('s1'),
              DF.variable('p1'),
              DF.variable('o1'),
            )),
            ctx,
          );
          await expect(data).toEqualBindingsStream([
            BF.fromRecord({
              s: DF.namedNode('s3'),
              s1: DF.namedNode('sa3'),
              p1: DF.namedNode('pax'),
              o1: DF.namedNode('oa3'),
            }),
          ]);
          await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
            .toEqual({
              cardinality: { type: 'exact', value: 1 },
              state: expect.any(MetadataValidationState),
              variables: [
                { variable: DF.variable('s'), canBeUndef: false },
                { variable: DF.variable('s1'), canBeUndef: false },
                { variable: DF.variable('p1'), canBeUndef: false },
                { variable: DF.variable('o1'), canBeUndef: false },
              ],
              requestTime: 0,
            });
        });

        it('should run when containing quoted triples with a quoted pattern (2)', async() => {
          store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
          store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.quad(
            DF.namedNode('sa3'),
            DF.namedNode('pax'),
            DF.namedNode('oa3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.namedNode('ob3'),
          )));

          const data = source.queryBindings(
            AF.createPattern(DF.variable('s'), DF.variable('p'), DF.quad(
              DF.variable('s1'),
              DF.namedNode('pbx'),
              DF.variable('o1'),
            )),
            ctx,
          );
          await expect(data).toEqualBindingsStream([
            BF.fromRecord({
              s: DF.namedNode('s4'),
              p: DF.namedNode('px'),
              s1: DF.namedNode('sb3'),
              o1: DF.namedNode('ob3'),
            }),
          ]);
          await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
            .toEqual({
              cardinality: { type: 'exact', value: 1 },
              state: expect.any(MetadataValidationState),
              variables: [
                { variable: DF.variable('s'), canBeUndef: false },
                { variable: DF.variable('p'), canBeUndef: false },
                { variable: DF.variable('s1'), canBeUndef: false },
                { variable: DF.variable('o1'), canBeUndef: false },
              ],
              requestTime: 0,
            });
        });

        it('should run when containing quoted triples with a nested quoted pattern', async() => {
          store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
          store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.quad(
            DF.namedNode('sa3'),
            DF.namedNode('pax'),
            DF.namedNode('oa3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.namedNode('ob3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.quad(
              DF.namedNode('sb3'),
              DF.namedNode('pbx'),
              DF.namedNode('ob3'),
            ),
          )));

          const data = source.queryBindings(
            AF.createPattern(DF.variable('s'), DF.variable('p'), DF.quad(
              DF.variable('s1'),
              DF.namedNode('pbx'),
              DF.quad(
                DF.variable('s2'),
                DF.variable('pcx'),
                DF.variable('o2'),
              ),
            )),
            ctx,
          );
          await expect(data).toEqualBindingsStream([
            BF.fromRecord({
              s: DF.namedNode('s4'),
              p: DF.namedNode('px'),
              s1: DF.namedNode('sb3'),
              s2: DF.namedNode('sb3'),
              pcx: DF.namedNode('pbx'),
              o2: DF.namedNode('ob3'),
            }),
          ]);
          await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
            .toEqual({
              cardinality: { type: 'exact', value: 1 },
              state: expect.any(MetadataValidationState),
              variables: [
                { variable: DF.variable('s'), canBeUndef: false },
                { variable: DF.variable('p'), canBeUndef: false },
                { variable: DF.variable('s1'), canBeUndef: false },
                { variable: DF.variable('s2'), canBeUndef: false },
                { variable: DF.variable('pcx'), canBeUndef: false },
                { variable: DF.variable('o2'), canBeUndef: false },
              ],
              requestTime: 0,
            });
        });
      });

      describe('with a store not supporting quoted triple filtering', () => {
        beforeEach(() => {
          store = new Store();
          source = new QuerySourceRdfJs(store, DF, BF);
        });

        it('should run when containing quoted triples', async() => {
          store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
          store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.quad(
            DF.namedNode('sa3'),
            DF.namedNode('pax'),
            DF.namedNode('oa3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.namedNode('ob3'),
          )));

          const data = source.queryBindings(
            AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
            ctx,
          );
          await expect(data).toEqualBindingsStream([
            BF.fromRecord({
              s: DF.namedNode('s1'),
              o: DF.namedNode('o1'),
            }),
            BF.fromRecord({
              s: DF.namedNode('s2'),
              o: DF.namedNode('o2'),
            }),
            BF.fromRecord({
              s: DF.namedNode('s3'),
              o: DF.quad(
                DF.namedNode('sa3'),
                DF.namedNode('pax'),
                DF.namedNode('oa3'),
              ),
            }),
          ]);
          await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
            .toEqual({
              cardinality: { type: 'exact', value: 3 },
              state: expect.any(MetadataValidationState),
              variables: [
                { variable: DF.variable('s'), canBeUndef: false },
                { variable: DF.variable('o'), canBeUndef: false },
              ],
              requestTime: 0,
            });
        });

        it('should run when containing quoted triples with a quoted pattern (1)', async() => {
          store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
          store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.quad(
            DF.namedNode('sa3'),
            DF.namedNode('pax'),
            DF.namedNode('oa3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.namedNode('ob3'),
          )));

          const data = source.queryBindings(
            AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.quad(
              DF.variable('s1'),
              DF.variable('p1'),
              DF.variable('o1'),
            )),
            ctx,
          );
          await expect(data).toEqualBindingsStream([
            BF.fromRecord({
              s: DF.namedNode('s3'),
              s1: DF.namedNode('sa3'),
              p1: DF.namedNode('pax'),
              o1: DF.namedNode('oa3'),
            }),
          ]);
          await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
            .toEqual({
              cardinality: { type: 'estimate', value: 3 },
              state: expect.any(MetadataValidationState),
              variables: [
                { variable: DF.variable('s'), canBeUndef: false },
                { variable: DF.variable('s1'), canBeUndef: false },
                { variable: DF.variable('p1'), canBeUndef: false },
                { variable: DF.variable('o1'), canBeUndef: false },
              ],
              requestTime: 0,
            });
        });

        it('should run when containing quoted triples with a quoted pattern (2)', async() => {
          store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
          store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('px'), DF.namedNode('o3')));
          store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.quad(
            DF.namedNode('sa3'),
            DF.namedNode('pax'),
            DF.namedNode('oa3'),
          )));
          store.addQuad(DF.quad(DF.namedNode('s4'), DF.namedNode('px'), DF.quad(
            DF.namedNode('sb3'),
            DF.namedNode('pbx'),
            DF.namedNode('ob3'),
          )));

          const data = source.queryBindings(
            AF.createPattern(DF.variable('s'), DF.variable('p'), DF.quad(
              DF.variable('s1'),
              DF.namedNode('pbx'),
              DF.variable('o1'),
            )),
            ctx,
          );
          await expect(data).toEqualBindingsStream([
            BF.fromRecord({
              s: DF.namedNode('s4'),
              p: DF.namedNode('px'),
              s1: DF.namedNode('sb3'),
              o1: DF.namedNode('ob3'),
            }),
          ]);
          await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
            .toEqual({
              cardinality: { type: 'estimate', value: 5 },
              state: expect.any(MetadataValidationState),
              variables: [
                { variable: DF.variable('s'), canBeUndef: false },
                { variable: DF.variable('p'), canBeUndef: false },
                { variable: DF.variable('s1'), canBeUndef: false },
                { variable: DF.variable('o1'), canBeUndef: false },
              ],
              requestTime: 0,
            });
        });
      });
    });

    describe('for joins of sources that evaluate basic graph patterns', () => {
      const [ s, o, x ] = [ 's', 'o', 'x' ].map(name => DF.variable(name));
      const [ s1, o1, x1, x2 ] = [ 's1', 'o1', 'x1', 'x2' ].map(name => DF.namedNode(name));
      const [ p, q ] = [ 'p', 'q' ].map(name => DF.namedNode(name));
      let matchBgp: jest.Mock;
      let countBgp: jest.Mock;

      function metadataOf(data: any): Promise<any> {
        return new Promise(resolve => data.getProperty('metadata', resolve));
      }

      beforeEach(() => {
        store.addQuad(DF.quad(s1, p, o1));
        store.addQuad(DF.quad(DF.namedNode('s2'), p, DF.namedNode('o2')));
        store.addQuad(DF.quad(o1, q, x1));
        store.addQuad(DF.quad(o1, q, x2));
        matchBgp = jest.fn(() => new ArrayIterator([[ s1, undefined ]], { autoStart: false }));
        countBgp = jest.fn(async() => 7);
        Object.assign(store, { matchBgp, countBgp });
        (<any> store).features.bgp = true;
        source = new QuerySourceRdfJs(store, DF, BF);
      });

      it('should accept joins in the selector shape', async() => {
        const shape: any = await source.getSelectorShape();
        expect(shape.children).toContainEqual({ type: 'operation', operation: { operationType: 'type', type: 'join' }});
      });

      it('should slice the bindings of joins for sources that skip to offsets', async() => {
        (<any> store).features.offsetLimit = true;
        source = new QuerySourceRdfJs(store, DF, BF);
        matchBgp.mockReturnValue(new ArrayIterator([[ s1, x1 ], [ s1, x2 ], [ o1, x2 ]], { autoStart: false }));
        const join = <Algebra.Join> {
          ...AF.createJoin([ AF.createPattern(s, p, o), AF.createPattern(o, q, x) ], false),
          metadata: { unusedVariables: [ 'o' ]},
        };
        const data = source.queryBindings(AF.createSlice(join, 1, 1), ctx);
        await expect(data).toEqualBindingsStream([ BF.fromRecord({ s: s1, x: x2 }) ]);
        await expect(metadataOf(data)).resolves.toMatchObject({ cardinality: { type: 'estimate', value: 1 }});
      });

      it('should pass nested joins of patterns at once, without the variables only used within them', async() => {
        const patterns = [ AF.createPattern(s, p, o), AF.createPattern(o, q, x) ];
        const join = <Algebra.Join> {
          ...AF.createJoin([ patterns[0], AF.createJoin([ patterns[1] ], false) ], false),
          metadata: { unusedVariables: [ 'o' ]},
        };
        const data = source.queryBindings(join, ctx);
        await expect(data).toEqualBindingsStream([ BF.fromRecord({ s: s1 }) ]);
        expect(matchBgp).toHaveBeenCalledWith(patterns, [ s, x ]);
        expect(countBgp).toHaveBeenCalledWith(patterns, [ s, x ]);
        await expect(metadataOf(data)).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 7 },
          requestTime: 0,
          variables: [{ variable: s, canBeUndef: false }, { variable: x, canBeUndef: false }],
        });
      });

      it('should accept streams and synchronous counts', async() => {
        matchBgp.mockReturnValue(Readable.from([[ s1, o1, x1 ]]));
        countBgp.mockReturnValue(3);
        const data = source.queryBindings(<Algebra.Join> {
          ...AF.createJoin([ AF.createPattern(s, p, o), AF.createPattern(o, q, x) ]),
          metadata: { other: true },
        }, ctx);
        await expect(data).toEqualBindingsStream([ BF.fromRecord({ s: s1, o: o1, x: x1 }) ]);
        expect(matchBgp.mock.calls[0][1]).toEqual([ s, o, x ]);
        await expect(metadataOf(data)).resolves.toMatchObject({ cardinality: { type: 'estimate', value: 3 }});
      });

      it('should estimate an infinite cardinality if the source can not count', async() => {
        Object.assign(store, { countBgp: undefined });
        const data = source.queryBindings(AF.createJoin([ AF.createPattern(s, p, o) ]), ctx);
        await expect(metadataOf(data)).resolves
          .toMatchObject({ cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY }});
      });

      it('should emit errors of counting', async() => {
        matchBgp.mockReturnValue(new BufferedIterator({ autoStart: false }));
        countBgp.mockRejectedValue(new Error('count'));
        const data = source.queryBindings(AF.createJoin([ AF.createPattern(s, p, o) ]), ctx);
        await expect(arrayifyStream(data)).rejects.toThrow('count');
      });

      describe('evaluating patterns separately', () => {
        const join = AF.createJoin([ AF.createPattern(s, p, o), AF.createPattern(o, q, x) ]);
        const expected = [
          BF.fromRecord({ s: s1, o: o1, x: x1 }),
          BF.fromRecord({ s: s1, o: o1, x: x2 }),
        ];

        it('if the source can not evaluate them at once', async() => {
          matchBgp.mockReturnValue(undefined);
          const data = source.queryBindings(join, ctx);
          await expect(data).toEqualBindingsStream(expected);
          await expect(metadataOf(data)).resolves.toEqual({
            state: expect.any(MetadataValidationState),
            // That of the first pattern
            cardinality: { type: 'estimate', value: 2 },
            requestTime: 0,
            variables: [ s, o, x ].map(variable => ({ variable, canBeUndef: false })),
          });
        });

        it('if the source has no matchBgp', async() => {
          Object.assign(store, { matchBgp: undefined });
          await expect(source.queryBindings(join, ctx)).toEqualBindingsStream(expected);
        });

        it('in union default graph mode', async() => {
          ctx = new ActionContext({ [KeysQueryOperation.unionDefaultGraph.name]: true });
          await expect(source.queryBindings(join, ctx)).toEqualBindingsStream(expected);
          expect(matchBgp).not.toHaveBeenCalled();
        });
      });

      it('should evaluate other operations first, and bind the patterns to their solutions', async() => {
        matchBgp.mockImplementation((patterns: Algebra.Pattern[]) =>
          new ArrayIterator(patterns[0].subject.equals(s1) ? [[ o1, x1 ]] : [], { autoStart: false }));
        const data = source.queryBindings(AF.createJoin([
          AF.createPattern(s, p, o),
          AF.createNodes(DF.defaultGraph(), s),
          AF.createPattern(o, q, x),
        ]), ctx);
        await expect(data).toEqualBindingsStream([ BF.fromRecord({ s: s1, o: o1, x: x1 }) ]);
        // Once per node
        expect(matchBgp).toHaveBeenCalledTimes(6);
        expect(matchBgp).toHaveBeenCalledWith([ AF.createPattern(s1, p, o), AF.createPattern(o, q, x) ], [ o, x ]);
        await expect(metadataOf(data)).resolves.toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: 6 },
          requestTime: 0,
          variables: [ s, o, x ].map(variable => ({ variable, canBeUndef: false })),
        });
      });

      it('should bind variables in quoted triples', async() => {
        matchBgp.mockImplementation(() => new ArrayIterator([], { autoStart: false }));
        const data = source.queryBindings(AF.createJoin([
          AF.createNodes(DF.defaultGraph(), s),
          AF.createPattern(x, q, DF.quad(s, p, o)),
        ]), ctx);
        await expect(data).toEqualBindingsStream([]);
        expect(matchBgp).toHaveBeenCalledWith([ AF.createPattern(x, q, DF.quad(s1, p, o)) ], [ x, o ]);
      });

      it('should join operations that are not patterns', async() => {
        const data = source.queryBindings(AF.createJoin([
          AF.createNodes(DF.defaultGraph(), s),
          AF.createNodes(DF.defaultGraph(), s),
        ]), ctx);
        // Bindings with different values of the same variable do not join
        const values = (await arrayifyStream(data)).map(bindings => bindings.get('s')!.value);
        expect(values.sort((a, b) => a.localeCompare(b))).toEqual([ 'o1', 'o2', 's1', 's2', 'x1', 'x2' ]);
        expect(matchBgp).not.toHaveBeenCalled();
      });
    });

    describe('for nodes operations', () => {
      beforeEach(() => {
        store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.defaultGraph()));
        store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o2'), DF.namedNode('g2')));
      });

      it('should return nodes in the default graph', async() => {
        const data = source.queryBindings(
          AF.createNodes(DF.defaultGraph(), DF.variable('x')),
          ctx,
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ x: DF.namedNode('s1') }),
          BF.fromRecord({ x: DF.namedNode('o1') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toEqual({
            cardinality: { type: 'exact', value: 2 },
            state: expect.any(MetadataValidationState),
            variables: [
              { variable: DF.variable('x'), canBeUndef: false },
            ],
            requestTime: 0,
          });
      });

      it('should return nodes in a variable graph', async() => {
        const data = source.queryBindings(
          AF.createNodes(DF.variable('g'), DF.variable('x')),
          ctx,
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ g: DF.defaultGraph(), x: DF.namedNode('s1') }),
          BF.fromRecord({ g: DF.defaultGraph(), x: DF.namedNode('o1') }),
          BF.fromRecord({ g: DF.namedNode('g2'), x: DF.namedNode('s1') }),
          BF.fromRecord({ g: DF.namedNode('g2'), x: DF.namedNode('o2') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toEqual({
            cardinality: { type: 'exact', value: 4 },
            state: expect.any(MetadataValidationState),
            variables: [
              { variable: DF.variable('g'), canBeUndef: false },
              { variable: DF.variable('x'), canBeUndef: false },
            ],
            requestTime: 0,
          });
      });

      it('should return nodes in the default graph when matchNodes returns a plain stream', async() => {
        (<any> store).matchNodes = () => {
          return Readable.from([
            [ DF.defaultGraph(), DF.namedNode('s1') ],
            [ DF.defaultGraph(), DF.namedNode('o1') ],
          ]);
        };
        const data = source.queryBindings(
          AF.createNodes(DF.defaultGraph(), DF.variable('x')),
          ctx,
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ x: DF.namedNode('s1') }),
          BF.fromRecord({ x: DF.namedNode('o1') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toEqual({
            cardinality: { type: 'exact', value: 2 },
            state: expect.any(MetadataValidationState),
            variables: [
              { variable: DF.variable('x'), canBeUndef: false },
            ],
            requestTime: 0,
          });
      });
    });

    describe('for distinctterms operations', () => {
      beforeEach(() => {
        store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1'), DF.defaultGraph()));
        store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o2'), DF.namedNode('g2')));
      });

      it('should return distinct predicates', async() => {
        const data = source.queryBindings(
          AF.createDistinctTerms([ DF.variable('p') ], { p: 'predicate' }),
          ctx,
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ p: DF.namedNode('p') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toEqual({
            cardinality: { type: 'exact', value: 1 },
            state: expect.any(MetadataValidationState),
            variables: [
              { variable: DF.variable('p'), canBeUndef: false },
            ],
            requestTime: 0,
          });
      });

      it('should count only the distinct terms that match the filters', async() => {
        store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('q'), DF.namedNode('o3'), DF.defaultGraph()));
        const data = source.queryBindings(
          AF.createDistinctTerms([ DF.variable('s') ], { s: 'subject' }, {
            predicate: DF.namedNode('q'),
            graph: DF.defaultGraph(),
          }),
          ctx,
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ s: DF.namedNode('s2') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toMatchObject({ cardinality: { type: 'exact', value: 1 }});
      });

      it('should only return named graphs for graph variables', async() => {
        const data = source.queryBindings(
          AF.createDistinctTerms([ DF.variable('s'), DF.variable('g') ], { s: 'subject', g: 'graph' }),
          ctx,
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ s: DF.namedNode('s1'), g: DF.namedNode('g2') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toMatchObject({ cardinality: { type: 'estimate', value: 2 }});
      });

      it('should return all graphs for graph variables with union default graph', async() => {
        const data = source.queryBindings(
          AF.createDistinctTerms([ DF.variable('g') ], { g: 'graph' }),
          ctx.set(KeysQueryOperation.unionDefaultGraph, true),
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ g: DF.defaultGraph() }),
          BF.fromRecord({ g: DF.namedNode('g2') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toMatchObject({ cardinality: { type: 'exact', value: 2 }});
      });

      it('should consider all graphs for the default graph with union default graph', async() => {
        const operation = AF.createDistinctTerms(
          [ DF.variable('o') ],
          { o: 'object' },
          { predicate: DF.namedNode('p'), graph: DF.defaultGraph() },
        );
        await expect(source.queryBindings(operation, ctx)).toEqualBindingsStream([
          BF.fromRecord({ o: DF.namedNode('o1') }),
        ]);
        await expect(source.queryBindings(operation, ctx.set(KeysQueryOperation.unionDefaultGraph, true)))
          .toEqualBindingsStream([
            BF.fromRecord({ o: DF.namedNode('o1') }),
            BF.fromRecord({ o: DF.namedNode('o2') }),
          ]);
      });

      it('should return distinct predicates when matchDistinctTerms returns a plain stream', async() => {
        (<any> store).matchDistinctTerms = () => {
          return Readable.from([
            [ DF.namedNode('p') ],
          ]);
        };
        const data = source.queryBindings(
          AF.createDistinctTerms([ DF.variable('p') ], { p: 'predicate' }),
          ctx,
        );
        await expect(data).toEqualBindingsStream([
          BF.fromRecord({ p: DF.namedNode('p') }),
        ]);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toEqual({
            cardinality: { type: 'exact', value: 1 },
            state: expect.any(MetadataValidationState),
            variables: [
              { variable: DF.variable('p'), canBeUndef: false },
            ],
            requestTime: 0,
          });
      });
    });
  });

  describe('queryBindings for slices', () => {
    let matchBindings: jest.Mock;
    let resultOrder: string[] | undefined;

    function sliceSource(offsetLimit: boolean): void {
      const rdfStore = <RdfStore> store;
      (<any> rdfStore.features).offsetLimit = offsetLimit;
      const original = rdfStore.matchBindings.bind(rdfStore);
      matchBindings = jest.fn((...args: any[]) => {
        const options = args[5];
        let it: any = original(args[0], args[1], args[2], args[3], args[4]);
        if (options) {
          it = it.transform({ offset: options.offset, limit: options.limit ?? Number.POSITIVE_INFINITY });
        }
        for (const variable of options?.unusedVariables ?? []) {
          it = it.map((binding: RDF.Bindings) => binding.delete(variable));
        }
        if (resultOrder) {
          it.resultOrder = resultOrder;
          it.seekTo = () => {
            throw new Error('should not be sought');
          };
        }
        return it;
      });
      (<any> store).matchBindings = matchBindings;
      source = new QuerySourceRdfJs(store, DF, BF);
    }

    function bindings(...indexes: number[]): RDF.Bindings[] {
      return indexes.map(i => BF.fromRecord({ s: DF.namedNode(`s${i}`), o: DF.namedNode(`o${i}`) }));
    }

    const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'));
    const graphPattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'), DF.variable('g'));

    beforeEach(() => {
      resultOrder = undefined;
      for (let i = 1; i <= 5; i++) {
        store.addQuad(DF.quad(DF.namedNode(`s${i}`), DF.namedNode('p'), DF.namedNode(`o${i}`)));
      }
      store.addQuad(DF.quad(DF.namedNode('s6'), DF.namedNode('p'), DF.namedNode('o6'), DF.namedNode('g')));
      store.addQuad(DF.quad(DF.namedNode('s7'), DF.namedNode('p'), DF.namedNode('o7'), DF.namedNode('g')));
    });

    it('should pass the offset and limit to the source', async() => {
      sliceSource(true);
      const data = source.queryBindings(AF.createSlice(pattern, 1, 2), ctx);
      await expect(data).toEqualBindingsStream(bindings(2, 3));
      expect(matchBindings.mock.calls[0][5]).toStrictEqual({ offset: 1, limit: 2 });
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves.toEqual({
        cardinality: { type: 'exact', value: 2 },
        state: expect.any(MetadataValidationState),
        variables: [
          { variable: DF.variable('s'), canBeUndef: false },
          { variable: DF.variable('o'), canBeUndef: false, distinctValues: 2 },
        ],
        requestTime: 0,
      });
    });

    it('should pass only the offset to the source for slices without a length', async() => {
      sliceSource(true);
      const data = source.queryBindings(AF.createSlice(pattern, 3), ctx);
      await expect(data).toEqualBindingsStream(bindings(4, 5));
      expect(matchBindings.mock.calls[0][5]).toStrictEqual({ offset: 3 });
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 2 }});
    });

    it('should pass the offset and limit together with unused variables to the source', async() => {
      sliceSource(true);
      (<any> store).features.unusedVariables = true;
      const withUnused = { ...pattern, metadata: { unusedVariables: [ 'o' ]}};
      const data = source.queryBindings(AF.createSlice(withUnused, 1, 2), ctx);
      await expect(data).toEqualBindingsStream([ 2, 3 ].map(i => BF.fromRecord({ s: DF.namedNode(`s${i}`) })));
      expect(matchBindings.mock.calls[0][5])
        .toStrictEqual({ unusedVariables: [ DF.variable('o') ], offset: 1, limit: 2 });
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves.toMatchObject({
        cardinality: { type: 'exact', value: 2 },
        variables: [{ variable: DF.variable('s'), canBeUndef: false }],
      });
    });

    it('should not report an order for bindings that the source slices', async() => {
      resultOrder = [ 'subject', 'object' ];
      sliceSource(true);
      const data: any = source.queryBindings(AF.createSlice(pattern, 1, 2), ctx);
      const metadata: any = await new Promise(resolve => data.getProperty('metadata', resolve));
      expect(metadata.termOrder).toBeUndefined();
      expect(metadata.canSeek).toBeUndefined();
      expect(data.seek).toBeUndefined();
      await expect(data).toEqualBindingsStream(bindings(2, 3));
    });

    it('should slice the bindings itself for graph variables that are filtered', async() => {
      sliceSource(true);
      const data = source.queryBindings(
        AF.createSlice(graphPattern, 1, 5),
        ctx,
      );
      await expect(data).toEqualBindingsStream([
        BF.fromRecord({ s: DF.namedNode('s7'), o: DF.namedNode('o7'), g: DF.namedNode('g') }),
      ]);
      expect(matchBindings.mock.calls[0]).toHaveLength(5);
      // The count of the source includes the default graph, which is filtered out afterwards
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'estimate', value: 5 }});
    });

    it('should pass the offset and limit to the source for graph variables with union default graph', async() => {
      sliceSource(true);
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);
      const data = source.queryBindings(
        AF.createSlice(graphPattern, 5, 10),
        ctx,
      );
      await expect(arrayifyStream(data)).resolves.toHaveLength(2);
      expect(matchBindings.mock.calls[0][5]).toStrictEqual({ offset: 5, limit: 10 });
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 2 }});
    });

    it('should throw for slices if the source does not skip to offsets', () => {
      sliceSource(false);
      expect(() => source.queryBindings(AF.createSlice(pattern, 1, 2), ctx))
        .toThrow('Attempted to pass slice operation to QuerySourceRdfJs without offsetLimit support');
      expect(matchBindings).not.toHaveBeenCalled();
    });

    it('should throw for slices if the source has no matchBindings', () => {
      (<any> store).features.offsetLimit = true;
      (<any> store).matchBindings = undefined;
      source = new QuerySourceRdfJs(store, DF, BF);
      expect(() => source.queryBindings(AF.createSlice(pattern, 4), ctx))
        .toThrow('Attempted to pass slice operation to QuerySourceRdfJs without offsetLimit support');
    });

    it('should slice the bindings of other operations', async() => {
      sliceSource(true);
      const data = source.queryBindings(AF.createSlice(AF.createSlice(pattern, 1, 3), 1, 5), ctx);
      await expect(data).toEqualBindingsStream(bindings(3, 4));
      expect(matchBindings.mock.calls[0][5]).toStrictEqual({ offset: 1, limit: 3 });
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 2 }});
    });

    it('should slice the bindings of other operations without a length', async() => {
      sliceSource(true);
      const data = source.queryBindings(AF.createSlice(AF.createSlice(pattern, 1, 3), 1), ctx);
      await expect(data).toEqualBindingsStream(bindings(3, 4));
      await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 2 }});
    });
  });

  describe('sliceCount', () => {
    it('should count the items after the offset', () => {
      expect(QuerySourceRdfJs.sliceCount(10, AF.createSlice(AF.createNop(), 3))).toBe(7);
      expect(QuerySourceRdfJs.sliceCount(10, AF.createSlice(AF.createNop(), 30))).toBe(0);
    });

    it('should count at most the length', () => {
      expect(QuerySourceRdfJs.sliceCount(10, AF.createSlice(AF.createNop(), 3, 5))).toBe(5);
      expect(QuerySourceRdfJs.sliceCount(10, AF.createSlice(AF.createNop(), 8, 5))).toBe(2);
    });
  });

  describe('canContainBlankNodes', () => {
    it('should be true for sources that do not track blank nodes', () => {
      expect(new QuerySourceRdfJs(new Store(), DF, BF).canContainBlankNodes()).toBe(true);
    });

    it('should be true for sources that have blank nodes', () => {
      store.addQuad(DF.quad(DF.blankNode('b'), DF.namedNode('p'), DF.namedNode('o')));
      expect(source.canContainBlankNodes()).toBe(true);
    });

    it('should be false for sources that have no blank nodes', () => {
      store.addQuad(DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')));
      expect(source.canContainBlankNodes()).toBe(false);
    });
  });

  describe('queryBindingsSynchronous', () => {
    beforeEach(() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o2'), DF.namedNode('g')));
    });

    it('should return the bindings of the default graph', () => {
      expect(source.queryBindingsSynchronous(
        AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      )).toEqualBindingsArray([
        BF.bindings([[ DF.variable('o'), DF.namedNode('o1') ]]),
      ]);
    });

    it('should return the bindings of all graphs in union default graph mode', () => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);
      expect(source.queryBindingsSynchronous(
        AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      )).toEqualBindingsArray([
        BF.bindings([[ DF.variable('o'), DF.namedNode('o1') ]]),
        BF.bindings([[ DF.variable('o'), DF.namedNode('o2') ]]),
      ]);
    });

    it('should only bind graph variables to named graphs', () => {
      expect(source.queryBindingsSynchronous(
        AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o'), DF.variable('g')),
        ctx,
      )).toEqualBindingsArray([
        BF.bindings([[ DF.variable('o'), DF.namedNode('o2') ], [ DF.variable('g'), DF.namedNode('g') ]]),
      ]);
    });

    it('should bind graph variables to all graphs in union default graph mode', () => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);
      expect(source.queryBindingsSynchronous(
        AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o'), DF.variable('g')),
        ctx,
      )).toHaveLength(2);
    });

    it('should not handle quoted triples', () => {
      for (const term of [ 'subject', 'object', 'graph' ]) {
        const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'));
        (<any> pattern)[term] = DF.quad(DF.variable('a'), DF.namedNode('b'), DF.variable('c'));
        expect(source.queryBindingsSynchronous(pattern, ctx)).toBeUndefined();
      }
    });

    it('should not handle operations other than patterns', () => {
      expect(source.queryBindingsSynchronous(AF.createJoin([
        AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o')),
      ]), ctx)).toBeUndefined();
    });

    it('should not handle sources without synchronous lookups', () => {
      source = new QuerySourceRdfJs(new Store(), DF, BF);
      expect(source.queryBindingsSynchronous(
        AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      )).toBeUndefined();
    });
  });

  describe('queryBindingsBatch', () => {
    let getBindingsBatch: jest.Mock;

    beforeEach(() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o2'), DF.namedNode('g')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o3')));
      getBindingsBatch = jest.fn((bindingsFactory: any, patterns: RDF.Term[][], ...options: any[]) => patterns
        .map(([ subject, predicate, object, graph ]) => (<any> store)
          .getBindings(bindingsFactory, subject, predicate, object, graph, ...options)));
      (<any> store).getBindingsBatch = getBindingsBatch;
    });

    const lookups = (graph: RDF.Term = DF.defaultGraph()): Algebra.Pattern[] => [ 's1', 's2' ]
      .map(subject => AF.createPattern(DF.namedNode(subject), DF.namedNode('p'), DF.variable('o'), graph));

    it('should return the bindings of each pattern', () => {
      expect(source.queryBindingsBatch(lookups(), ctx)).toEqual([
        [ BF.bindings([[ DF.variable('o'), DF.namedNode('o1') ]]) ],
        [ BF.bindings([[ DF.variable('o'), DF.namedNode('o3') ]]) ],
      ]);
      expect(getBindingsBatch).toHaveBeenCalledTimes(1);
    });

    it('should return the bindings of each pattern once the source has loaded them', async() => {
      const batch = getBindingsBatch.getMockImplementation()!;
      getBindingsBatch.mockImplementation(async(...args: any[]) => batch(...args));
      await expect(source.queryBindingsBatch(lookups(), ctx)).resolves.toEqual([
        [ BF.bindings([[ DF.variable('o'), DF.namedNode('o1') ]]) ],
        [ BF.bindings([[ DF.variable('o'), DF.namedNode('o3') ]]) ],
      ]);
    });

    it('should only bind graph variables to named graphs', () => {
      const results = <any[][]> source.queryBindingsBatch(lookups(DF.variable('g')), ctx);
      expect(results[0]).toEqualBindingsArray([
        BF.bindings([[ DF.variable('o'), DF.namedNode('o2') ], [ DF.variable('g'), DF.namedNode('g') ]]),
      ]);
      expect(results[1]).toEqual([]);
    });

    it('should return the bindings of all graphs in union default graph mode', () => {
      ctx = ctx.set(KeysQueryOperation.unionDefaultGraph, true);
      const results = source.queryBindingsBatch(lookups(), ctx);
      expect((<any> results)[0]).toHaveLength(2);
      expect((<any> results)[0][1]).toEqual(BF.bindings([[ DF.variable('o'), DF.namedNode('o2') ]]));
    });

    it('should pass the unused variables of the patterns to sources that support them', () => {
      (<any> store).features.unusedVariables = true;
      const patterns = lookups().map(pattern => Object.assign(pattern, { metadata: { unusedVariables: [ 'o' ]}}));
      expect(Array.isArray(source.queryBindingsBatch(patterns, ctx))).toBe(true);
      expect(getBindingsBatch.mock.calls[0][2]).toEqual({ unusedVariables: [ DF.variable('o') ]});
    });

    it('should not handle patterns with different unused variables', () => {
      (<any> store).features.unusedVariables = true;
      const [ first, second ] = lookups();
      Object.assign(first, { metadata: { unusedVariables: [ 'o' ]}});
      expect(source.queryBindingsBatch([ first, second ], ctx)).toBeUndefined();
      const other = Object.assign(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.namedNode('o3')),
        { metadata: { unusedVariables: [ 's' ]}},
      );
      expect(source.queryBindingsBatch([ first, other ], ctx)).toBeUndefined();
      expect(getBindingsBatch).not.toHaveBeenCalled();
    });

    it('should return no bindings for no patterns', () => {
      expect(source.queryBindingsBatch([], ctx)).toEqual([]);
      expect(getBindingsBatch).not.toHaveBeenCalled();
    });

    it('should not handle operations other than patterns, or quoted triples', () => {
      expect(source.queryBindingsBatch([ AF.createJoin(lookups()) ], ctx)).toBeUndefined();
      const pattern = lookups()[0];
      (<any> pattern).object = DF.quad(DF.variable('a'), DF.namedNode('b'), DF.variable('c'));
      expect(source.queryBindingsBatch([ pattern ], ctx)).toBeUndefined();
      expect(getBindingsBatch).not.toHaveBeenCalled();
    });

    it('should not handle sources without batches', () => {
      delete (<any> store).getBindingsBatch;
      expect(source.queryBindingsBatch(lookups(), ctx)).toBeUndefined();
    });
  });

  describe('encoded terms', () => {
    const pattern = AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o'));
    const options = { encodedTerms: true };
    let rdfStore: RdfStore;
    let matchBindings: jest.SpyInstance;
    let getBindings: jest.SpyInstance;

    beforeEach(() => {
      rdfStore = <RdfStore> store;
      rdfStore.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      (<any> rdfStore.features).encodedTerms = true;
      matchBindings = jest.spyOn(rdfStore, 'matchBindings');
      getBindings = jest.spyOn(<any> rdfStore, 'getBindings');
      Object.assign(rdfStore, {
        getBindingsBatch: jest.fn((bindingsFactory: any, patterns: RDF.Term[][], ...rest: any[]) =>
          patterns.map(terms => (<any> rdfStore).getBindings(bindingsFactory, ...terms, ...rest))),
      });
    });

    it('should be requested from sources that support them', async() => {
      await expect(source.queryBindings(pattern, ctx, options)).toEqualBindingsStream([
        BF.bindings([[ DF.variable('o'), DF.namedNode('o1') ]]),
      ]);
      expect(matchBindings.mock.calls[0][5]).toEqual(options);
      expect(source.queryBindingsSynchronous(pattern, ctx, options)).toHaveLength(1);
      expect(getBindings.mock.calls[0][5]).toEqual(options);
      expect(source.queryBindingsBatch([ pattern ], ctx, options)).toHaveLength(1);
      expect((<any> rdfStore).getBindingsBatch.mock.calls[0][2]).toEqual(options);
    });

    it('should be requested together with slices', async() => {
      (<any> rdfStore.features).offsetLimit = true;
      source = new QuerySourceRdfJs(store, DF, BF);
      source.queryBindings(AF.createSlice(pattern, 1, 2), ctx, options);
      expect(matchBindings.mock.calls[0][5]).toEqual({ offset: 1, limit: 2, encodedTerms: true });
    });

    it('should not be requested if not asked for', () => {
      source.queryBindings(pattern, ctx);
      expect(matchBindings.mock.calls[0]).toHaveLength(5);
      source.queryBindingsSynchronous(pattern, ctx);
      expect(getBindings.mock.calls[0]).toHaveLength(5);
    });

    it('should not be requested from sources that do not support them', () => {
      (<any> rdfStore.features).encodedTerms = false;
      source.queryBindings(pattern, ctx, options);
      expect(matchBindings.mock.calls[0]).toHaveLength(5);
      source = new QuerySourceRdfJs(new Store(), DF, BF);
      expect((<any> source).encodedTerms(options)).toBe(false);
    });

    it('should be requested from sources with lazy terms', () => {
      source.queryBindings(pattern, ctx);
      expect(matchBindings.mock.calls[0]).toHaveLength(5);
      (<any> rdfStore.features).lazyTerms = true;
      source.queryBindings(pattern, ctx);
      expect(matchBindings.mock.calls[1][5]).toEqual(options);
    });

    it('should be decoded by sources that decode them', async() => {
      const terms = [ DF.namedNode('a') ];
      expect(source.decodeTerms(terms)).toBeUndefined();
      expect(source.isEncodedTerm(terms[0])).toBe(false);
      const decodeTerms = jest.fn(async() => {});
      const isEncodedTerm = jest.fn(() => true);
      Object.assign(rdfStore, { decodeTerms, isEncodedTerm });
      await expect(source.decodeTerms(terms)).resolves.toBeUndefined();
      expect(decodeTerms).toHaveBeenCalledWith(terms);
      expect(source.isEncodedTerm(terms[0])).toBe(true);
      Object.assign(rdfStore, { isEncodedTerm: undefined });
      expect(source.isEncodedTerm(terms[0])).toBe(false);
    });

    it('should report the order of scans in the encoding of the source', async() => {
      const scope = {};
      const compare = (): number => 0;
      (<any> store).matchBindings = () => {
        const it: any = new ArrayIterator([], { autoStart: false });
        it.resultOrder = [ 'subject', 'object' ];
        it.resultOrderComparator = { scope, compare };
        return it;
      };
      const data = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o')),
        ctx,
      );
      const metadata: any = await new Promise(resolve => data.getProperty('metadata', resolve));
      expect(metadata).toMatchObject({
        idOrder: {
          scope,
          compare,
          order: [
            { term: DF.variable('s'), direction: 'asc' },
            { term: DF.variable('o'), direction: 'asc' },
          ],
        },
        canSeek: false,
      });
      expect(metadata.termOrder).toBeUndefined();
      await expect(data).toEqualBindingsStream([]);
    });
  });

  describe('cardinality caching', () => {
    const pattern = AF.createPattern(DF.variable('s'), DF.namedNode('p'), DF.variable('o'));

    async function cardinalityOf(data: any): Promise<number> {
      const metadata: any = await new Promise(resolve => data.getProperty('metadata', resolve));
      return metadata.cardinality.value;
    }

    beforeEach(() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.namedNode('o2')));
    });

    it('should not count the same pattern twice within one query execution', async() => {
      const countQuads = jest.spyOn(<any> store, 'countQuads');
      const scoped = new ActionContext({ [KeysInitQuery.queryExecutionScope.name]: {}});

      await expect(cardinalityOf(source.queryBindings(pattern, scoped))).resolves.toBe(2);
      await expect(cardinalityOf(source.queryBindings(pattern, scoped))).resolves.toBe(2);

      expect(countQuads).toHaveBeenCalledTimes(1);
    });

    it('should keep whether cached counts are estimates', async() => {
      const countQuadsCardinality = jest.fn(() => ({ type: 'estimate', value: 7 }));
      (<any> store).countQuadsCardinality = countQuadsCardinality;
      const scoped = new ActionContext({ [KeysInitQuery.queryExecutionScope.name]: {}});

      for (let i = 0; i < 2; i++) {
        const data = source.queryBindings(pattern, scoped);
        await expect(new Promise(resolve => data.getProperty('metadata', resolve))).resolves
          .toMatchObject({ cardinality: { type: 'estimate', value: 7 }});
      }
      expect(countQuadsCardinality).toHaveBeenCalledTimes(1);
    });

    it('should not reuse counts across query executions', async() => {
      const countQuads = jest.spyOn(<any> store, 'countQuads');

      await expect(cardinalityOf(source.queryBindings(
        pattern,
        new ActionContext({ [KeysInitQuery.queryExecutionScope.name]: {}}),
      ))).resolves.toBe(2);
      store.addQuad(DF.quad(DF.namedNode('s3'), DF.namedNode('p'), DF.namedNode('o3')));
      await expect(cardinalityOf(source.queryBindings(
        pattern,
        new ActionContext({ [KeysInitQuery.queryExecutionScope.name]: {}}),
      ))).resolves.toBe(3);

      expect(countQuads).toHaveBeenCalledTimes(2);
    });

    it('should not cache without a query execution scope in the context', async() => {
      const countQuads = jest.spyOn(<any> store, 'countQuads');

      await expect(cardinalityOf(source.queryBindings(pattern, ctx))).resolves.toBe(2);
      await expect(cardinalityOf(source.queryBindings(pattern, ctx))).resolves.toBe(2);

      expect(countQuads).toHaveBeenCalledTimes(2);
    });

    it('should only count once the metadata is requested', async() => {
      const countQuads = jest.spyOn(<any> store, 'countQuads');
      const data = source.queryBindings(pattern, ctx);
      expect(data.getProperty('other')).toBeUndefined();
      expect(countQuads).not.toHaveBeenCalled();

      await expect(cardinalityOf(data)).resolves.toBe(2);
      await expect(cardinalityOf(data)).resolves.toBe(2);
      await expect(data.toArray()).resolves.toHaveLength(2);

      expect(countQuads).toHaveBeenCalledTimes(1);
    });

    it('should not cache patterns that are cheap to count', async() => {
      const countQuads = jest.spyOn(<any> store, 'countQuads');
      const scoped = new ActionContext({ [KeysInitQuery.queryExecutionScope.name]: {}});
      const bound = AF.createPattern(DF.namedNode('s1'), DF.namedNode('p'), DF.variable('o'));

      await expect(cardinalityOf(source.queryBindings(bound, scoped))).resolves.toBe(1);
      await expect(cardinalityOf(source.queryBindings(bound, scoped))).resolves.toBe(1);

      expect(countQuads).toHaveBeenCalledTimes(2);
    });
  });

  describe('isCardinalityCacheable', () => {
    it('should be true for patterns with at least two wildcards', () => {
      expect(QuerySourceRdfJs.isCardinalityCacheable(undefined, DF.namedNode('p'), undefined, DF.defaultGraph()))
        .toBe(true);
      expect(QuerySourceRdfJs.isCardinalityCacheable(undefined, undefined, undefined, undefined)).toBe(true);
    });

    it('should be false for patterns with at most one wildcard', () => {
      expect(QuerySourceRdfJs.isCardinalityCacheable(DF.namedNode('s'), DF.namedNode('p'), undefined, DF
        .defaultGraph())).toBe(false);
      expect(QuerySourceRdfJs.isCardinalityCacheable(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o'), DF
        .defaultGraph())).toBe(false);
    });
  });

  describe('getCardinalityCacheKey', () => {
    it('should create the unique key of the terms', () => {
      const terms = [ DF.namedNode('a'), undefined, DF.literal('a', 'en') ];
      expect(QuerySourceRdfJs.getCardinalityCacheKey(...terms)).toBe(termsToUniqueKey(terms));
    });

    it('should not produce a key for patterns containing quoted triples', () => {
      expect(QuerySourceRdfJs.getCardinalityCacheKey(
        DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o')),
      )).toBeUndefined();
    });
  });

  describe('queryQuads', () => {
    it('should forward patterns to match calls', async() => {
      store.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')));
      store.addQuad(DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o1')));
      await expect(source.queryQuads(AF.createPattern(
        DF.variable('s'),
        DF.namedNode('p1'),
        DF.variable('p'),
      ), ctx).toArray()).resolves.toEqualRdfQuadArray([
        DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')),
      ]);
    });

    it('should throw on random operations', () => {
      expect(() => source.queryQuads(AF.createNop(), ctx))
        .toThrow(`queryQuads is not implemented in QuerySourceRdfJs`);
    });
  });

  describe('queryBoolean', () => {
    it('should throw', () => {
      expect(() => source.queryBoolean(<any> undefined, ctx))
        .toThrow(`queryBoolean is not implemented in QuerySourceRdfJs`);
    });
  });

  describe('queryVoid', () => {
    it('should throw', () => {
      expect(() => source.queryVoid(<any> undefined, ctx))
        .toThrow(`queryVoid is not implemented in QuerySourceRdfJs`);
    });
  });
});
