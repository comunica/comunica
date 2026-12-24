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

## Federation modes

The federation is benchmarked in three modes, as three jbr combinations of the hooks of the federation engine and of the endpoints:

| Combination | Mode | Federation | Endpoints |
|---|---|---|---|
| `combination_0` | COUNT | Estimates cardinalities with COUNT queries (the default configuration) | Default |
| `combination_1` | ASK | Sends no COUNT queries, and prunes sources without results with ASK queries | Default |
| `combination_2` | VoID | Estimates cardinalities from the VoID descriptions of the endpoints (the default configuration) | With `--emitVoid` |

The COUNT and VoID modes both use the default configuration of the federation engine.
The configuration of the ASK mode in `config/` imports the default configuration of the engine,
and only overrides the parameters of this mode.

## Running

Run the benchmark locally by running `npm run performance` from within this package.
This runs all three modes.

If you only want to run what the CI runs, use `npm run performance:ci` instead.
It runs the combination in the `BENCHMARK_COMBINATION` environment variable, which defaults to 0 (COUNT).
To fit within the CI time budget, it runs each query once after a warmup round.
The queries can be filtered with a regular expression over the template names in the `BENCHMARK_FILTER` environment variable.
The CI uses this to exclude q03 and q06 in the ASK mode, as they take about 40 seconds per instance in that mode, compared to at most 2 seconds in the other modes.

Continuous performance results are tracked on https://github.com/comunica/comunica-performance-results.
