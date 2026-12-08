# Comunica Tighten Variables Query Operation Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-query-operation-tighten-variables.svg)](https://www.npmjs.com/package/@comunica/actor-query-operation-tighten-variables)

A [Query Operation](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation) actor that tightens the variables in the metadata of every query operation output
with those the [Analyze Query Operation bus](https://github.com/comunica/comunica/tree/master/packages/bus-analyze-query-operation) computes for the operation,
making them certainly bound or restricting their term types wherever that bus can tell.

It only analyzes an operation whose output leaves some variable possibly undefined,
as the analysis could otherwise only add term types.
This spares the operations created once per binding, such as those of bind joins and `EXISTS`,
whose variables are typically all bound already.
A consumer that needs term types regardless computes them with `analyzeQueryOperation`.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-query-operation-tighten-variables
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-query-operation-tighten-variables/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:query-operation/actors#tighten-variables",
      "@type": "ActorQueryOperationTightenVariables",
      "mediatorQueryOperation": { "@id": "urn:comunica:default:query-operation/mediators#main" },
      "mediatorAnalyzeQueryOperation": { "@id": "urn:comunica:default:analyze-query-operation/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorQueryOperation`: A mediator over the [Query Operation bus](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation) that runs the wrapped operation.
* `mediatorAnalyzeQueryOperation`: A mediator over the [Analyze Query Operation bus](https://github.com/comunica/comunica/tree/master/packages/bus-analyze-query-operation).
