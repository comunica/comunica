import { ActionContext, failTest, passTest } from '@comunica/core';
import type { MetadataVariable } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { DataFactory } from 'rdf-data-factory';
import {
  indexVariables,
  joinedVariables,
  mediateOperationVariables,
  meetVariables,
  narrowVariable,
  unitedVariables,
} from '../lib/OperationVariables';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  return { variable: DF.variable(name), canBeUndef, termTypes };
}

describe('OperationVariables', () => {
  describe('indexVariables', () => {
    it('should index variables on their name', () => {
      const x = variable('x', false);
      expect(indexVariables([ x ])).toEqual(new Map([[ 'x', x ]]));
    });
  });

  describe('narrowVariable', () => {
    it('should keep the term types both admit', () => {
      expect(narrowVariable(variable('x', true, [ 'NamedNode', 'Literal' ]), [ 'Literal', 'Quad' ]))
        .toEqual(variable('x', true, [ 'Literal' ]));
    });

    it('should narrow a variable without term types', () => {
      expect(narrowVariable(variable('x', false), [ 'Literal' ])).toEqual(variable('x', false, [ 'Literal' ]));
    });

    it('should leave a variable narrowed by every term type', () => {
      const x = variable('x', false);
      expect(narrowVariable(x, [ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ])).toBe(x);
    });
  });

  describe('joinedVariables', () => {
    it('should make a variable certain with the term types of all inputs binding it certainly', () => {
      expect(joinedVariables([
        [ variable('x', false, [ 'NamedNode', 'Literal' ]) ],
        [ variable('x', true, [ 'BlankNode' ]) ],
        [ variable('x', false, [ 'Literal' ]) ],
      ])).toEqual([ variable('x', false, [ 'Literal' ]) ]);
    });

    it('should make a variable bound by no input certainly possibly undefined with the term types of any', () => {
      expect(joinedVariables([
        [ variable('x', true, [ 'NamedNode' ]), variable('y', false) ],
        [ variable('x', true, [ 'Literal' ]) ],
      ])).toEqual([ variable('x', true, [ 'NamedNode', 'Literal' ]), variable('y', false, [
        'NamedNode',
        'BlankNode',
        'Literal',
        'Quad',
      ]) ]);
    });
  });

  describe('unitedVariables', () => {
    it('should make a variable certain only if all inputs bind it certainly', () => {
      expect(unitedVariables([
        [ variable('x', false, [ 'NamedNode' ]), variable('y', false, [ 'Literal' ]) ],
        [ variable('x', false, [ 'Literal' ]) ],
      ])).toEqual([ variable('x', false, [ 'NamedNode', 'Literal' ]), variable('y', true, [ 'Literal' ]) ]);
    });

    it('should make a variable possibly undefined if an input may not bind it', () => {
      expect(unitedVariables([[ variable('x', true, [ 'NamedNode' ]) ], [ variable('x', false, [ 'NamedNode' ]) ]]))
        .toEqual([ variable('x', true, [ 'NamedNode' ]) ]);
    });
  });

  describe('meetVariables', () => {
    it('should tighten variables with the bounds of the same name', () => {
      expect(meetVariables(
        [ variable('x', true), variable('y', true, [ 'Literal' ]), variable('z', true) ],
        [ variable('x', false, [ 'NamedNode' ]), variable('y', true, [ 'Literal', 'Quad' ]) ],
      )).toEqual([ variable('x', false, [ 'NamedNode' ]), variable('y', true, [ 'Literal' ]), variable('z', true) ]);
    });
  });

  describe('mediateOperationVariables', () => {
    const context = new ActionContext();
    const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
    const fallback = [ variable('s', true), variable('o', true) ];

    it('should fall back to the variables in scope if no actor is subscribed', async() => {
      const mediator = <any> { mediateActor: jest.fn().mockRejectedValue(new Error('no actors')) };
      await expect(mediateOperationVariables(mediator, operation, context)).resolves.toEqual(fallback);
    });

    it('should fall back to the variables in scope if no actor handles the operation', async() => {
      const mediator = <any> { mediateActor: jest.fn().mockResolvedValue(failTest('unsupported')) };
      await expect(mediateOperationVariables(mediator, operation, context)).resolves.toEqual(fallback);
    });

    it('should run the actor handling the operation', async() => {
      const variables = [ variable('s', false, [ 'NamedNode' ]) ];
      const actor = { runObservable: jest.fn().mockResolvedValue({ variables }) };
      const mediator = <any> { mediateActor: jest.fn().mockResolvedValue(passTest(actor)) };
      await expect(mediateOperationVariables(mediator, operation, context)).resolves.toBe(variables);
      expect(actor.runObservable).toHaveBeenCalledWith({ operation, context }, undefined);
    });
  });
});
