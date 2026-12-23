import { DataFactory } from 'rdf-data-factory';
import { termsToUniqueKey } from 'rdf-string';
import { bindingsToCompactString, bindingsToString, termsToCompactString } from '../lib';
import { BindingsFactory } from '../lib/BindingsFactory';

const DF = new DataFactory();
const BF = new BindingsFactory(DF, {});

describe('bindingsToString', () => {
  it('should stringify empty bindings', () => {
    expect(bindingsToString(BF.bindings([]))).toBe(`{}`);
  });

  it('should stringify non-empty bindings', () => {
    expect(bindingsToString(BF.bindings([
      [ DF.variable('a'), DF.namedNode('ex:a') ],
      [ DF.variable('b'), DF.namedNode('ex:b') ],
      [ DF.variable('c'), DF.namedNode('ex:c') ],
    ]))).toBe(`{
  "a": "ex:a",
  "b": "ex:b",
  "c": "ex:c"
}`);
  });

  it('should stringify non-empty bindings consistently', () => {
    expect(bindingsToString(BF.bindings([
      [ DF.variable('c'), DF.namedNode('ex:c') ],
      [ DF.variable('a'), DF.namedNode('ex:a') ],
      [ DF.variable('b'), DF.namedNode('ex:b') ],
    ]))).toBe(`{
  "c": "ex:c",
  "a": "ex:a",
  "b": "ex:b"
}`);
  });
});

describe('termsToCompactString', () => {
  it('should create the unique key of the terms', () => {
    const terms = [ DF.namedNode('ex:a'), undefined, DF.literal('a b') ];
    expect(termsToCompactString(terms)).toBe(termsToUniqueKey(terms));
  });

  it('should distinguish terms of different types with the same string', () => {
    expect(termsToCompactString([ DF.namedNode('') ])).not.toBe(termsToCompactString([ DF.defaultGraph() ]));
  });

  it('should distinguish quoted triples whose terms concatenate to the same string', () => {
    const tripleWithLongObject = DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:b'), DF.literal('c">> ex:d "e'));
    const tripleWithShortObject = DF.quad(DF.namedNode('ex:a'), DF.namedNode('ex:b'), DF.literal('c'));
    expect(termsToCompactString([ DF.quad(tripleWithLongObject, DF.namedNode('ex:f'), DF.literal('g')) ])).not.toBe(
      termsToCompactString([ DF.quad(tripleWithShortObject, DF.namedNode('ex:d'), DF.literal('e">> ex:f "g')) ]),
    );
  });
});

describe('bindingsToCompactString', () => {
  it('should concatenate the compact strings of the terms of the variables, using a dash for unbound ones', () => {
    expect(bindingsToCompactString(
      BF.bindings([
        [ DF.variable('x'), DF.namedNode('ex:a') ],
        [ DF.variable('y'), DF.namedNode('ex:b') ],
      ]),
      [ DF.variable('x'), DF.variable('y'), DF.variable('z') ],
    )).toBe('N4:ex:aN4:ex:b-');
  });

  it('should distinguish terms that concatenate to the same string', () => {
    const variables = [ DF.variable('x'), DF.variable('y') ];
    expect(bindingsToCompactString(BF.bindings([
      [ DF.variable('x'), DF.namedNode('ex:ab') ],
      [ DF.variable('y'), DF.namedNode('ex:c') ],
    ]), variables)).not.toBe(bindingsToCompactString(BF.bindings([
      [ DF.variable('x'), DF.namedNode('ex:a') ],
      [ DF.variable('y'), DF.namedNode('bex:c') ],
    ]), variables));
  });

  it('should distinguish the positions of unbound variables', () => {
    const variables = [ DF.variable('x'), DF.variable('y') ];
    expect(bindingsToCompactString(BF.bindings([[ DF.variable('x'), DF.namedNode('ex:a') ]]), variables))
      .not.toBe(bindingsToCompactString(BF.bindings([[ DF.variable('y'), DF.namedNode('ex:a') ]]), variables));
  });
});
