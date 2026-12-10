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
a name, the value of an operation nothing is known about,
and the value of an operation where it is evaluated, such as within an EXISTS or by a SERVICE SILENT target.
Analyze the pattern of an EXISTS in the context `withExistenceScope` gives, with the solution it is evaluated for,
where it is analyzed apart from that solution, such as by an optimizer;
Comunica itself evaluates an EXISTS by substituting the solution into its pattern, which needs no such scope.
Compute it via `analyzeQueryOperation`, which falls back to that unknown value where no actor computes the property.
Values are cached per operation if the context holds a cache, as `withAnalysisCache` adds.
That cache is keyed on the operation object alone, so the operations within one delegated to a source
are analyzed with a cache of their own where the source has a context, as are those within an EXISTS by
`withExistenceScope`; a failed computation stays cached as well.

## Why a bus

The analysis depends on what only Comunica knows,
so it lives in Comunica rather than as methods on the operators of traqula's algebra:
* the context of the query and of the source an operation is delegated to, such as `rdfVariant`, `unionDefaultGraph` and SERVICE SILENT;
* the operation types Comunica adds to the algebra, such as `nodes` and `distinctterms`;
* plugins, such as a query source that knows which variables it binds and their term types.

On a bus, a plugin contributes what it knows as an actor, added by config with a priority.
The actor ranked highest for an operation computes its value;
it can widen or tighten what the actors ranked below it compute, deferring to them through `next`.

## Bus usage

* **Context**: `"https://linkedsoftwaredependencies.org/bundles/npm/@comunica/bus-analyze-query-operation/^5.0.0/components/context.jsonld"`
* **Bus name**: `ActorAnalyzeQueryOperation:_default_bus`

Mediate over it with a `MediatorRanked`, which runs the actor the bus ranks highest for an operation:
the actors computing the property for its type by descending priority come first, then those for any type,
so an actor for any type only runs where no actor for the type does, or where those defer to it.
Actors computing a property for the same operation type, or both for any type, need different priorities.
Actors are not tested: an actor declines an operation by deferring to the actors ranked below it.

## Creating actors on this bus

Actors extending [`ActorAnalyzeQueryOperation`](https://comunica.github.io/comunica/classes/_comunica_bus_analyze_query_operation.ActorAnalyzeQueryOperation.html) are automatically subscribed to this bus.
Extend `ActorAnalyzeQueryOperationTyped` to compute a property for operations of specific types;
an actor with a higher priority for the same types overrides it, and can call `next` to defer to it.
A new property only needs a new `IQueryOperationProperty` and an actor computing it.
