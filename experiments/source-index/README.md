# Source index experiment

Which kind of lightweight index lets a federated SPARQL engine such as Comunica pick relevant public
SPARQL endpoints for a query, without the user naming any sources?

This directory holds a one-off experiment, not a service. All tables are in [`RESULTS.md`](RESULTS.md).

## Outcome in short

- A predicate plus class index is cheap, small and reliable. It answers "which endpoints have predicate X or
  class Y" well: the median triple pattern has one candidate source.
- It does not make whole queries cheap. One generic pattern such as `rdfs:label` sends a query to most sources.
  IRI prefix information fixes that, but it can only be extracted from a minority of endpoints.
- Run end to end through Comunica 5.6.1, index-selected sources answered almost none of the test queries within
  45 seconds. The engine is the bottleneck, not the index: Comunica also failed on most federated queries when it
  was given the correct endpoints by hand.
- An unsound shortcut ("if one source can answer both sides of a join, use only that source") answered about a
  fifth of the life-science queries and 11 of 17 web client examples.
- Ranking candidate sources by how many of the query's patterns they can match puts the right endpoints in the
  top 3 for 87% of the queries. PageRank and source size do not.

## Method

1. **Seeds** (`src/seeds.ts`): endpoint URLs from the IndeGx catalogs, the SPARQLES list and the endpoints
   named in SIB's `sparql-examples`, tested with one `ASK` query each.
2. **Crawl** (`src/crawl.ts`): each live endpoint is queried through Comunica (`type: 'sparql'` source, one
   HTTP request per query, 60 s timeout, one request at a time per host) for predicates, classes, IRI
   prefixes per predicate, IRI ranges per predicate, and class-predicate pairs.
3. **Index** (`src/index-build.ts`): per-source layers. A layer whose query timed out, failed or was
   truncated is treated as missing. Endpoints with identical predicate and class lists are merged.
4. **Workload** (`src/workload.ts`): the 1,323 SIB example queries are parsed with Traqula into 8,522 triple
   patterns. The endpoint a pattern was written for (the query target, or the enclosing `SERVICE`) is its
   ground truth.
5. **Simulation** (`src/simulate.ts`): for every query and index variant, the sources that the index would
   keep per pattern. No query is executed against the endpoints in this step.
6. **Validation** (`src/validate.ts`): about 1,000 sampled index decisions are checked with live `ASK` queries.
7. **Execution** (`src/execute.ts`): 98 queries are run through Comunica with their `SERVICE` clauses removed,
   as a query plus a list of sources, and compared with the query as written at its own endpoint.
8. **Web client examples** (`src/webclient.ts`): the same for the example queries of query.comunica.dev.
9. **Ranking** (`src/rank.ts`): position of the ground-truth endpoint under several source rankings.

### Index variants

| Variant | Content | Sound |
|---|---|---|
| A | No index: every source for every pattern | yes |
| B | Vocabulary namespaces per source | yes |
| C | Predicates per source | yes |
| D | C plus classes per source | yes |
| E | D plus subject and object IRI prefixes per source | yes |
| Fa | D plus IRI authorities (host names) per source and predicate | yes |
| F | D plus IRI prefixes per source and predicate, with join-aware pruning | yes |
| R | D plus one common IRI prefix per source and predicate, from `MIN` and `MAX` of the IRIs | yes |
| H | F where its scan completed, else R | yes |
| G | D plus class-predicate pairs | no |
| L, HL | D or H plus "if one source can answer both sides of a join, use only that source" | no |

R, H, L and HL were added during the experiment, after the prefix scan of F turned out to time out on
most endpoints.

### Execution modes

| Mode | Sources | Source assignment |
|---|---|---|
| reference | The query as written, `SERVICE` clauses included, at its own endpoint | by the endpoint |
| oracle | The ground-truth endpoints | Comunica's own: every pattern to every source, then pruning |
| list | The sources that variant H selects for the query | Comunica's own |
| pattern | The same sources | each pattern only to the sources H selects for it |
| local | The same sources | as `pattern`, with variant HL |

`pattern` and `local` replace the `run` method of Comunica's `assign-sources-exhaustive` actor at run time.

## Findings

The crawl ran on 2026-12-25, the execution runs on 2026-12-26.

### Endpoints

- 857 distinct endpoint URLs are known from the three seed lists. 147 answered an `ASK` (17%), 145 hold data.
- Of the IndeGx catalog, 25% is alive. Of the SPARQLES list, 5%.
- 6 endpoints are a second URL for the same data (UniProt, Wikidata, LOV, ORKG, Muziekweb, Cervantes), which
  leaves 139 sources. 104 of them have complete predicate and class lists.
- 11 of the 40 endpoints used in the maintained SIB examples were not reachable. neXtProt, the target of
  775 of the 1,323 example queries, has been retired and redirects to an archive page.

### What can be extracted (145 endpoints, 60 s per query)

| Layer | Endpoints with a complete result |
|---|---|
| Predicates | 113 (78%) |
| Classes | 127 (88%) |
| Predicates and classes | 110 (76%) |
| Class-predicate pairs | 80 (55%) |
| IRI ranges per predicate (subjects) | 65 (45%) |
| IRI prefixes per predicate (subjects) | 40 (28%) |

- The prefix scan fails mostly by timeout, also on endpoints that count their predicates in under 20 s.
- The range query completes on 62% more endpoints than the prefix scan and agrees with it:
  1 of 599,448 (predicate, namespace) pairs fell outside the range prefix.
- Only 14 endpoints (10%) serve VoID property partitions themselves, and 8 (6%) serve `void:uriSpace`.
- DBpedia's endpoint could not be profiled. It caps results at 10,000 rows and cuts paged scans off.
- A full crawl took a median of 216 s per endpoint, about 30 minutes of wall time at 24 hosts in parallel.

### Size

Every layer fits on a static host: predicates 1.0 MB, classes 2.2 MB, prefixes 0.14 MB and ranges 0.29 MB,
all gzipped, for 139 sources.

### Selectivity per triple pattern

- 94% of the 137,207 predicates occur in one source, and more than 99% in at most 5.
- Under D, the median pattern has 1 candidate source out of 104.
- 11% of the patterns still go to more than half of all sources. They use `rdfs:label`, `rdfs:comment`,
  `rdf:type` without a class, `skos:prefLabel` or a variable predicate.

### Selectivity per query

Candidate sources per query (median), over queries whose ground-truth endpoints are all in the universe:

| Universe | Sources | Queries | A | C | D | F | R | H |
|---|---|---|---|---|---|---|---|---|
| Sources with predicates and classes | 104 | 465 | 104 | 100 | 70 | 67 | 60 | 60 |
| Sources that also have ranges | 58 | 193 | 58 | 38 | 36 | 28 | 19 | 9 |
| Sources that also have prefixes | 39 | 73 | 39 | 37 | 26 | 6 | 15 | 6 |

- One generic pattern is enough to send a query to most sources, so D alone leaves a median of 70 sources.
- Where every source has prefix information, F brings the median from 26 to 6, and the share of queries with
  at most 15 sources from 23% to 82%.
- In the realistic first row, 45 of the 104 sources lack prefix information and must be treated as
  "may join with anything". That cancels most of the gain. The large endpoints that most queries join with
  (UniProt, Bgee, OMA, Wikidata) are among them.
- Authorities (Fa) performed the same as full prefixes (F) on this workload.
- A source without a predicate list has to match every pattern. There are 32 of them, so listing them adds
  32 candidates to every query.

### Correctness of the index

- 0 of 496 sampled exclusions were wrong.
- 19 ground-truth patterns were sent away from their own endpoint. 17 of them have no match there (stale
  example queries, or virtual predicates such as IDSM's `sachem:substructureSearch`). 2 are real index
  errors: UniProt and STRING each omit a predicate from their own `SELECT DISTINCT ?p` answer. At UniProt
  the predicate occurs only in its VoID graph.
- The join-aware pruning of F, R and H removed no source that had a real match.
- For patterns with a bound subject or object, 86% of the sources that D keeps have no match. H removes 38%
  of those; an `ASK` at query time removes the rest.

### Unsound shortcuts in the simulation

- G reduced the mean but not the median, and missed 5 ground-truth patterns at WikiPathways.
- The locality heuristic (L, HL) cuts the median from 70 to 2 sources, but misses 16% to 20% of the
  ground-truth patterns in federated queries, against 2.6% for D.

### Running the queries through Comunica

98 of the 464 answerable `SELECT` and `ASK` queries were run: all 53 federated ones and 45 random others.
72 reference runs succeeded, 15 timed out and 11 failed at their own endpoint. 9 returned no rows and are
left out, which leaves 63 queries. The index selected 2 to 10 sources for 9 of them, more than 10 for 52,
none for 2, and never exactly one.

Queries with the same rows as the reference:

| Mode | Comunica as shipped | Endpoint self-descriptions hidden |
|---|---|---|
| oracle (federated queries only) | 1 of 23 | 1 of 24 |
| list | 0 of 61 | 0 of 62 |
| pattern | 1 of 61 | 0 of 62 |
| local | 11 of 61 | 14 of 62 |

Most other runs timed out. `local` also returned no correct row for 16 and 10 queries.

Why it fails:

1. **Joins are not pushed to the endpoints.** As soon as a pattern has two candidate sources, Comunica cannot
   send a group of patterns to one endpoint and joins on the client. On these endpoints that means
   downloading patterns with millions of matches.
2. **Partial copies have the same effect as generic predicates.** GlyCosmos holds 3,995 triples with
   UniProt's `up:annotation`, so that pattern has two candidates and UniProt's patterns are no longer sent
   as one group.
3. **Comunica drops UniProt wrongly.** With UniProt and one other endpoint as sources,
   `SELECT * WHERE { ?u a <http://purl.uniprot.org/core/Protein> } LIMIT 3` returns nothing and no query is
   sent to UniProt. Returning HTTP 404 for the request that fetches UniProt's service description makes it
   return 3 rows. Cause: UniProt's VoID class partitions carry `void:triples` but no `void:entities`.
   `getClassPartitionEntities` in `actor-rdf-metadata-extract-void` then returns 0, the estimate is marked
   exact, and `prune-empty-source-operations` trusts a zero without an `ASK`.
4. **One failing endpoint fails the query.** Comunica has no way to drop a failing SPARQL source. In a first
   attempt, 7 index-driven runs among the first 14 queries ended on an HTTP 403 from one endpoint. The runs
   above therefore answer for a failing endpoint with an empty result. A median of 5 of 58 contacted
   endpoints failed per run.
5. **`SERVICE` clauses carry meaning that a source list does not.** Subqueries inside a `SERVICE` clause, and
   virtual predicates such as IDSM's similarity search, only work when their group reaches one endpoint.

### Example queries of the Comunica web client

- Of the 45 SPARQL examples on query.comunica.dev, 30 use only datasources that have a SPARQL endpoint in the
  index. 15 use a Triple Pattern Fragments interface or a document that has no such endpoint, or no datasource.
- 23 examples query DBpedia through Triple Pattern Fragments. DBpedia's endpoint has no predicate list, so it
  was added with its class list only and matches every predicate.
- For the 30 examples, H selects at most 5 sources for 10, 8 sources for 1 and 27 or more for 19. The
  usual cause is an `rdfs:label` pattern, which 85 sources can match. HL selects at most 4 sources for 26.
- 17 examples return rows when Comunica runs them on the intended endpoint. Against that result, `list`
  returned the same rows for 3, `pattern` for 4 and `local` for 11. The others timed out, apart from one
  query with a `LIMIT` and one wrong answer.
- 6 DBpedia examples return nothing on today's DBpedia endpoint, probably because they were written for the
  2016 data.

### Ranking the candidate sources

451 queries, 104 sources. A ranking is judged by how many top-ranked sources are needed to include every
ground-truth endpoint of a query.

| Ranking | Top 1 | Top 3 | Top 5 | Median |
|---|---|---|---|---|
| Source size (triples) | 1% | 8% | 16% | 48 |
| PageRank over IRI links between sources | 5% | 7% | 16% | 34 |
| Query coverage (number of patterns the source can match) | 46% | 87% | 93% | 2 |
| Query coverage, ties broken at random | 62% | 89% | 93% | 1 |
| Query coverage, ties broken by PageRank | 74% | 88% | 93% | 1 |

- A ranking that does not look at the query cannot know which source the query is about.
- PageRank helps only to break ties. The link graph behind it is weak: it comes from IRI prefixes, which 65
  of the 104 sources have, and the largest endpoints are not among them.
- The ground truth favours the large life-science endpoints, so these numbers are optimistic for other domains.

### Related catalogues

- **DBpedia KG catalog** (kg-catalog.dbpedia.org): 53 graphs, 15 with an endpoint, mostly dumps. It holds no
  predicate or class lists. 8 of its endpoints were new to this experiment and alive.
- **WU catalogue** (catalogue.ai.wu.ac.at): 822 endpoints, with VoID property partitions for 59 and class
  partitions for 73. Its property lists are partial (13,203 for Wikidata against 68,308 here), it has no IRI
  prefixes, and its last probe dates from 2026-03-05. It lists 330 endpoints that were not in the seed list
  here, of which 149 answered an `ASK`.

## Recommendation

1. Build the index from predicates and classes with counts for every source, plus IRI prefixes per predicate
   where the scan completes and the IRI range where it does not (variant H). Merge endpoints that serve the
   same data. Leave out vocabulary namespaces (B) and class-predicate pairs (G).
2. List only sources with a complete predicate list. Publish the others separately as known but unprofiled.
3. Use the index first to suggest sources, ranked by query coverage, and let the user or an explicit option
   pick the top few. Automatic federation over everything the index returns does not work with Comunica today.
4. Fix the engine side before building more index: tolerate failing sources, fix the wrong pruning of
   UniProt, and send a group of patterns to every source that can answer the whole group.
5. Add the WU catalogue and the DBpedia KG catalog as seed lists.

## Limits

- The workload is life-science only, and only 465 to 517 of its queries target endpoints that are still alive.
- One snapshot: nothing here measures availability or index drift over time.
- 52 endpoints on non-standard ports could not be reached from the experiment environment.
- The 5-minute budget per endpoint from the plan was not enforced. The median was 3.6 minutes and the 90th
  percentile 5.6 minutes, plus up to 2 minutes for the range queries.
- The validation ran before duplicate endpoints were merged.
- Execution runs had a 45 second limit and at most 2 concurrent requests per host per run. A rerun with
  120 seconds and 8 requests per host produced no usable data: UniProt answered every request with HTTP 400
  from then on. The load of the earlier runs may have caused that.
- The SIB queries are heavy analytical queries on very large endpoints. The web client examples are lighter
  and did better.
- The index covers SPARQL endpoints only, not Triple Pattern Fragments interfaces or documents.
- Patterns inside `FILTER EXISTS` and bindings from `VALUES` are ignored by the pattern extraction.

## Reproducing

```bash
npm install
node src/seeds.ts                 # data/seeds.json
node src/crawl.ts                 # data/crawl/*.json.gz, resumable
node src/crawl.ts --add RS,RO     # IRI range queries
node src/index-build.ts           # data/index.json.gz, data/index-sizes.json
node src/workload.ts              # data/workload.json
node src/simulate.ts              # data/results.json
node src/validate.ts              # data/validation.json
node src/rank.ts                  # data/ranking.json
node src/execute.ts 45            # data/execution.json, resumable
NO_SD=1 OUT=data/execution-nosd.json node src/execute.ts 45
node src/webclient.ts             # data/webclient.json
node src/webclient.ts --run       # data/webclient-execution.json
node src/report.ts                # RESULTS.md
```

Requires Node 22.18 or later, which runs TypeScript directly. Paths to the IndeGx and `sparql-examples`
checkouts are constants at the top of `src/seeds.ts` and `src/workload.ts`.
The raw crawl output is not committed because of its size (19 MB).
