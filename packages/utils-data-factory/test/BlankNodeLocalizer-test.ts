import { DataFactory } from 'rdf-data-factory';
import { BlankNodeLocalizer } from '../lib';

const DF = new DataFactory();

describe('BlankNodeLocalizer', () => {
  it('should replace a blank node by a fresh blank node', () => {
    const localizer = new BlankNodeLocalizer(new DataFactory({ blankNodePrefix: 'fresh_' }));
    expect(localizer.localize(DF.blankNode('a'))).toEqual(DF.blankNode('fresh_0'));
  });

  it('should reuse the fresh blank node for equal labels', () => {
    const localizer = new BlankNodeLocalizer(DF);
    expect(localizer.localize(DF.blankNode('a'))).toBe(localizer.localize(DF.blankNode('a')));
  });

  it('should create distinct fresh blank nodes for distinct labels', () => {
    const localizer = new BlankNodeLocalizer(DF);
    expect(localizer.localize(DF.blankNode('a'))).not.toEqual(localizer.localize(DF.blankNode('b')));
  });

  it('should create distinct fresh blank nodes in distinct localizers', () => {
    expect(new BlankNodeLocalizer(DF).localize(DF.blankNode('a')))
      .not.toEqual(new BlankNodeLocalizer(DF).localize(DF.blankNode('a')));
  });
});
