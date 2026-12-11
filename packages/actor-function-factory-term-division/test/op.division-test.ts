import { KeysExpressionEvaluator } from '@comunica/context-entries';
import { ActionContext } from '@comunica/core';
import * as Eval from '@comunica/utils-expression-evaluator';
import {
  runFuncTestTable,
  decimal,
  numeric,
  Notation,
} from '@comunica/utils-jest';
import type { FuncTestTableConfig } from '@comunica/utils-jest';
import { LRUCache } from 'lru-cache';
import { ActorFunctionFactoryTermDivision } from '../lib';

describe('evaluation of \'/\' like', () => {
  const config: FuncTestTableConfig<object> = {
    registeredActors: [
      args => new ActorFunctionFactoryTermDivision(args),
    ],
    arity: 2,
    operation: '/',
    aliases: numeric,
    notation: Notation.Infix,
  };
  runFuncTestTable({
    ...config,
    testTable: `
      0i   1i  = 0d
      2i   1i  = 2d
      12i  6i  = 2d
      6i   INF = 0f
      6i  -INF = -0f
    
      -0f  -0f =  NaN
       1f  -1f = -1f
       12f  6f =  2f
      -3f   0f = -INF
       3f   0f =  INF
    
      INF -INF = NaN
      INF  0f  = INF
      0f  -INF = -0f
    
      3d   2i  = ${decimal('1.5')}
      -5d  2d  = ${decimal('-2.5')}
      3d   0f  = INF
      0d   0f  = NaN

      NaN    NaN    = NaN
      NaN    anyNum = NaN
      anyNum NaN    = NaN
    `,
    errorTable: `
      0i 0i = 'Integer division by 0'
      3i 0i = 'Integer division by 0'
      1d 0i = 'Decimal division by 0'
      3i 0d = 'Decimal division by 0'
      -5d 0d = 'Decimal division by 0'
      0d 0d = 'Decimal division by 0'
    `,
  });
  runFuncTestTable({
    ...config,
    config: new ActionContext().set(KeysExpressionEvaluator.superTypeProvider, {
      cache: new LRUCache<string, any>({ max: 1_000 }),
      discoverer: () => Eval.TypeURL.XSD_INTEGER,
    }),
    testTable: `
      "2"^^example:int "2"^^example:int = ${decimal('1.0')}
    `,
    errorTable: `
      "2"^^example:int "0"^^example:int = 'Integer division by 0'
    `,
  });
});
