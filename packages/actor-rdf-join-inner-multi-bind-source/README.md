# Comunica Inner Multi Bind Source RDF Join Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-rdf-join-inner-multi-bind-source.svg)](https://www.npmjs.com/package/@comunica/actor-rdf-join-inner-multi-bind-source)

An [RDF Join](https://github.com/comunica/comunica/tree/master/packages/bus-rdf-join) actor that inner-joins 2 or more streams
by picking the one with the lowest cardinality,
chunking it according to a certain block size,
and joining each chunk with the remaining query by pushing it into the source.

This actor can only work if the (equal) source of remaining join entries accept pushing down joins (selector shape must allow `joinBindings`).

Each block will contain distinct values of the variables of the bound operations.
Since bindings with the same values for these variables are only sent once,
this actor may read more than `blockSize` bindings from the stream for a block.
The first block holds at most `blockSize` distinct values, which are determined over at most `blockSize` bindings.
These maxima double with each block up to respectively `maxBlockSize` and `maxBlockBindings`,
so that first results are produced quickly, while longer streams require fewer requests.
If the exact number of bindings is known, and these fit in `maxBlockSize`, they are sent in a single block.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-rdf-join-inner-multi-bind-source
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-rdf-join-inner-multi-bind-source/^1.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:rdf-join/actors#inner-multi-bind-source",
      "@type": "ActorRdfJoinMultiBindSource",
      "mediatorJoinSelectivity": { "@id": "urn:comunica:default:rdf-join-selectivity/mediators#main" },
      "mediatorJoinEntriesSort": { "@id": "urn:comunica:default:rdf-join-entries-sort/mediators#main" },
      "mediatorQueryOperation": { "@id": "urn:comunica:default:query-operation/mediators#main" }
    }
  ]
}
```

### Config Parameters

* `mediatorJoinSelectivity`: A mediator over the [RDF Join Selectivity bus](https://github.com/comunica/comunica/tree/master/packages/bus-rdf-join-selectivity).
* `mediatorJoinEntriesSort`: A mediator over the [RDF Join Entries Sort bus](https://github.com/comunica/comunica/tree/master/packages/bus-rdf-join-entries-sort).
* `selectivityModifier`: Multiplier for selectivity values. _(defaults to `0.0001`)_
* `blockSize`: The maximum amount of bindings to send to the source for the first block. _(defaults to `25`)_
* `maxBlockSize`: The maximum amount of bindings to send to the source per block. _(defaults to `256`)_
* `maxBlockBindings`: The maximum amount of bindings to scan to ensure distinctness within a block. _(defaults to `1024`)_
* `minMaxCardinalityRatio`: For binding on operations of different sources, the minimum ratio between the cardinality of the operation to bind on, and the number of bindings that are sent, which is the cardinality of the smallest stream times the number of sources. This represents how much more expensive it is to send a binding than to receive one. _(defaults to `4`)_
* `maxActiveBlocks`: The maximum amount of blocks to query and read in parallel. _(defaults to `8`)_
* `mediatorJoin`: A mediator over the [RDF Join bus](https://github.com/comunica/comunica/tree/master/packages/bus-rdf-join). _(defaults to `urn:comunica:default:rdf-join/mediators#main`)_
