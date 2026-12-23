import type { FuncTestTableConfig } from '@comunica/utils-jest';
import {
  runFuncTestTable,
  error,
  merge,
  numeric,
  Notation,
} from '@comunica/utils-jest';
import { ActorFunctionFactoryTermMultiplication } from '../lib';

const config: FuncTestTableConfig<object> = {
  registeredActors: [
    args => new ActorFunctionFactoryTermMultiplication(args),
  ],
  arity: 2,
  operation: '*',
  aliases: merge(numeric, error),
  notation: Notation.Infix,
};

describe('evaluation of \'*\' like', () => {
  runFuncTestTable({
    ...config,
    testTable: `
      0i 0i = 0i
      0i 1i = 0i
      1i 2i = 2i
      3i 4i = 12i
      "100000000000000000000"^^xsd:integer "10"^^xsd:integer = "1000000000000000000000"^^xsd:integer
      "100000000000000000000"^^xsd:decimal "10"^^xsd:integer = "1000000000000000000000.0"^^xsd:decimal
    
      -0f -0f =  0f
      -0f -1f =  0f
      -1f -2f =  2f
      -3f  4f = -12f
       2f  6f =  12f
    
       0f   INF =  NaN
      -INF  0i  =  NaN
       INF -INF = -INF
       3i   INF =  INF
      -INF  6f  = -INF
      -INF -3f  =  INF
    
      NaN    NaN    = NaN
      NaN    anyNum = NaN
      anyNum NaN    = NaN
    `,
    errorTable: `
      anyNum invalidDateTime = 'Argument types not valid for operator'
      invalidDateTime  anyNum   = 'Argument types not valid for operator'
      invalidDateTime  invalidDateTime = 'Argument types not valid for operator'
    `,
  });
});
