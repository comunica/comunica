import { BlankNodeScoped } from '@comunica/utils-data-factory';
import { DataFactory } from 'rdf-data-factory';
import { EncodedBlankNodeMapping } from '../lib/EncodedBlankNodeMapping';

const DF = new DataFactory();

describe('EncodedBlankNodeMapping', () => {
  const v = DF.variable('v');
  const ids = new Map([[ 'a', 2 ], [ 'b', 1 ]]);
  const idOrder = {
    scope: 'dictionary',
    order: [{ term: v, direction: <const> 'asc' }],
    compare: (left: any, right: any) => ids.get(left.value)! - ids.get(right.value)!,
  };

  const named = DF.namedNode('urn:comunica_skolem:source_0:a');

  it('creates skolemized blank nodes that keep the terms of the source', () => {
    const terms = new EncodedBlankNodeMapping(() => true);
    const term = DF.blankNode('a');
    const skolemized = terms.create('bc_0_a', named, term);
    expect(skolemized).toBeInstanceOf(BlankNodeScoped);
    expect(skolemized.value).toBe('bc_0_a');
    expect(skolemized.skolemized).toBe(named);
    expect(skolemized.equals(DF.blankNode('bc_0_a'))).toBe(true);
    expect(terms.get(skolemized)).toBe(term);
    expect(terms.get(DF.blankNode('bc_0_a'))).toBeUndefined();
    expect(terms.get(new BlankNodeScoped('bc_0_a', named))).toBeUndefined();
  });

  it('only keeps encoded terms', () => {
    const terms = new EncodedBlankNodeMapping(term => term.value === 'encoded');
    const skolemized = terms.create('bc_0_plain', named, DF.blankNode('plain'));
    expect(Object.getPrototypeOf(skolemized)).toBe(BlankNodeScoped.prototype);
    expect(terms.get(skolemized)).toBeUndefined();
  });

  it('does not return the terms of other sources', () => {
    const terms = new EncodedBlankNodeMapping(() => true);
    const skolemized = new EncodedBlankNodeMapping(() => true).create('bc_1_a', named, DF.blankNode('a'));
    expect(terms.get(skolemized)).toBeUndefined();
  });

  it('compares skolemized blank nodes in an id order as their remembered terms', () => {
    const terms = new EncodedBlankNodeMapping(() => true);
    const skolemized = terms.create('bc_0_b', named, DF.blankNode('b'));
    const wrapped = terms.wrapIdOrder(idOrder);
    expect(wrapped.order).toBe(idOrder.order);
    expect(wrapped.compare(skolemized, DF.blankNode('a'))).toBe(-1);
    expect(wrapped.compare(DF.blankNode('a'), skolemized)).toBe(1);
  });

  it('scopes id orders to the source, the same for each order of the same scope', () => {
    const terms = new EncodedBlankNodeMapping(() => true);
    const scope = terms.wrapIdOrder(idOrder).scope;
    expect(scope).not.toBe(idOrder.scope);
    expect(terms.wrapIdOrder({ ...idOrder }).scope).toBe(scope);
    expect(terms.wrapIdOrder({ ...idOrder, scope: 'other' }).scope).not.toBe(scope);
    expect(new EncodedBlankNodeMapping(() => true).wrapIdOrder(idOrder).scope).not.toBe(scope);
  });
});
