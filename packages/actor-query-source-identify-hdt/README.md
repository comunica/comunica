# Comunica HDT Query Source Identify Actor

[![npm version](https://badge.fury.io/js/%40comunica%2Factor-query-source-identify-hdt.svg)](https://www.npmjs.com/package/@comunica/actor-query-source-identify-hdt)

A [Query Source Identify](https://github.com/comunica/comunica/tree/master/packages/bus-query-source-identify) actor that handles [HDT files](https://www.rdfhdt.org/),
which it reads with [hdt-js](https://github.com/rubensworks/hdt.js).

This actor handles sources with the `hdt` type, such as `{ type: 'hdt', value: 'path/to/file.hdt' }` or `hdt@path/to/file.hdt` on the command line.
It also handles sources without a type of which the path, or the path of the HTTP(S) URL, ends in `.hdt`, such as `path/to/file.hdt` or `https://example.org/file.hdt?version=1`.
This actor must be placed before the hypermedia actor, which would otherwise dereference such sources as RDF documents.
Values starting with `http://` or `https://` are read over HTTP range requests through the [HTTP bus](https://github.com/comunica/comunica/tree/master/packages/bus-http),
and other values are read as local files.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/actor-query-source-identify-hdt
```

## Configure

After installing, this package can be added to your engine's configuration as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/actor-query-source-identify-hdt/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@id": "urn:comunica:default:query-source-identify/actors#hdt",
      "@type": "ActorQuerySourceIdentifyHdt",
      "mediatorHttp": { "@id": "urn:comunica:default:http/mediators#main" },
      "mediatorMergeBindingsContext": { "@id": "urn:comunica:default:merge-bindings-context/mediators#main" },
      "beforeActors": { "@id": "urn:comunica:default:query-source-identify/actors#hypermedia" }
    }
  ]
}
```

### Config Parameters

* `mediatorHttp`: An optional mediator over the [HTTP bus](https://github.com/comunica/comunica/tree/master/packages/bus-http). Without it, remote HDT files are requested with the global `fetch` function.
* `mediatorMergeBindingsContext`: A mediator over the [Merge Bindings Context bus](https://github.com/comunica/comunica/tree/master/packages/bus-merge-bindings-context).

The `httpInvalidator`, `maxBufferSize` and `pageSize` parameters of earlier versions are still accepted, but ignored.
