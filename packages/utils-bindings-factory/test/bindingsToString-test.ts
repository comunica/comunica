import { DataFactory } from 'rdf-data-factory';
import { bindingsToCompactString, bindingsToString, termToCompactString } from '../lib';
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

describe('termToCompactString', () => {
  it('should prefix a term with its length', () => {
    expect(termToCompactString(DF.namedNode('ex:a'))).toBe('4:ex:a');
    expect(termToCompactString(DF.literal('a b'))).toBe('5:"a b"');
  });

  it('should convert a missing term to a dash', () => {
    expect(termToCompactString(undefined)).toBe('-');
  });
});

describe('bindingsToCompactString', () => {
  it('should concatenate the compact strings of the terms of the variables', () => {
    expect(bindingsToCompactString(
      BF.bindings([
        [ DF.variable('x'), DF.namedNode('http://www.example.org/instance#a') ],
        [ DF.variable('y'), DF.literal('XYZ', DF.namedNode('ex:abc')) ],
      ]),
      [ DF.variable('x'), DF.variable('y'), DF.variable('z') ],
    )).toBe('33:http://www.example.org/instance#a13:"XYZ"^^ex:abc-');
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
