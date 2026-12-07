# Comunica LeftJoin Query Operation Variables Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-query-operation-variables-leftjoin.svg)](https://www.npmjs.com/package/@comunica/actor-query-operation-variables-leftjoin)

A [Query Operation Variables](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation-variables) actor that computes which variables [SPARQL `OPTIONAL`](https://www.w3.org/TR/sparql11-query/#optionals) operations bind, whether certainly, and to which term types.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-query-operation-variables-leftjoin
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-query-operation-variables-leftjoin/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:query-operation-variables/actors#leftjoin",
      "@type": "ActorQueryOperationVariablesLeftJoin",
      "mediatorQueryOperationVariables": { "@id": "urn:comunica:default:query-operation-variables/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorQueryOperationVariables`: A mediator over the [Query Operation Variables bus](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation-variables).
