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
such as a SPARQL endpoint.

Each block will contain distinct values of the variables of the second operation.
Since bindings with the same values for these variables are only sent once,
this actor may read more than `blockSize` bindings from the first stream for a block.
For determining the first block, we read at most `blockSize` bindings.
This maximum doubles with each block up to `maxBlockBindings`.

In contrast to the inner bind-source join, unbound values are passed as `UNDEF` in `VALUES`,
and bindings with a blank node for one of these variables are bound into the second operation one by one,
as blank nodes can not be passed in `VALUES`.

For example, take the following query over three SPARQL endpoints, of which only the second and third contain `foaf:mbox` triples:

```sparql
SELECT * WHERE {
  ?person foaf:knows ?friend .
  OPTIONAL { ?friend foaf:mbox ?mbox }
}
```

If the first pattern produces the bindings `{ ?person: ex:alice, ?friend: ex:bob }`, `{ ?person: ex:alice, ?friend: ex:carol }`
and `{ ?person: ex:dave, ?friend: ex:bob }`, these form one block with two distinct values for `?friend`.
This block is joined with the OPTIONAL pattern of each of these two endpoints,
so that the inner bind-source join sends the following query to both endpoints:

```sparql
SELECT ?friend ?mbox WHERE {
  VALUES ?friend { <http://example.org/bob> <http://example.org/carol> }
  ?friend <http://xmlns.com/foaf/0.1/mbox> ?mbox .
}
```

The results for `ex:bob` are added to both bindings with `ex:bob`,
and the binding with `ex:carol` is kept without `?mbox`, as there are no results for it.
The row numbers of the `VALUES` are not part of this query,
as the inner bind-source join only sends the values of the variables that the block shares with the pattern,
and joins the results with the rows of the block itself.

If a row of the block leaves one of these variables unbound, as `UNDEF`,
the inner bind-source join sends the rows as a whole instead, including their row numbers,
which the source then returns with each result.
For example, in the following query, `?place` is unbound after the first OPTIONAL for persons without a known place:

```sparql
SELECT * WHERE {
  ?person foaf:knows ?friend .
  OPTIONAL { ?person foaf:based_near ?place }
  OPTIONAL { ?friend foaf:based_near ?place }
}
```

If the first OPTIONAL produces the bindings `{ ?person: ex:alice, ?friend: ex:bob, ?place: ex:ghent }`
and `{ ?person: ex:dave, ?friend: ex:carol }`, the second OPTIONAL leads to the following query:

```sparql
SELECT ?friend ?place ?__comunica_optional_bind_source_row WHERE {
  VALUES ( ?friend ?place ?__comunica_optional_bind_source_row ) {
    ( <http://example.org/bob> <http://example.org/ghent> "0" )
    ( <http://example.org/carol> UNDEF "1" )
  }
  ?friend <http://xmlns.com/foaf/0.1/based_near> ?place .
}
```

So `ex:bob` only matches if it is near `ex:ghent`, while any place of `ex:carol` is added to the binding with `ex:dave`.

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
