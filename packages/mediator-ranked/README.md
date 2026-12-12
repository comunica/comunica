# Comunica Ranked Mediator

[![npm version](https://badge.fury.io/js/%40comunica%2Fmediator-ranked.svg)](https://www.npmjs.com/package/@comunica/mediator-ranked)

A mediator that runs the actor its bus ranks highest for an action, without testing any actor.
Its bus has to rank actors, by implementing `IBusRanked`.
Like `MediatorCombinePipeline`, actors output the type of their action,
and where its bus ranks no actor for an action, it outputs the action unchanged.

This module is part of the [Comunica framework](https://github.com/comunica/comunica),
and should only be used by [developers that want to build their own query engine](https://comunica.dev/docs/modify/).

[Click here if you just want to query with Comunica](https://comunica.dev/docs/query/).

## Install

```bash
$ yarn add @comunica/mediator-ranked
```

## Configure

After installing, this mediator can be instantiated as follows:
```text
{
  "@context": [
    ...
    "https://linkedsoftwaredependencies.org/bundles/npm/@comunica/mediator-ranked/^5.0.0/components/context.jsonld"
  ],
  "actors": [
    ...
    {
      "@type": "SomeActor",
      "someMediator": {
        "@id": "#mediatorAnalyzeQueryOperation",
        "@type": "MediatorRanked",
        "bus": { "@id": "ActorAnalyzeQueryOperation:_default_bus" }
      }
    }
  ]
}
```

### Config Parameters

* `bus`: Identifier of the bus to mediate over, which ranks its actors.
