# Benchmark Sparqloscope File

This internal package benchmarks Comunica File using [Sparqloscope](https://github.com/ad-freiburg/sparqloscope),
which consists of queries that each evaluate a single SPARQL feature, such as `OPTIONAL`, `MINUS`, `EXISTS`, `UNION`, aggregates, transitive property paths, and functions.
While the other benchmarks measure how well features work together in realistic queries, this benchmark shows which individual feature became slower or faster.

Compare your current version of Comunica locally with the latest published release by running `npm run performance` from within this package.
This will output a file called `plot_queries_data.svg` that visualizes the performance differences.

If you only want to check the performance of your current version of Comunica,
you can run `npm run performance:ci` instead,
which is what the CI will run as well for continuous performance measurements.

The queries are evaluated over a sample of [DBLP](https://doi.org/10.4230/dblp.rdf.ntriples.2025-04-01) with 1 988 323 triples, as the full dataset has about 500 million triples.
The sample and its queries are fetched from [comunica-performance-assets](https://github.com/comunica/comunica-performance-assets), as generating them requires a download of 4.3 GiB.

`date-year`, `date-month`, `date-day`, and `numeric-greater` have an unbound result, as they apply functions to datatypes that the SPARQL specification does not define them for. They therefore only measure the evaluation of expression errors.

Continuous performance results are tracked on https://github.com/comunica/comunica-performance-results.
