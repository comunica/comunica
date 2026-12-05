# Benchmark LargeRDFBench File

This internal package benchmarks Comunica as a federation engine using the FedBench part of [LargeRDFBench](https://github.com/dice-group/LargeRDFBench),
through the [jbr LargeRDFBench experiment](https://github.com/rubensworks/jbr.js/tree/master/packages/experiment-largerdfbench).

Each of the 9 datasets is served by its own Comunica SPARQL endpoint over a file (ports 4001 to 4009),
and the queries are sent to a Comunica SPARQL endpoint that federates over these 9 endpoints (port 3001).
Both use the current version of Comunica in this repository.

The datasets are a sample of 4.1 million triples of the 165 million triples of FedBench, over which all 23 queries produce the same results as over the full data.
It is downloaded from [comunica-performance-assets](https://github.com/comunica/comunica-performance-assets),
and can be regenerated with the jbr experiment by running `jbr prepare -f` after installing its optional peer dependencies `hdt` and `@comunica/query-sparql-hdt`, which takes about 20 minutes and 8 GB of memory.

## Federation modes

The federation is benchmarked in three modes, as three jbr combinations of the hooks of the federation engine and of the endpoints:

| Combination | Mode | Federation | Endpoints |
|---|---|---|---|
| `combination_0` | COUNT | Estimates cardinalities with COUNT queries (the default configuration) | Default |
| `combination_1` | ASK | Sends no COUNT queries, and prunes sources without results with ASK queries | Default |
| `combination_2` | VoID | Estimates cardinalities from the VoID descriptions of the endpoints (the default configuration) | With `--emitVoid` |

The COUNT and VoID modes both use the default configuration of the federation engine,
which estimates cardinalities from the VoID descriptions of the endpoints that have them, and with COUNT queries otherwise.
The configuration of the ASK mode in `config/` imports the default configuration of the engine,
and only overrides the parameters of this mode, so it follows changes to the default configuration.

## Running

Run the benchmark locally by running `npm run performance` from within this package.
This runs all three modes.

If you only want to run what the CI runs, use `npm run performance:ci` instead.
It runs the combination in the `BENCHMARK_COMBINATION` environment variable, which defaults to 0 (COUNT).
To fit within the CI time budget, it runs a single instance of each query after a warmup round.

Continuous performance results are tracked on https://github.com/comunica/comunica-performance-results.
