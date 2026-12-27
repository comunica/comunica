import { DataFactory } from 'rdf-data-factory';
import { SkolemizedTerms } from '../lib/SkolemizedTerms';

const DF = new DataFactory();

describe('SkolemizedTerms', () => {
  const v = DF.variable('v');
  const ids = new Map([[ 'a', 2 ], [ 'b', 1 ]]);
  const idOrder = {
    scope: 'dictionary',
    order: [{ term: v, direction: <const> 'asc' }],
    compare: (left: any, right: any) => ids.get(left.value)! - ids.get(right.value)!,
  };

  it('returns the remembered terms of skolemized blank nodes', () => {
    const terms = new SkolemizedTerms(() => true);
    const skolemized = DF.blankNode('bc_0_a');
    terms.add(skolemized, DF.blankNode('a'));
    expect(terms.get(skolemized)).toEqual(DF.blankNode('a'));
    expect(terms.get(DF.blankNode('bc_0_a'))).toBeUndefined();
  });

  it('only remembers encoded terms', () => {
    const terms = new SkolemizedTerms(term => term.value === 'encoded');
    const skolemized = DF.blankNode('bc_0_plain');
    terms.add(skolemized, DF.blankNode('plain'));
    expect(terms.get(skolemized)).toBeUndefined();
  });

  it('compares skolemized blank nodes in an id order as their remembered terms', () => {
    const terms = new SkolemizedTerms(() => true);
    const skolemized = DF.blankNode('bc_0_b');
    terms.add(skolemized, DF.blankNode('b'));
    const wrapped = terms.wrapIdOrder(idOrder);
    expect(wrapped.order).toBe(idOrder.order);
    expect(wrapped.compare(skolemized, DF.blankNode('a'))).toBe(-1);
    expect(wrapped.compare(DF.blankNode('a'), skolemized)).toBe(1);
  });

  it('scopes id orders to the source, the same for each order of the same scope', () => {
    const terms = new SkolemizedTerms(() => true);
    const scope = terms.wrapIdOrder(idOrder).scope;
    expect(scope).not.toBe(idOrder.scope);
    expect(terms.wrapIdOrder({ ...idOrder }).scope).toBe(scope);
    expect(terms.wrapIdOrder({ ...idOrder, scope: 'other' }).scope).not.toBe(scope);
    expect(new SkolemizedTerms(() => true).wrapIdOrder(idOrder).scope).not.toBe(scope);
  });
});
