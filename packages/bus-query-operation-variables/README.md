# Comunica Bus Query Operation Variables

[![npm version](https://badge.fury.io/js/%40comunica%2Fbus-query-operation-variables.svg)](https://www.npmjs.com/package/@comunica/bus-query-operation-variables)

A comunica bus for computing, without evaluating a query operation, which variables its solutions bind,
whether certainly, and to which term types.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/bus-query-operation-variables
```

## Usage

Operations of a type no actor handles fall back to their variables in scope, each possibly undefined,
when computed via `mediateOperationVariables`.

## Bus usage

* **Context**: `"https://linkedsoftwaredependencies.org/bundles/npm/@comunica/bus-query-operation-variables/^5.0.0/components/context.jsonld"`
* **Bus name**: `ActorQueryOperationVariables:_default_bus`

## Creating actors on this bus

Actors extending [`ActorQueryOperationVariables`](https://comunica.github.io/comunica/classes/_comunica_bus_query_operation_variables.ActorQueryOperationVariables.html) are automatically subscribed to this bus.
Extend `ActorQueryOperationVariablesTyped` for an operation type without inputs,
or `ActorQueryOperationVariablesTypedMediated` to derive the variables of an operation from those of its inputs.
