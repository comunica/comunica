import { ActorQueryOperation } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { Bus, ActionContext } from '@comunica/core';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type { Bindings } from '@comunica/utils-bindings-factory';
import { assignOperationSource, getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { QUAD_TERM_NAMES } from 'rdf-terms';
import { ActorQueryOperationPathOneOrMore } from '../lib/ActorQueryOperationPathOneOrMore';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF, {});

describe('ActorQueryOperationPathOneOrMore', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  const factory: AlgebraFactory = new AlgebraFactory();

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorQueryOperation = {
      mediate(arg: any) {
        const vars: RDF.Variable[] = [];
        const distinct: boolean = arg.operation.type === 'distinct';

        if (arg.operation.type === 'union') {
          for (const name of QUAD_TERM_NAMES) {
            if (arg.operation.input[0][name].termType === 'Variable' ||
              arg.operation.input[0][name].termType === 'BlankNode') {
              vars.push(arg.operation.input[0][name]);
            }
            if (arg.operation.input[1][name].termType === 'Variable' ||
              arg.operation.input[1][name].termType === 'BlankNode') {
              vars.push(arg.operation.input[1][name]);
            }
          }
        } else {
          for (const name of QUAD_TERM_NAMES) {
            if (arg.operation.input && (arg.operation.input[name].termType === 'Variable' ||
              arg.operation.input[name].termType === 'BlankNode')) {
              vars.push(arg.operation.input[name]);
            } else if (arg.operation[name] && (arg.operation[name].termType === 'Variable' ||
              arg.operation[name].termType === 'BlankNode')) {
              vars.push(arg.operation[name]);
            }
          }
        }

        const bindings: Bindings[] = [];
        if (vars.length > 0) {
          for (let i = 0; i < 3; ++i) {
            const bind: [RDF.Variable, RDF.Term][] = [];
            for (const [ j, element ] of vars.entries()) {
              bind.push([ element, DF.namedNode(`${1 + i + j}`) ]);
            }
            bindings.push(BF.bindings(bind));
            if (arg.operation.predicate && arg.operation.predicate.type === 'seq') {
              bindings.push(BF.bindings(bind));
            }
          }
        } else {
          bindings.push(BF.bindings());
        }

        return Promise.resolve({
          bindingsStream: new ArrayIterator(distinct ? [ bindings[0] ] : bindings, { autoStart: false }),
          metadata: () => Promise.resolve({
            cardinality: { type: 'estimate', value: distinct ? 1 : 3 },
            variables: vars.map(variable => ({ variable, canBeUndef: false })),
          }),
          operated: arg,
          type: 'bindings',
        });
      },
    };
  });

  describe('The ActorQueryOperationPathOneOrMore module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationPathOneOrMore).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationPathOneOrMore constructor', () => {
      expect(new (<any> ActorQueryOperationPathOneOrMore)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperationPathOneOrMore);
      expect(new (<any> ActorQueryOperationPathOneOrMore)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationPathOneOrMore objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperationPathOneOrMore)();
      }).toThrow(TypeError);
    });
  });

  describe('An ActorQueryOperationPathOneOrMore instance', () => {
    let actor: ActorQueryOperationPathOneOrMore;
    let mediatorMergeBindingsContext: any;
    beforeEach(() => {
      mediatorMergeBindingsContext = {
        mediate: () => ({}),
      };

      actor = new ActorQueryOperationPathOneOrMore({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorMergeBindingsContext,
      });
    });

    it('should test on OneOrMore paths', async() => {
      const op: any = { operation: { type: Algebra.Types.PATH, predicate: { type: Algebra.Types.ONE_OR_MORE_PATH }}};
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should test on different paths', async() => {
      const op: any = { operation: { type: Algebra.Types.PATH, predicate: { type: 'dummy' }}};
      await expect(actor.test(op)).resolves.toFailTest(`This Actor only supports OneOrMorePath Path operations.`);
    });

    it('should mediate with distinct if not yet in context', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createOneOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.variable('x'),
      ), context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 1 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
      ]);
    });

    it('should mediate with distinct if false in context', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createOneOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.variable('x'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: false,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 1 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
      ]);
    });

    it('should support OneOrMore paths (:s :p+ ?o)', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createOneOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.variable('x'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 4 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('3') ]]),
      ]);
    });

    it('should support OneOrMore paths (?s :p+ :o)', async() => {
      const op: any = { operation: factory.createPath(
        DF.variable('x'),
        factory.createOneOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.namedNode('o'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('3') ]]),
      ]);
    });

    it('should support OneOrMore paths (:s :p+ :o)', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createOneOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.namedNode('1'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings(),
      ]);
    });

    it('should support OneOrMore paths (:s :p+ :o) with variable graph', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createZeroOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.namedNode('1'),
        DF.variable('g'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [
          { variable: DF.variable('g'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('g'), DF.namedNode('2') ]]),
      ]);
    });

    it('should support OneOrMore paths (:s :p+ ?o) with variable graph', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createOneOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), <any> {}),
        ),
        DF.variable('o'),
        DF.variable('g'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [
          { variable: DF.variable('o'), canBeUndef: false },
          { variable: DF.variable('g'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('s') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),

        BF.bindings([
          [ DF.variable('o'), DF.namedNode('s') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),

        BF.bindings([
          [ DF.variable('o'), DF.namedNode('s') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
        BF.bindings([
          [ DF.variable('o'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
      ]);
    });

    describe('with the same variable as subject and object', () => {
      let operations: any[];
      let bindings: Bindings[];

      beforeEach(() => {
        operations = [];
        actor = new ActorQueryOperationPathOneOrMore({
          name: 'actor',
          bus,
          mediatorQueryOperation: <any> {
            async mediate(arg: any) {
              operations.push(arg.operation);
              const variables = [ arg.operation.subject, arg.operation.object, arg.operation.graph ]
                .filter(term => term.termType === 'Variable')
                .map(variable => ({ variable, canBeUndef: false }));
              return {
                type: 'bindings',
                bindingsStream: new ArrayIterator(bindings, { autoStart: false }),
                metadata: async() => ({ cardinality: { type: 'estimate', value: bindings.length }, variables }),
              };
            },
          },
          mediatorMergeBindingsContext,
        });
      });

      it('should only keep the subjects that reach themselves (?x :p+ ?x)', async() => {
        bindings = [
          BF.bindings([[ DF.variable('x'), DF.namedNode('1') ], [ DF.variable('b'), DF.namedNode('1') ]]),
          BF.bindings([[ DF.variable('x'), DF.namedNode('1') ], [ DF.variable('b'), DF.namedNode('2') ]]),
          BF.bindings([[ DF.variable('x'), DF.namedNode('2') ], [ DF.variable('b'), DF.namedNode('3') ]]),
          BF.bindings([[ DF.variable('x'), DF.namedNode('3') ], [ DF.variable('b'), DF.namedNode('3') ]]),
        ];
        const predicate = factory.createOneOrMorePath(factory.createLink(DF.namedNode('p')));
        const op: any = { operation: factory.createPath(
          DF.variable('x'),
          predicate,
          DF.variable('x'),
        ), context: new ActionContext({
          [KeysInitQuery.dataFactory.name]: DF,
          [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
        }) };
        const output = getSafeBindings(await actor.run(op, undefined));
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { type: 'estimate', value: 4 },
          variables: [
            { variable: DF.variable('x'), canBeUndef: false },
          ],
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
          BF.bindings([[ DF.variable('x'), DF.namedNode('3') ]]),
        ]);
        expect(operations).toEqual([
          factory.createPath(DF.variable('x'), predicate, DF.variable('b')),
        ]);
      });

      it('should not reuse the graph variable for the object (GRAPH ?b { ?x :p+ ?x })', async() => {
        bindings = [
          BF.bindings([
            [ DF.variable('x'), DF.namedNode('1') ],
            [ DF.variable('bb'), DF.namedNode('1') ],
            [ DF.variable('b'), DF.namedNode('g1') ],
          ]),
          BF.bindings([
            [ DF.variable('x'), DF.namedNode('1') ],
            [ DF.variable('bb'), DF.namedNode('2') ],
            [ DF.variable('b'), DF.namedNode('g2') ],
          ]),
        ];
        const predicate = factory.createOneOrMorePath(factory.createLink(DF.namedNode('p')));
        const op: any = { operation: factory.createPath(
          DF.variable('x'),
          predicate,
          DF.variable('x'),
          DF.variable('b'),
        ), context: new ActionContext({
          [KeysInitQuery.dataFactory.name]: DF,
          [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
        }) };
        const output = getSafeBindings(await actor.run(op, undefined));
        await expect(output.metadata()).resolves.toEqual({
          cardinality: { type: 'estimate', value: 2 },
          variables: [
            { variable: DF.variable('x'), canBeUndef: false },
            { variable: DF.variable('b'), canBeUndef: false },
          ],
        });
        await expect(output.bindingsStream).toEqualBindingsStream([
          BF.bindings([
            [ DF.variable('x'), DF.namedNode('1') ],
            [ DF.variable('b'), DF.namedNode('g1') ],
          ]),
        ]);
        expect(operations).toEqual([
          factory.createPath(DF.variable('x'), predicate, DF.variable('bb'), DF.variable('b')),
        ]);
      });
    });

    it('should support OneOrMore paths with 2 variables', async() => {
      const op: any = { operation: factory.createPath(
        DF.variable('x'),
        factory.createOneOrMorePath(factory.createSeq([
          factory.createLink(DF.namedNode('p')),
          factory.createLink(DF.namedNode('p')),
        ])),
        DF.variable('y'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 1 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('y'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('1') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('3') ],
        ]),
      ]);
    });

    it('should support OneOrMore paths with 2 variables and graph a variable', async() => {
      const op: any = { operation: factory.createPath(
        DF.variable('x'),
        factory.createOneOrMorePath(factory.createSeq([
          factory.createLink(DF.namedNode('p')),
          factory.createLink(DF.namedNode('p')),
        ])),
        DF.variable('y'),
        DF.variable('g'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 1 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('y'), canBeUndef: false },
          { variable: DF.variable('g'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
      ]);
    });

    it.each<[string, RDF.Term, RDF.Term, RDF.Term]>([
      [ ':s :p+ ?o', DF.namedNode('s'), DF.variable('o'), DF.defaultGraph() ],
      [ ':s :p+ ?o in a variable graph', DF.namedNode('s'), DF.variable('o'), DF.variable('g') ],
      [ '?s :p+ ?o', DF.variable('s'), DF.variable('o'), DF.defaultGraph() ],
    ])('should not claim an order for OneOrMore paths (%s)', async(_name, subject, object, graph) => {
      const mediate = mediatorQueryOperation.mediate;
      mediatorQueryOperation.mediate = async(action: any) => {
        const output = await mediate(action);
        return {
          ...output,
          metadata: async() => ({
            ...await output.metadata(),
            termOrder: [{ term: DF.variable('s'), direction: 'asc' }],
            canSeek: true,
          }),
        };
      };
      const operation = factory.createPath(
        subject,
        factory.createOneOrMorePath(assignOperationSource(factory.createLink(DF.namedNode('p')), <any> {})),
        object,
        graph,
      );
      const context = new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      });
      const output = getSafeBindings(await actor.run({ operation, context }, undefined));
      const metadata = await output.metadata();
      expect(metadata.termOrder).toBeUndefined();
      expect(metadata.canSeek).toBeUndefined();
      output.bindingsStream.destroy();
    });

    it('should support triple terms with variables as path endpoints', async() => {
      const tripleTerm = DF.quad(DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('c'));
      jest.spyOn(mediatorQueryOperation, 'mediate').mockImplementation(async() => ({
        type: 'bindings',
        bindingsStream: new ArrayIterator([
          BF.bindings([[ DF.variable('s'), DF.namedNode('1') ], [ DF.variable('tto'), tripleTerm ]]),
          BF.bindings([[ DF.variable('s'), DF.namedNode('2') ], [ DF.variable('tto'), DF.namedNode('3') ]]),
        ], { autoStart: false }),
        metadata: async() => ({
          cardinality: { value: 2 },
          variables: [
            { variable: DF.variable('s'), canBeUndef: false },
            { variable: DF.variable('tto'), canBeUndef: false },
          ],
        }),
      }));
      const predicate = factory.createOneOrMorePath(factory.createLink(DF.namedNode('p')));
      const op: any = { operation: factory.createPath(
        DF.variable('s'),
        predicate,
        DF.quad(DF.variable('x'), DF.namedNode('b'), DF.variable('y')),
      ), context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { value: 2 },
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
      ]);
      expect(mediatorQueryOperation.mediate).toHaveBeenCalledTimes(1);
      expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
        context: expect.any(ActionContext),
        operation: factory.createPath(DF.variable('s'), predicate, DF.variable('tto')),
      });
    });
  });
});
