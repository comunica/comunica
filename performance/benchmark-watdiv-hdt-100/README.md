# Benchmark WatDiv HDT 100

This internal package benchmarks Comunica HDT using the [WatDiv](https://dsg.uwaterloo.ca/watdiv/) benchmark,
at scale 100 (10 930 937 triples), over an HDT file.
This is ten times the data of the WatDiv File benchmark, which uses scale 10, so their query times are not comparable.

It has two combinations:

* `combination_0` queries the HDT file locally.
* `combination_1` queries the same HDT file over HTTP range requests,
  from a local file server that delays every response by 10 ms.
  The endpoint invalidates its caches before every query (`-i`),
  so every query opens the remote file again,
  and the number of HTTP requests of every query is measured separately.

The dataset, HDT file and index are downloaded from [comunica-performance-assets](https://github.com/comunica/comunica-performance-assets).
The N-Triples file of that archive is not extracted, as only the HDT file is queried,
and an empty `generated/dataset.nt` takes its place so that `jbr prepare` does not generate the dataset again.
The counts and rank files are created with the `hdt-js` command line tool.

Run both combinations locally with `npm run performance` from within this package.
This will output a file called `plot_queries_data.svg` that compares both combinations.

If you only want to run one combination, run `npm run performance:ci` instead,
which is what the CI will run as well for continuous performance measurements.
It runs the combination in the `BENCHMARK_COMBINATION` environment variable, or `combination_0` by default.

Continuous performance results are tracked on https://github.com/comunica/comunica-performance-results.
