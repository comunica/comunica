# Comunica Filter Equality Join Optimize Query Operation Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-optimize-query-operation-filter-equality-join.svg)](https://www.npmjs.com/package/@comunica/actor-optimize-query-operation-filter-equality-join)

An [Optimize Query Operation](https://github.com/comunica/comunica/tree/master/packages/bus-optimize-query-operation) actor
that joins operations that are only related via an equality in a filter on a new variable,
instead of filtering their cross product.

For example, in `{ ?a ?p ?x . ?b ?q ?y . FILTER(STR(?x) = STR(?y)) }`,
both patterns bind `STR(?x)` and `STR(?y)` to a new variable.
The query is rewritten to the following:

```sparql
SELECT ?a ?p ?x ?b ?q ?y WHERE {
  { ?a ?p ?x . BIND(STR(?x) AS ?key) }
  { ?b ?q ?y . BIND(STR(?y) AS ?key) }
  FILTER(STR(?x) = STR(?y))
}
```

This applies to `sameTerm` calls and to equalities between `STR` calls.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-optimize-query-operation-filter-equality-join
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-optimize-query-operation-filter-equality-join/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:optimize-query-operation/actors#filter-equality-join",
      "@type": "ActorOptimizeQueryOperationFilterEqualityJoin"
    }
  ]
}
```

### Config Parameters

* `mediatorAnalyzeQueryOperation`: An optional mediator over the [Analyze Query Operation bus](https://github.com/comunica/comunica/tree/master/packages/bus-analyze-query-operation), to analyze the variables of operations with, instead of their syntax.
