# Comunica Bus Analyze Query Operation

[![npm version](https://badge.fury.io/js/%40comunica%2Fbus-analyze-query-operation.svg)](https://www.npmjs.com/package/@comunica/bus-analyze-query-operation)

A comunica bus for computing properties of query operations without evaluating them,
such as which variables their solutions bind, whether certainly, and to which term types.
It is a static analysis for consumers such as optimizers; no actor in Comunica consumes it during evaluation yet.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/bus-analyze-query-operation
```

## Usage

A property, such as `PROPERTY_VARIABLES`, is an `IQueryOperationProperty`:
a name, a way to combine two values of the same operation, the value of an operation nothing is known about,
and the value of an operation where it is evaluated, such as within an EXISTS or by a SERVICE SILENT target.
Analyze the pattern of an EXISTS in the context `withExistenceScope` gives, with the solution it is evaluated for,
where it is analyzed apart from that solution, such as by an optimizer;
Comunica itself evaluates an EXISTS by substituting the solution into its pattern, which needs no such scope.
Compute it via `analyzeQueryOperation`, which falls back to that unknown value where no actor computes the property.
Values are cached per operation if the context holds a cache, as `withAnalysisCache` adds.
That cache is keyed on the operation object alone, so the operations within one delegated to a source
are analyzed with a cache of their own where the source has a context, as are those within an EXISTS by
`withExistenceScope`; a failed computation stays cached as well.

## Bus usage

* **Context**: `"https://linkedsoftwaredependencies.org/bundles/npm/@comunica/bus-analyze-query-operation/^5.0.0/components/context.jsonld"`
* **Bus name**: `ActorAnalyzeQueryOperation:_default_bus`

Mediate over it with a `MediatorCombinePipeline` with `filterFailures`,
so every actor computing the property of an operation tightens the value of the ones before it.

## Creating actors on this bus

Actors extending [`ActorAnalyzeQueryOperation`](https://comunica.github.io/comunica/classes/_comunica_bus_analyze_query_operation.ActorAnalyzeQueryOperation.html) are automatically subscribed to this bus.
Extend `ActorAnalyzeQueryOperationTyped` to compute a property for operations of specific types.
A new property only needs a new `IQueryOperationProperty` and an actor computing it.
