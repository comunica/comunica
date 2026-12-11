# Comunica Variables Analyze Query Operation Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-analyze-query-operation-variables.svg)](https://www.npmjs.com/package/@comunica/actor-analyze-query-operation-variables)

An [Analyze Query Operation](https://github.com/comunica/comunica/tree/master/packages/bus-analyze-query-operation) actor that computes which variables the solutions of SPARQL operations bind, whether certainly, and to which term types.

It has a rule per SPARQL operation type, deriving the variables of an operation from those of its inputs through the bus,
so actors for other operation types can be added next to it, and actors with a higher priority can override it.
An operation delegated to the target of a SERVICE SILENT clause yields a single empty solution instead of failing,
so it binds no variable certainly: an actor computing variables checks this with `isDelegatedToSilentSource`
and then applies `silencedVariables` of the bus, as this one does.

## Soundness

The rules follow the SPARQL specification, which Comunica's evaluation does not match everywhere.
These questions must be settled before a consumer trusts `canBeUndef: false` at runtime,
such as to pick a join that cannot handle unbound values:

* **SERVICE executors**: an operation delegated to a custom SERVICE executor is analyzed like any other,
  while `QuerySourceServiceExecutor` marks every variable possibly unbound on purpose, as an executor can return any bindings.
* **RDF variant**: the term types of pattern positions assume the source data follows the configured `rdfVariant`,
  plain RDF where none is set, which decides whether TRIPLE and triple terms certainly evaluate,
  while a store can hold other data, such as triple terms in subject position.
* **Union default graph**: the rules bind a graph variable to graph names only, as SPARQL defines,
  while in union default graph mode Comunica also binds it to the default graph term,
  which result formats cannot represent.
  TODO: drop this once [comunica/comunica#2119](https://github.com/comunica/comunica/pull/2119),
  or a follow-up of it, binds a graph variable to named graphs only, whether GRAPH is pushed into quad patterns or not.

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
      "priority": 0,
      "mediatorAnalyzeQueryOperation": { "@id": "urn:comunica:default:analyze-query-operation/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorAnalyzeQueryOperation`: A mediator over the [Analyze Query Operation bus](https://github.com/comunica/comunica/tree/master/packages/bus-analyze-query-operation).
* `priority`: Its rank among the actors computing the variables of the same operations, the highest first.
