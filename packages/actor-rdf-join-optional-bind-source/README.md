# Comunica Optional Bind Source RDF Join Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-rdf-join-optional-bind-source.svg)](https://www.npmjs.com/package/@comunica/actor-rdf-join-optional-bind-source)

An [RDF Join](https://github.com/comunica/comunica/tree/master/packages/bus-rdf-join) actor that left-joins (optional) 2 streams using a bind join that passes bindings to the sources in blocks.
As the [inner bind-source join](https://github.com/comunica/comunica/tree/master/packages/actor-rdf-join-inner-multi-bind-source),
it chunks the first stream according to a certain block size.
It joins each block with the second operation as an inner join of `VALUES` with that operation,
which is planned like any other join, so that the inner bind-source join can push the block into the source of the second operation,
and adds the bindings of the block that have no results.
If the second operation is a union, such as for a pattern over multiple sources, the block is joined with each of its branches,
so that each branch with a single source can receive the block in one request.
Each row of the `VALUES` has a row number, so that results are assigned to the bindings that produced them.

This actor can only work if a source of the second operation accepts pushing down joins (selector shape must allow `joinBindings`),
such as a SPARQL endpoint, as blocks only save requests to such sources, and not to local sources such as files.
Empty second operations are left to other actors, as fetching them once is cheaper than a request per block.

Each block will contain distinct values of the variables of the second operation.
Since bindings with the same values for these variables are only sent once,
this actor may read more than `blockSize` bindings from the first stream for a block.
For determining the first block, we read at most `blockSize` bindings.
This maximum doubles with each block up to `maxBlockBindings`.

In contrast to the inner bind-source join, unbound values are passed as `UNDEF` in `VALUES`,
and bindings with a blank node for one of these variables are bound into the second operation one by one,
as blank nodes can not be passed in `VALUES`.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-rdf-join-optional-bind-source
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-rdf-join-optional-bind-source/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:rdf-join/actors#optional-bind-source",
      "@type": "ActorRdfJoinOptionalBindSource",
      "mediatorJoinSelectivity": { "@id": "urn:comunica:default:rdf-join-selectivity/mediators#main" },
      "mediatorQueryOperation": { "@id": "urn:comunica:default:query-operation/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorJoinSelectivity`: A mediator over the [RDF Join Selectivity bus](https://github.com/comunica/comunica/tree/master/packages/bus-rdf-join-selectivity).
* `mediatorQueryOperation`: A mediator over the [Query Operation bus](https://github.com/comunica/comunica/tree/master/packages/bus-query-operation).
* `selectivityModifier`: Multiplier for selectivity values. _(defaults to `0.000001`)_
* `blockSize`: The maximum amount of bindings to send to the source per block. _(defaults to `25`)_
* `maxBlockBindings`: The maximum amount of bindings to scan to ensure distinctness within a block. _(defaults to `1024`)_
