import { ActorFunctionFactoryTermAddition } from '@comunica/actor-function-factory-term-addition';
import {
  runFuncTestTable,
  Notation,
} from '@comunica/utils-jest';
import { ActorFunctionFactoryTermStr } from '../lib';

describe('like \'str\' receiving', () => {
  runFuncTestTable({
    registeredActors: [
      args => new ActorFunctionFactoryTermStr(args),
      args => new ActorFunctionFactoryTermAddition(args),
    ],
    arity: 1,
    notation: Notation.Function,
    operation: 'str',
    testTable: `
        "" = ""
        "simple" = "simple"
        "lang"@en = "lang"
        "3"^^xsd:integer = "3"',
        "badlex"^^xsd:integer = "badlex"
        <http://dbpedia.org/resource/Adventist_Heritage> = "http://dbpedia.org/resource/Adventist_Heritage"
        '"1000"^^xsd:integer + "1e3"^^xsd:double' = "2.0E3"
        "2010-01-01T00:00:00.0+00:00"^^xsd:dateTime = "2010-01-01T00:00:00.0+00:00"
        "2010-01-01+00:00"^^xsd:date = "2010-01-01+00:00"
        "14:00:00.0+00:00"^^xsd:time = "14:00:00.0+00:00"
        "P1Y0M"^^xsd:duration = "P1Y0M"
        "P0DT1H"^^xsd:dayTimeDuration = "P0DT1H"
        "P0Y2M"^^xsd:yearMonthDuration = "P0Y2M"
        '"2010-01-01T00:00:00.0+00:00"^^xsd:dateTime + "P0DT1H"^^xsd:dayTimeDuration' = "2010-01-01T01:00:00Z"
      `,
  });

  runFuncTestTable({
    registeredActors: [
      args => new ActorFunctionFactoryTermStr(args),
    ],
    arity: 1,
    notation: Notation.Function,
    operation: 'STR',
    testTable: `
        "simple" = "simple"
        "lang"@en = "lang"
      `,
  });
});
