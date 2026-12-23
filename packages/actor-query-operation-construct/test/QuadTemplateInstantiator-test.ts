import { BindingsFactory } from '@comunica/utils-bindings-factory';
import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import { QuadTemplateInstantiator } from '../lib/QuadTemplateInstantiator';

const DF = new DataFactory();
const BF = new BindingsFactory(DF);

describe('QuadTemplateInstantiator', () => {
  let dataFactory: DataFactory;
  beforeEach(() => {
    dataFactory = new DataFactory({ blankNodePrefix: 'fresh_' });
  });

  function instantiate(template: RDF.BaseQuad[], bindings: RDF.Bindings = BF.bindings()): RDF.Quad[] {
    return new QuadTemplateInstantiator(dataFactory, template).instantiate(<any> bindings);
  }

  describe('#instantiateStream', () => {
    it('should instantiate the template for each bindings', async() => {
      const instantiator = new QuadTemplateInstantiator(dataFactory, [
        DF.quad(DF.variable('a'), DF.namedNode('p1'), DF.namedNode('o1')),
        DF.quad(DF.blankNode('bnode'), DF.variable('b'), DF.blankNode('bnode')),
        DF.quad(DF.blankNode('bnode'), DF.variable('a'), DF.variable('b')),
      ]);
      await expect(instantiator.instantiateStream(new ArrayIterator<any>([
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('a1') ],
          [ DF.variable('b'), DF.namedNode('b1') ],
        ]),
        BF.bindings([
          [ DF.variable('a'), DF.namedNode('a2') ],
        ]),
      ], { autoStart: false })).toArray()).resolves.toEqual([
        DF.quad(DF.namedNode('a1'), DF.namedNode('p1'), DF.namedNode('o1')),
        DF.quad(DF.blankNode('fresh_0'), DF.namedNode('b1'), DF.blankNode('fresh_0')),
        DF.quad(DF.blankNode('fresh_0'), DF.namedNode('a1'), DF.namedNode('b1')),
        DF.quad(DF.namedNode('a2'), DF.namedNode('p1'), DF.namedNode('o1')),
      ]);
    });
  });

  describe('#instantiate', () => {
    it('should create distinct blank nodes for each bindings, even when labels end in digits', () => {
      const instantiator = new QuadTemplateInstantiator(dataFactory, [
        DF.quad(DF.blankNode('a'), DF.namedNode('p'), DF.blankNode('a1')),
      ]);
      const blankNodeLabels = new Set<string>();
      for (let solution = 0; solution < 12; solution++) {
        for (const quad of instantiator.instantiate(BF.bindings())) {
          blankNodeLabels.add(quad.subject.value).add(quad.object.value);
        }
      }
      expect(blankNodeLabels.size).toBe(24);
    });

    it('should instantiate an empty template', () => {
      expect(instantiate([])).toEqual([]);
    });

    it('should instantiate a template without variables and blank nodes', () => {
      const template = [
        DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.literal('o1')),
        DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2'), DF.namedNode('g2')),
      ];
      expect(instantiate(template)).toEqual(template);
    });

    it('should bind variables and localize blank nodes', () => {
      expect(instantiate([
        DF.quad(DF.variable('a'), DF.namedNode('p1'), DF.namedNode('o1')),
        DF.quad(DF.blankNode('bnode'), DF.variable('b'), DF.blankNode('bnode')),
        DF.quad(DF.blankNode('bnode'), DF.variable('a'), DF.variable('b')),
      ], BF.bindings([
        [ DF.variable('a'), DF.namedNode('a') ],
        [ DF.variable('b'), DF.namedNode('b') ],
      ]))).toEqual([
        DF.quad(DF.namedNode('a'), DF.namedNode('p1'), DF.namedNode('o1')),
        DF.quad(DF.blankNode('fresh_0'), DF.namedNode('b'), DF.blankNode('fresh_0')),
        DF.quad(DF.blankNode('fresh_0'), DF.namedNode('a'), DF.namedNode('b')),
      ]);
    });

    it('should skip patterns with an unbound variable in any position', () => {
      expect(instantiate([
        DF.quad(DF.variable('b'), DF.namedNode('p'), DF.namedNode('o')),
        DF.quad(DF.namedNode('s'), DF.variable('b'), DF.namedNode('o')),
        DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.variable('b')),
        DF.quad(DF.namedNode('s'), DF.namedNode('p'), DF.namedNode('o'), DF.variable('b')),
        DF.quad(DF.variable('a'), DF.variable('a'), DF.variable('a'), DF.variable('a')),
      ], BF.bindings([
        [ DF.variable('a'), DF.namedNode('a') ],
      ]))).toEqual([
        DF.quad(DF.namedNode('a'), DF.namedNode('a'), DF.namedNode('a'), DF.namedNode('a')),
      ]);
    });

    it('should localize blank nodes and bind variables in quoted triples', () => {
      expect(instantiate([
        DF.quad(DF.quad(DF.blankNode('b'), DF.namedNode('p'), DF.variable('a')), DF.namedNode('p'), DF.variable('a')),
        DF.quad(DF.quad(DF.blankNode('b'), DF.namedNode('p'), DF.variable('b')), DF.namedNode('p'), DF.variable('a')),
      ], BF.bindings([
        [ DF.variable('a'), DF.namedNode('a') ],
      ]))).toEqual([
        DF.quad(
          DF.quad(DF.blankNode('fresh_0'), DF.namedNode('p'), DF.namedNode('a')),
          DF.namedNode('p'),
          DF.namedNode('a'),
        ),
      ]);
    });

    it('should not localize blank nodes from the bindings', () => {
      expect(instantiate([
        DF.quad(DF.blankNode('bnode'), DF.namedNode('p1'), DF.variable('a')),
      ], BF.bindings([
        [ DF.variable('a'), DF.blankNode('data') ],
      ]))).toEqual([
        DF.quad(DF.blankNode('fresh_0'), DF.namedNode('p1'), DF.blankNode('data')),
      ]);
    });
  });
});
