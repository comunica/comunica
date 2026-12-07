# Comunica Project Query Operation Variables Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-query-operation-variables-project.svg)](https://www.npmjs.com/package/@comunica/actor-query-operation-variables-project)

A [Query Operation Variables](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation-variables) actor that computes which variables [projections](https://www.w3.org/TR/sparql11-query/#selectproject) bind, whether certainly, and to which term types.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-query-operation-variables-project
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-query-operation-variables-project/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:query-operation-variables/actors#project",
      "@type": "ActorQueryOperationVariablesProject",
      "mediatorQueryOperationVariables": { "@id": "urn:comunica:default:query-operation-variables/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorQueryOperationVariables`: A mediator over the [Query Operation Variables bus](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation-variables).
