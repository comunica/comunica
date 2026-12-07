# Comunica Pattern Query Operation Variables Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-query-operation-variables-pattern.svg)](https://www.npmjs.com/package/@comunica/actor-query-operation-variables-pattern)

A [Query Operation Variables](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation-variables) actor that computes which variables [triple patterns](https://www.w3.org/TR/sparql11-query/#QSynTriples) bind, whether certainly, and to which term types.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-query-operation-variables-pattern
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-query-operation-variables-pattern/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:query-operation-variables/actors#pattern",
      "@type": "ActorQueryOperationVariablesPattern"
    }
  ]
}
```
