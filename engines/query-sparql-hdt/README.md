# Comunica SPARQL HDT

[![npm version](https://badge.fury.io/js/%40comunica%2Fquery-sparql-hdt.svg)](https://www.npmjs.com/package/@comunica/query-sparql-hdt)
[![Docker Pulls](https://img.shields.io/docker/pulls/comunica/query-sparql-hdt.svg)](https://hub.docker.com/r/comunica/query-sparql-hdt/)

Comunica SPARQL HDT is a SPARQL query engine for JavaScript that can query over [HDT files](https://www.rdfhdt.org/),
which are compressed and indexed files for storing large RDF datasets.

HDT files are read with [hdt-js](https://github.com/rubensworks/hdt.js), which is written in TypeScript.
Local files can be queried in Node.js.
Remote files can be queried by URL in Node.js and in browsers, if their server supports HTTP range requests,
in which case only the needed parts of the file are downloaded.

This module is part of the [Comunica framework](https://comunica.dev/).
[Click here to learn more about Comunica and HDT](https://comunica.dev/docs/query/advanced/hdt/).

## Install

```bash
$ yarn add @comunica/query-sparql-hdt
```

or

```bash
$ npm install -g @comunica/query-sparql-hdt
```

## Usage

Show 100 triples from the HDT file stored at `datasets/dataset.hdt`:

```bash
$ comunica-sparql-hdt hdt@datasets/dataset.hdt "CONSTRUCT WHERE { ?s ?p ?o } LIMIT 100"
```

Show 100 triples from a remote HDT file:

```bash
$ comunica-sparql-hdt hdt@https://example.org/dataset.hdt "CONSTRUCT WHERE { ?s ?p ?o } LIMIT 100"
```

The `hdt@` type may be left out for paths and URLs of which the path ends in `.hdt`:

```bash
$ comunica-sparql-hdt https://example.org/dataset.hdt "CONSTRUCT WHERE { ?s ?p ?o } LIMIT 100"
```

Other HDT files, such as those served at a URL without `.hdt`, need the `hdt@` type.
Without it, they are dereferenced as RDF documents, which fails.

Show the help with all options:

```bash
$ comunica-sparql-hdt --help
```

Just like [Comunica SPARQL](https://github.com/comunica/comunica/tree/master/engines/query-sparql),
a [dynamic variant](https://github.com/comunica/comunica/tree/master/engines/query-sparql#usage-from-the-command-line) (`comunica-dynamic-sparql-hdt`) also exists.

_[**Read more** about querying from the command line](https://comunica.dev/docs/query/getting_started/query_cli/)._

### Index files

Next to an HDT file, hdt-js looks for the following files, both for local files and for URLs:

* `<file>.index.v1-1`: the index for lookups by object and by predicate. It is created and stored next to a local file if it is missing.
* `<file>.counts`: the number of distinct subjects and objects of each predicate, which improves the cardinality estimates of joins. It is created and stored next to a local file if it is missing.
* `<file>.ranks` and `<file>.index.v1-1.ranks`: rank directories, which make lookups in remote files take fewer requests.

The `hdt-js` command line tool of [hdt-js](https://www.npmjs.com/package/hdt-js) creates these files ahead of time:

```bash
$ npx hdt-js index datasets/dataset.hdt
$ npx hdt-js counts datasets/dataset.hdt
$ npx hdt-js ranks datasets/dataset.hdt
```

It can also create HDT files from RDF files:

```bash
$ npx hdt-js create datasets/dataset.nt -o datasets/dataset.hdt --index
```

### Usage within application

This engine can be used in JavaScript/TypeScript applications as follows:

```javascript
const QueryEngine = require('@comunica/query-sparql-hdt').QueryEngine;
const myEngine = new QueryEngine();

const bindingsStream = await myEngine.queryBindings(`
  SELECT ?s ?p ?o WHERE {
    ?s ?p ?o
  } LIMIT 100`, {
  sources: [ { type: 'hdt', value: 'datasets/dataset.hdt' } ],
});
// As the path ends in .hdt, sources: [ 'datasets/dataset.hdt' ] is the same

// Consume results as a stream (best performance)
bindingsStream.on('data', (binding) => {
  console.log(binding.toString());
});
bindingsStream.on('end', () => {
  // The data-listener will not be called anymore once we get here.
});
bindingsStream.on('error', (error) => {
  console.error(error);
});
```

Remote HDT files are requested through Comunica's HTTP actors,
so options such as `httpProxyHandler`, `httpAuth` and `fetch` apply to them as well.

Opened HDT files are kept for later queries with the same source,
until the engine's caches are invalidated, for example via `myEngine.invalidateHttpCache()`.

_[**Read more** about querying an application](https://comunica.dev/docs/query/getting_started/query_app/)._

### Usage as a SPARQL endpoint

```bash
$ comunica-sparql-hdt-http hdt@datasets/dataset.hdt
```

Show the help with all options:

```bash
$ comunica-sparql-hdt-http --help
```

The SPARQL endpoint can only be started dynamically.
An alternative config file can be passed via the `COMUNICA_CONFIG` environment variable.

Use `bin/http.js` when running in the Comunica monorepo development environment.

_[**Read more** about setting up a SPARQL endpoint](https://comunica.dev/docs/query/getting_started/setup_endpoint/)._
