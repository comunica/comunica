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
});

describe('bindingsToCompactString', () => {
  it('should create the unique key of the terms of the variables', () => {
    expect(bindingsToCompactString(
      BF.bindings([
        [ DF.variable('x'), DF.namedNode('ex:a') ],
        [ DF.variable('y'), DF.namedNode('ex:b') ],
      ]),
      [ DF.variable('y'), DF.variable('z'), DF.variable('x') ],
    )).toBe(termsToUniqueKey([ DF.namedNode('ex:b'), undefined, DF.namedNode('ex:a') ]));
  });
});
