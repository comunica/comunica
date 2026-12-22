import { ActorQueryOperation } from '@comunica/bus-query-operation';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { Bus, ActionContext } from '@comunica/core';
import type { IQuerySourceWrapper } from '@comunica/types';
import { Algebra, AlgebraFactory } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type { Bindings } from '@comunica/utils-bindings-factory';
import { assignOperationSource, getSafeBindings } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { termToString } from 'rdf-string';
import { QUAD_TERM_NAMES } from 'rdf-terms';
import { ActorQueryOperationPathZeroOrMore } from '../lib/ActorQueryOperationPathZeroOrMore';
import '@comunica/utils-jest';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);
const AF = new AlgebraFactory();

describe('ActorQueryOperationPathZeroOrMore', () => {
  let bus: any;
  let mediatorQueryOperation: any;
  let mediatorMergeBindingsContext: any;
  let source1: IQuerySourceWrapper;
  let source2: IQuerySourceWrapper;
  const factory: AlgebraFactory = new AlgebraFactory();

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorMergeBindingsContext = {
      mediate: () => ({}),
    };

    mediatorQueryOperation = {
      mediate: jest.fn((arg: any) => {
        const vars: RDF.Variable[] = [];
        const distinct: boolean = arg.operation.type === 'distinct';

        if (arg.operation.type === 'nodes') {
          vars.push(arg.operation.variable);
          if (arg.operation.graph.termType === 'Variable') {
            vars.push(arg.operation.graph);
          }
        } else if (arg.operation.type === 'union') {
          if (arg.operation.input[0].type === 'pattern') {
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
            vars.push(arg.operation.input[0].variable);
            if (arg.operation.input[0].graph.termType === 'Variable') {
              vars.push(arg.operation.input[0].graph);
            }
            vars.push(arg.operation.input[1].variable);
            if (arg.operation.input[1].graph.termType === 'Variable') {
              vars.push(arg.operation.input[1].graph);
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
            // Special case for coverage (making sure not every subject gets same objects)
            if (!(arg.operation && termToString(arg.operation.subject) === '5' && i === 2)) {
              bindings.push(BF.bindings(bind));
              if (vars.length > 1) {
                bindings.push(BF.bindings(bind));
              }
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
      }),
    };
    source1 = <any> {};
    source2 = <any> {};
  });

  describe('The ActorQueryOperationPathZeroOrMore module', () => {
    it('should be a function', () => {
      expect(ActorQueryOperationPathZeroOrMore).toBeInstanceOf(Function);
    });

    it('should be a ActorQueryOperationPathZeroOrMore constructor', () => {
      expect(new (<any> ActorQueryOperationPathZeroOrMore)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperationPathZeroOrMore);
      expect(new (<any> ActorQueryOperationPathZeroOrMore)({ name: 'actor', bus, mediatorQueryOperation }))
        .toBeInstanceOf(ActorQueryOperation);
    });

    it('should not be able to create new ActorQueryOperationPathZeroOrMore objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQueryOperationPathZeroOrMore)();
      }).toThrow(TypeError);
    });
  });

  describe('An ActorQueryOperationPathZeroOrMore instance', () => {
    let actor: ActorQueryOperationPathZeroOrMore;

    beforeEach(() => {
      actor = new ActorQueryOperationPathZeroOrMore({
        name: 'actor',
        bus,
        mediatorQueryOperation,
        mediatorMergeBindingsContext,
      });
    });

    it('should test on ZeroOrMore paths', async() => {
      const op: any = {
        operation: { type: Algebra.Types.PATH, predicate: { type: Algebra.Types.ZERO_OR_MORE_PATH }},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await expect(actor.test(op)).resolves.toPassTestVoid();
    });

    it('should test on different paths', async() => {
      const op: any = {
        operation: { type: Algebra.Types.PATH, predicate: { type: 'dummy' }},
        context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }),
      };
      await expect(actor.test(op)).resolves.toFailTest(`This Actor only supports ZeroOrMorePath Path operations.`);
    });

    it('should mediate with distinct if not in context', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createZeroOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.variable('x'),
      ), context: new ActionContext({ [KeysInitQuery.dataFactory.name]: DF }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'estimate', value: 1 }, variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ]});
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
      ]);
    });

    it('should mediate with distinct if false in context', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createZeroOrMorePath(factory.createLink(DF.namedNode('p'))),
        DF.variable('x'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: false,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'estimate', value: 1 }, variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ]});
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
      ]);
    });

    it('should support ZeroOrMore paths (:s :p* ?o)', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createZeroOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
        ),
        DF.variable('x'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'estimate', value: 4 }, variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ]});
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('s') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('3') ]]),
      ]);
    });

    it('should support ZeroOrMore paths (?s :p* :o)', async() => {
      const op: any = { operation: factory.createPath(
        DF.variable('x'),
        factory.createZeroOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
        ),
        DF.namedNode('o'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'estimate', value: 4 }, variables: [
          { variable: DF.variable('x'), canBeUndef: false },
        ]});
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('x'), DF.namedNode('o') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('1') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('2') ]]),
        BF.bindings([[ DF.variable('x'), DF.namedNode('3') ]]),
      ]);
    });

    it('should support ZeroOrMore paths (:s :p* :o)', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createZeroOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
        ),
        DF.namedNode('1'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'estimate', value: 4 }, variables: []});
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings(),
      ]);
    });

    it('should support ZeroOrMore paths (:s :p* :o) with variable graph', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createZeroOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
        ),
        DF.namedNode('1'),
        DF.variable('g'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves
        .toEqual({ cardinality: { type: 'estimate', value: 3 }, variables: [
          { variable: DF.variable('g'), canBeUndef: false },
        ]});
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([[ DF.variable('g'), DF.namedNode('6') ]]),
        BF.bindings([[ DF.variable('g'), DF.namedNode('7') ]]),
        BF.bindings([[ DF.variable('g'), DF.namedNode('8') ]]),
      ]);
    });

    it('should support ZeroOrMore paths (:s :p* ?o) with variable graph', async() => {
      const op: any = { operation: factory.createPath(
        DF.namedNode('s'),
        factory.createZeroOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
        ),
        DF.variable('x'),
        DF.variable('g'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('g'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('s') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('6') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('s') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('7') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('s') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('8') ],
        ]),
      ]);
    });

    it('should support zeroOrMore paths with 2 variables', async() => {
      const op: any = { operation: factory.createPath(
        DF.variable('x'),
        factory.createZeroOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
        ),
        DF.variable('y'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('y'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('1') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('1') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('1') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('2') ],
        ]),
      ]);
    });

    it('should support zeroOrMore paths with 2 variables with variable graph', async() => {
      const op: any = { operation: factory.createPath(
        DF.variable('x'),
        factory.createZeroOrMorePath(
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
        ),
        DF.variable('y'),
        DF.variable('g'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('y'), canBeUndef: false },
          { variable: DF.variable('g'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream).toEqualBindingsStream([
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('1') ],
          [ DF.variable('y'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('2') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('2') ],
          [ DF.variable('y'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('3') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('4') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('4') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('4') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('3') ],
          [ DF.variable('g'), DF.namedNode('4') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('1') ],
          [ DF.variable('g'), DF.namedNode('4') ],
        ]),
        BF.bindings([
          [ DF.variable('x'), DF.namedNode('3') ],
          [ DF.variable('y'), DF.namedNode('2') ],
          [ DF.variable('g'), DF.namedNode('4') ],
        ]),
      ]);
    });

    it('should support zeroOrMore paths with 2 variables with multiple sources on links', async() => {
      const op: any = { operation: factory.createPath(
        DF.variable('x'),
        factory.createZeroOrMorePath(factory.createAlt([
          assignOperationSource(factory.createLink(DF.namedNode('p')), source1),
          assignOperationSource(factory.createLink(DF.namedNode('p')), source2),
        ])),
        DF.variable('y'),
      ), context: new ActionContext({
        [KeysInitQuery.dataFactory.name]: DF,
        [KeysQueryOperation.isPathArbitraryLengthDistinctKey.name]: true,
      }) };
      const output = getSafeBindings(await actor.run(op, undefined));
      await expect(output.metadata()).resolves.toEqual({
        cardinality: { type: 'estimate', value: 3 },
        variables: [
          { variable: DF.variable('x'), canBeUndef: false },
          { variable: DF.variable('y'), canBeUndef: false },
        ],
      });
      await expect(output.bindingsStream.toArray()).resolves.toHaveLength(20);

      expect(mediatorQueryOperation.mediate).toHaveBeenCalledWith({
        context: expect.any(ActionContext),
        operation: AF.createUnion([
          assignOperationSource(AF.createNodes(DF.defaultGraph(), DF.variable('x')), source1),
          assignOperationSource(AF.createNodes(DF.defaultGraph(), DF.variable('x')), source2),
        ]),
      });
    });

    it.each<[string, RDF.Term, RDF.Term, RDF.Term]>([
      [ ':s :p* ?o', DF.namedNode('s'), DF.variable('o'), DF.defaultGraph() ],
      [ ':s :p* ?o in a variable graph', DF.namedNode('s'), DF.variable('o'), DF.variable('g') ],
      [ '?s :p* :o', DF.variable('s'), DF.namedNode('o'), DF.defaultGraph() ],
      [ '?s :p* ?o', DF.variable('s'), DF.variable('o'), DF.defaultGraph() ],
    ])('should not claim an order for ZeroOrMore paths (%s)', async(_name, subject, object, graph) => {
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
        factory.createZeroOrMorePath(assignOperationSource(factory.createLink(DF.namedNode('p')), <any> {})),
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
      const predicate = factory.createZeroOrMorePath(factory.createLink(DF.namedNode('p')));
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
