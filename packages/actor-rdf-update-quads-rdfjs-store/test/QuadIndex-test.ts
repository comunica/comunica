import { DataFactory } from 'rdf-data-factory';
import { QuadIndex } from '../lib/QuadIndex';

const DF = new DataFactory();

describe('QuadIndex', () => {
  const q1 = DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.literal('o'));
  const q2 = DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o'), DF.namedNode('g'));
  const q3 = DF.quad(DF.namedNode('s2'), DF.namedNode('p'), DF.literal('o'));
  let index: QuadIndex;

  beforeEach(() => {
    index = new QuadIndex();
    index.addQuad(q1);
    index.addQuad(q2);
    index.addQuad(q3);
  });

  it('should add each quad once', () => {
    expect(index.addQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.literal('o')))).toBe(false);
    expect(index.size).toBe(3);
  });

  it('should remove quads that it has', () => {
    expect(index.removeQuad(DF.quad(DF.namedNode('s1'), DF.namedNode('p'), DF.literal('o')))).toBe(true);
    expect(index.removeQuad(q1)).toBe(false);
    expect(index.size).toBe(2);
    expect(index.getQuads()).toEqual([ q2, q3 ]);
  });

  it('should forget terms of which all quads are removed', () => {
    index.removeQuad(q3);
    expect(index.getQuads(DF.namedNode('s2'))).toEqual([]);
    expect(index.addQuad(q3)).toBe(true);
    expect(index.getQuads(DF.namedNode('s2'))).toEqual([ q3 ]);
  });

  it('should match all quads without terms', () => {
    expect(index.getQuads()).toEqual([ q1, q2, q3 ]);
    expect(index.countQuads()).toBe(3);
  });

  it('should match quads by each term', () => {
    expect(index.getQuads(DF.namedNode('s1'))).toEqual([ q1, q2 ]);
    expect(index.getQuads(undefined, DF.namedNode('p'))).toEqual([ q1, q2, q3 ]);
    expect(index.getQuads(undefined, undefined, DF.literal('o'))).toEqual([ q1, q3 ]);
    expect(index.getQuads(undefined, undefined, undefined, DF.defaultGraph())).toEqual([ q1, q3 ]);
    expect(index.getQuads(undefined, undefined, undefined, DF.namedNode('g'))).toEqual([ q2 ]);
  });

  it('should match quads by several terms', () => {
    expect(index.getQuads(DF.namedNode('s1'), DF.namedNode('p'), DF.literal('o'))).toEqual([ q1 ]);
    expect(index.countQuads(DF.namedNode('s2'), undefined, DF.literal('o'), DF.defaultGraph())).toBe(1);
    expect(index.countQuads(DF.namedNode('s2'), undefined, DF.namedNode('o'))).toBe(0);
  });

  it('should match quads by all terms', () => {
    expect(index.getQuads(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o'), DF.namedNode('g')))
      .toEqual([ q2 ]);
    expect(index.countQuads(DF.namedNode('s1'), DF.namedNode('p'), DF.namedNode('o'), DF.defaultGraph())).toBe(0);
  });

  it('should match no quads for unknown terms', () => {
    expect(index.getQuads(DF.namedNode('s1'), DF.namedNode('unknown'))).toEqual([]);
    expect(index.countQuads(undefined, undefined, undefined, DF.namedNode('unknown'))).toBe(0);
  });

  it('should produce quads lazily', () => {
    const quads = index.readQuads(DF.namedNode('s1'));
    expect(quads.next().value).toBe(q1);
    expect(quads.next().value).toBe(q2);
    expect(quads.next().done).toBe(true);
  });
});
