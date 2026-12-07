import { KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, failTest, passTest } from '@comunica/core';
import type { IQuerySourceWrapper, MetadataVariable } from '@comunica/types';
import { AlgebraFactory } from '@comunica/utils-algebra';
import { assignOperationSource } from '@comunica/utils-query-operation';
import { DataFactory } from 'rdf-data-factory';
import {
  indexVariables,
  isDelegatedToSilentSource,
  joinedVariables,
  KEY_CONTEXT_OPERATION_VARIABLES_CACHE,
  mediateOperationVariables,
  narrowVariable,
  neverBoundVariable,
  projectVariables,
  tightenVariables,
  unitedVariables,
  withTermTypes,
} from '../lib/OperationVariables';

const DF = new DataFactory();
const AF = new AlgebraFactory(DF);

function variable(name: string, canBeUndef: boolean, termTypes?: MetadataVariable['termTypes']): MetadataVariable {
  const untypedVariable = { variable: DF.variable(name), canBeUndef };
  return termTypes ? { ...untypedVariable, termTypes } : untypedVariable;
}

describe('OperationVariables', () => {
  describe('indexVariables', () => {
    it('should index variables on their name', () => {
      const x = variable('x', false);
      expect(indexVariables([ x ])).toEqual(new Map([[ 'x', x ]]));
    });
  });

  describe('withTermTypes', () => {
    it('should set term types', () => {
      expect(withTermTypes(variable('x', false, [ 'Literal' ]), [ 'NamedNode' ]))
        .toStrictEqual(variable('x', false, [ 'NamedNode' ]));
    });

    it('should leave out term types admitting any term type', () => {
      expect(withTermTypes(variable('x', false, [ 'Literal' ]), [ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ]))
        .toStrictEqual(variable('x', false));
    });
  });

  describe('narrowVariable', () => {
    it('should keep the term types both admit', () => {
      expect(narrowVariable(variable('x', true, [ 'NamedNode', 'Literal' ]), [ 'Literal', 'Quad' ]))
        .toStrictEqual(variable('x', true, [ 'Literal' ]));
    });

    it('should narrow a variable without term types', () => {
      expect(narrowVariable(variable('x', false), [ 'Literal' ])).toStrictEqual(variable('x', false, [ 'Literal' ]));
    });

    it('should leave a variable without term types narrowed by every term type without term types', () => {
      expect(narrowVariable(variable('x', false), [ 'Quad', 'Literal', 'BlankNode', 'NamedNode' ]))
        .toStrictEqual(variable('x', false));
    });
  });

  describe('projectVariables', () => {
    it('should select the variables of the input, and never bind the others', () => {
      expect(projectVariables(
        [ variable('x', false), variable('y', false, [ 'Literal' ]) ],
        [ DF.variable('y'), DF.variable('z') ],
      )).toStrictEqual([ variable('y', false, [ 'Literal' ]), neverBoundVariable(DF.variable('z')) ]);
    });
  });

  describe('joinedVariables', () => {
    it('should make a variable certain with the term types of all inputs binding it certainly', () => {
      expect(joinedVariables([
        [ variable('x', false, [ 'NamedNode', 'Literal' ]) ],
        [ variable('x', true, [ 'BlankNode' ]) ],
        [ variable('x', false, [ 'Literal' ]) ],
      ])).toStrictEqual([ variable('x', false, [ 'Literal' ]) ]);
    });

    it('should make a variable bound by no input certainly possibly undefined with the term types of any', () => {
      expect(joinedVariables([
        [ variable('x', true, [ 'NamedNode' ]), variable('y', false) ],
        [ variable('x', true, [ 'Literal' ]) ],
      ])).toStrictEqual([ variable('x', true, [ 'NamedNode', 'Literal' ]), variable('y', false) ]);
    });
  });

  describe('unitedVariables', () => {
    it('should make a variable certain only if all inputs bind it certainly', () => {
      expect(unitedVariables([
        [ variable('x', false, [ 'NamedNode' ]), variable('y', false, [ 'Literal' ]) ],
        [ variable('x', false, [ 'Literal' ]) ],
      ])).toStrictEqual([ variable('x', false, [ 'NamedNode', 'Literal' ]), variable('y', true, [ 'Literal' ]) ]);
    });

    it('should make a variable possibly undefined if an input may not bind it', () => {
      expect(unitedVariables([[ variable('x', true, [ 'NamedNode' ]) ], [ variable('x', false, [ 'NamedNode' ]) ]]))
        .toStrictEqual([ variable('x', true, [ 'NamedNode' ]) ]);
    });
  });

  describe('tightenVariables', () => {
    it('should tighten variables with the static variables of the same name', () => {
      expect(tightenVariables(
        [ variable('x', true), variable('y', true, [ 'Literal' ]), variable('z', true) ],
        [ variable('x', false, [ 'NamedNode' ]), variable('y', true, [ 'Literal', 'Quad' ]) ],
      )).toStrictEqual([
        variable('x', false, [ 'NamedNode' ]),
        variable('y', true, [ 'Literal' ]),
        variable('z', true),
      ]);
    });
  });

  describe('mediateOperationVariables', () => {
    const context = new ActionContext();
    const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
    const fallback = [ variable('s', true), variable('o', true) ];
    const variables = [ variable('s', false, [ 'NamedNode' ]) ];
    let actor: { runObservable: jest.Mock };
    let mediator: any;

    beforeEach(() => {
      actor = { runObservable: jest.fn().mockResolvedValue({ variables }) };
      mediator = { mediateActor: jest.fn().mockResolvedValue(passTest(actor)) };
    });

    it('should fall back to the variables in scope if no actor is subscribed', async() => {
      mediator.mediateActor.mockRejectedValue(new Error('no actors'));
      await expect(mediateOperationVariables(mediator, operation, context)).resolves.toStrictEqual(fallback);
    });

    it('should fall back to the variables in scope if no actor handles the operation', async() => {
      mediator.mediateActor.mockResolvedValue(failTest('unsupported'));
      await expect(mediateOperationVariables(mediator, operation, context)).resolves.toStrictEqual(fallback);
    });

    it('should run the actor handling the operation', async() => {
      await expect(mediateOperationVariables(mediator, operation, context)).resolves.toBe(variables);
      await expect(mediateOperationVariables(mediator, operation, context)).resolves.toBe(variables);
      expect(actor.runObservable).toHaveBeenCalledTimes(2);
      expect(actor.runObservable).toHaveBeenCalledWith({ operation, context }, undefined);
    });

    it('should compute the variables of an operation once with a cache', async() => {
      const cachingContext = context.set(KEY_CONTEXT_OPERATION_VARIABLES_CACHE, new WeakMap());
      await expect(mediateOperationVariables(mediator, operation, cachingContext)).resolves.toBe(variables);
      await expect(mediateOperationVariables(mediator, operation, cachingContext)).resolves.toBe(variables);
      expect(actor.runObservable).toHaveBeenCalledTimes(1);
    });

    it('should fall back to the variables in scope for an operation delegated to a silent source', async() => {
      const silentSource = <IQuerySourceWrapper> <unknown> {
        source: { referenceValue: 'ex:source' },
        context: new ActionContext({ [KeysQueryOperation.silent.name]: true }),
      };
      await expect(mediateOperationVariables(mediator, assignOperationSource(operation, silentSource), context))
        .resolves.toStrictEqual(fallback);
      expect(mediator.mediateActor).not.toHaveBeenCalled();
    });
  });

  describe('isDelegatedToSilentSource', () => {
    const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));

    function delegated(sourceContext?: ActionContext): typeof operation {
      return assignOperationSource(operation, <IQuerySourceWrapper> <unknown> {
        source: { referenceValue: 'ex:source' },
        context: sourceContext,
      });
    }

    it('should be false for an operation not delegated to a source', () => {
      expect(isDelegatedToSilentSource(operation)).toBe(false);
    });

    it('should be false for an operation delegated to a regular source', () => {
      expect(isDelegatedToSilentSource(delegated())).toBe(false);
      expect(isDelegatedToSilentSource(delegated(new ActionContext()))).toBe(false);
    });

    it('should be true for an operation delegated to the target of a SERVICE SILENT clause', () => {
      expect(isDelegatedToSilentSource(delegated(new ActionContext({ [KeysQueryOperation.silent.name]: true }))))
        .toBe(true);
    });
  });
});
