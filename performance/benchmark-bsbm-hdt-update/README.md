# Benchmark BSBM HDT Update

This internal package benchmarks SPARQL updates in Comunica HDT using the [Explore and Update use case](http://wbsg.informatik.uni-mannheim.de/bizer/berlinsparqlbenchmark/spec/ExploreAndUpdateUseCase/index.html) of the [BSBM](http://wbsg.informatik.uni-mannheim.de/bizer/berlinsparqlbenchmark/) benchmark,
through the `exploreAndUpdate` use case of the [jbr BSBM experiment](https://github.com/rubensworks/jbr.js/tree/master/packages/experiment-bsbm).

It runs the same queries over the same dataset as [`benchmark-bsbm-file-update`](../benchmark-bsbm-file-update),
of which the README explains the query mix.

As an HDT file can not be updated, the endpoint creates an [HDT dataset](https://github.com/rubensworks/hdt.js#updatable-datasets) from `generated/dataset.nt` in `generated/dataset-hdt/`,
which it uses as both the source and the destination of the updates.
Such a dataset writes the triples that an update inserts into a new HDT file, and the positions of the triples that it deletes into deletion files,
as a new generation of the dataset that is synchronized to disk.
As Comunica deletes and inserts separately, a `DELETE`/`INSERT` writes two generations, but BSBM has none.
After an update, the dataset merges every 4 HDT files of a similar size into one,
and all its files into one once it has more than 10, or once the other files and the deletions from the largest one hold more than 10% of its remaining triples.
Updates wait for these merges, so with the small updates of BSBM, some inserts include merging small files.
This is done by `performance-endpoint-hdt` of [`@comunica/utils-monorepo`](../../packages/utils-monorepo),
which starts the SPARQL endpoint of [`@comunica/query-sparql-hdt`](../../engines/query-sparql-hdt) over it, with updates enabled.
As restarting its worker after a timeout would create the dataset again, which reverts all updates, the endpoint stops instead, which fails the benchmark.

Run the benchmark locally by running `npm run performance` from within this package.
This will output a file called `plot_queries_data.svg` that visualizes the performance.
Unlike the other benchmarks, it does not compare with the latest published release,
as the endpoint has to be started from the monorepo.

If you only want to run what the CI runs, use `npm run performance:ci` instead.

Continuous performance results are tracked on https://github.com/comunica/comunica-performance-results.
