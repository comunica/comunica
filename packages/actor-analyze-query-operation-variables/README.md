# Comunica Variables Analyze Query Operation Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-analyze-query-operation-variables.svg)](https://www.npmjs.com/package/@comunica/actor-analyze-query-operation-variables)

An [Analyze Query Operation](https://github.com/comunica/comunica/tree/master/packages/bus-analyze-query-operation) actor that computes which variables the solutions of SPARQL operations bind, whether certainly, and to which term types.

It has a rule per SPARQL operation type, deriving the variables of an operation from those of its inputs through the bus,
so actors for other operation types, or with tighter rules, can be added next to it.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-analyze-query-operation-variables
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-analyze-query-operation-variables/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:analyze-query-operation/actors#variables",
      "@type": "ActorAnalyzeQueryOperationVariables",
      "mediatorAnalyzeQueryOperation": { "@id": "urn:comunica:default:analyze-query-operation/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorAnalyzeQueryOperation`: A mediator over the [Analyze Query Operation bus](https://github.com/comunica/comunica/tree/master/packages/bus-analyze-query-operation).
