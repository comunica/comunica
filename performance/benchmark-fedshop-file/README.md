# Benchmark FedShop File

This internal package benchmarks Comunica as a federation engine using [FedShop](https://github.com/GDD-Nantes/FedShop),
through the [jbr FedShop experiment](https://github.com/rubensworks/jbr.js/tree/master/packages/experiment-fedshop).

FedShop simulates an e-commerce scenario, in which each vendor and rating site publishes its own data.
Its batch 0 has 20 federation members: 10 vendors and 10 rating sites, with 3.6 million triples in total.
Each member is served by its own Comunica SPARQL endpoint over a file (ports 4001 to 4010 for the vendors, and 4011 to 4020 for the rating sites),
and the queries are sent to a Comunica SPARQL endpoint that federates over these 20 endpoints (port 3001).
Both use the current version of Comunica in this repository.
The queries are 10 instances of each of the 12 FedShop query templates.

The members, queries and expected results are downloaded from [comunica-performance-assets](https://github.com/comunica/comunica-performance-assets),
and can be regenerated from [FedShop200](https://zenodo.org/records/12204740) with the jbr experiment by running `jbr prepare -f`.

## Federation mode

The federation engine uses its default configuration, over endpoints that do not describe their data with VoID,
so that it estimates cardinalities with COUNT queries.
The other modes, with ASK queries instead of COUNT queries, and over the VoID descriptions of the endpoints, are benchmarked by `benchmark-largerdfbench-file`.

## Running

Run the benchmark locally by running `npm run performance` from within this package.
The CI runs the same through `npm run performance:ci`.
To fit within the CI time budget, it runs each query once after a warmup round.

Continuous performance results are tracked on https://github.com/comunica/comunica-performance-results.
