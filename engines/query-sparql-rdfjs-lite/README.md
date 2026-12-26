# Comunica SPARQL RDF/JS Lite

[![npm version](https://badge.fury.io/js/%40comunica%2Fquery-sparql-rdfjs-lite.svg)](https://www.npmjs.com/package/@comunica/query-sparql-rdfjs-lite)
[![Node.js versions](https://img.shields.io/badge/dynamic/yaml?url=https%3A%2F%2Fraw.githubusercontent.com%2Fcomunica%2Fcomunica%2Fmaster%2F.github%2Fworkflows%2Fci.yml&query=%24.jobs.test.strategy.matrix%5B%27node-version%27%5D&label=node.js)](https://github.com/comunica/comunica/blob/master/.github/workflows/ci.yml)

Comunica SPARQL is a high-performance SPARQL query engine for JavaScript for querying RDF/JS sources
that implement the [Source interface](http://rdf.js.org/#source-interface).

This package has been optimized for a small bundle size when it is used in Web applications.
At the time of writing, the minified size of this package is 1.09 MB (225.21 KB when gzipped).

This package excludes the ability to query external SPARQL endpoints via the `SERVICE` keyword,
and does not allow serialization of results to formats such as SPARQL/JSON and SPARQL/XML.
If such functionality would be needed, [Comunica SPARQL RDF/JS](https://github.com/comunica/comunica/tree/master/engines/query-sparql-rdfjs#readme)
should be used instead.

This module is part of the [Comunica framework](https://comunica.dev/).

## Install

```bash
$ yarn add @comunica/query-sparql-rdfjs-lite
```

## Query

```typescript
const QueryEngine = require('@comunica/query-sparql-rdfjs-lite').QueryEngine;
const RdfStore = require('rdf-stores').RdfStore;
const DataFactory = require('rdf-data-factory').DataFactory;

const DF = new DataFactory();

// This can be any RDF/JS source.
// When loading data in bulk, RdfStore.createOrdered() uses less memory and enables merge joins.
const store = RdfStore.createDefault();
store.addQuad(DF.quad(
  DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('http://dbpedia.org/resource/Belgium')));
store.addQuad(DF.quad(
  DF.namedNode('a'), DF.namedNode('b'), DF.namedNode('http://dbpedia.org/resource/Ghent')));

// Create our engine, and query it.
// If you intend to query multiple times, be sure to cache your engine for optimal performance.
const myEngine = new QueryEngine();
const bindingsStream = await myEngine.queryBindings(`
  SELECT ?s ?p ?o WHERE {
    ?s ?p <http://dbpedia.org/resource/Belgium>.
    ?s ?p ?o
  } LIMIT 100`, {
  sources: [store],
});

// Consume results as a stream (best performance)
bindingsStream.on('data', (binding) => {
  console.log(binding.toString()); // Quick way to print bindings for testing

  console.log(binding.has('s')); // Will be true

  // Obtaining values
  console.log(binding.get('s').value);
  console.log(binding.get('s').termType);
  console.log(binding.get('p').value);
  console.log(binding.get('o').value);
});
bindingsStream.on('end', () => {
  // The data-listener will not be called anymore once we get here.
});
bindingsStream.on('error', (error) => {
  console.error(error);
});

// Consume results as async iterable (easier)
for await (const binding of bindingsStream) {
  console.log(binding.toString());
}

// Consume results as an array (easier)
const bindings = await bindingsStream.toArray();
console.log(bindings[0].get('s').value);
console.log(bindings[0].get('s').termType);
```

_[**Read more** about querying in an application](https://comunica.dev/docs/query/getting_started/query_app/)._

## Update

```javascript
const QueryEngine = require('@comunica/query-sparql-rdfjs-lite').QueryEngine;
const RdfStore = require('rdf-stores').RdfStore;

// This can be any RDF/JS store
const store = RdfStore.createDefault();

// Create our engine, and query it.
const myEngine = new QueryEngine();
const query = `
PREFIX dc: <http://purl.org/dc/elements/1.1/>
INSERT DATA
{
  <http://example/book1> dc:title "A new book" ;
                         dc:creator "A.N.Other" .
}
`;

// Execute the update
await myEngine.queryVoid(query, {
  sources: [store],
});

// Prints '2' => the store is updated
console.log(store.size);
```

_[**Read more** about updating in an application](https://comunica.dev/docs/query/getting_started/update_app/)._

## Optimization

The RDFJS [Source interface](http://rdf.js.org/#source-interface) by default only exposed the `match` method.
In order to allow Comunica to produce more efficient query plans,
you can optionally expose a `countQuads` method that has the same signature as `match`,
but returns a `number` or `Promise<number>` that represents (an estimate of)
the number of quads that would match the given quad pattern.
Certain `Source` implementations may be able to provide an efficient implementation of this method,
which would lead to better query performance.

If Comunica does not detect a `countQuads` method, it will fallback to a sub-optimal counting mechanism
where `match` will be called again to manually count the number of matches.

We recommend [`rdf-stores`](https://github.com/rubensworks/rdf-stores.js) as in-memory store,
as it implements `countQuads` and the other optional methods of
[`IRdfJsSourceExtended`](https://comunica.github.io/comunica/interfaces/_comunica_actor-query-source-identify-rdfjs.IRdfJsSourceExtended.html)
that Comunica uses to execute queries faster.
