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
- Prototypes of three engine-side fixes each repair their own defect, but together they do not make the
  queries finish: correct answers went from 2 to 3 of 23 on hand-picked endpoints and from 1 to 3 of 37 on the
  top three ranked sources.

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
10. **Fix prototypes** (`src/fixes.ts`): three changes to the engine, applied at run time, with controlled checks
    (`src/fix-check.ts`), an offline audit (`src/void-audit.ts`) and reruns of the workload (`src/fix-experiment.ts`).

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

### Prototypes of three engine-side fixes

The prototypes change a Comunica 5.6.1 engine at run time. They are not changes to the Comunica packages.

| Fix | Prototype | Repairs its own defect? |
|---|---|---|
| 1 | A VoID class partition without `void:entities` no longer means "no instances" | Yes |
| 2 | A source that fails, or that does not describe itself within 8 seconds, is treated as empty | Yes |
| 3 | A join over patterns with several sources is split into a union of joins, so that one source gets all its patterns as one query | Partly |

**Fix 1.**
- The query from item 3 above returns 3 rows instead of 0.
- 9 of the 104 sources publish a VoID description that Comunica uses. For 5 of them (UniProt, Rhea,
  SwissLipids, HAMAP, Wikidata), stock Comunica treats every class as absent: 2,362 classes in total. With the
  fix, none.
- Not covered: classes and predicates that a description leaves out. `ldf.fi/ww1lod` omits 44 of its 86 classes
  and 111 of its 187 predicates, and Rhea, HAMAP and SwissLipids omit 2 predicates each. Comunica drops the
  source for those too. A stricter variant that checks every zero with an `ASK` removes all of them.

**Fix 2.**
- With a second source that answers HTTP 500, HTTP 403 or a network error, stock Comunica fails the query.
  With the fix it returns the rows of the working source.
- In 111 workload runs with the fix, none ended on an endpoint error. A median of 0 sources per run were
  dropped (maximum 7), and 38 runs had a source that rejected single requests.
- A time limit on source descriptions turned out to be needed. Comunica fetches the description of every
  source before planning. With 90 sources, two unreachable hosts held the query up for more than 30 seconds,
  and Wikidata's description is 19.6 MB.

**Fix 3.**
- A first version kept every combination of sources, which gives 2^n terms for n patterns. It was stopped
  after 15 queries (median 17 terms per run, maximum 59).
- The version that was measured takes all patterns from the source that matches most of them in one term, and
  covers the remaining combinations with one term per pattern. It repeats this once for a second source.
- Check query over UniProt and Rhea, three attempts: without fixes it timed out each time, with fixes 1 and 3
  it finished twice (42 and 33 seconds) and timed out once.

**Workload.** 39 queries (23 federated, 16 single-endpoint), one at a time per process, 45 seconds, at most
1,500 requests per run. "Correct" includes the same rows with duplicates, and valid rows for a `LIMIT` query.

| Sources | Runs | Stock | Fix 1 | Fixes 1 and 2 | Fixes 1 and 3 | Fixes 1, 2 and 3 |
|---|---|---|---|---|---|---|
| Ground-truth endpoints: correct | 23 | 2 | 2 | | 3 | |
| Ground-truth endpoints: finished with no rows | 23 | 9 | 5 | | 6 | |
| Top three ranked sources: correct | 37 | 1 | | 1 | | 3 |
| Top three ranked sources: finished with no rows | 37 | 13 | | 12 | | 7 |
| All selected sources: correct | 37 | 0 | | | | 1 |

- Fix 3 gained 2 queries and lost 1 on the ground-truth endpoints, and gained 3 and lost 1 on the top three sources.
- Fix 1 turned wrong empty answers into timeouts, not into answers.
- Of the 16 web client examples, 7 were correct on the top three sources with and without the fixes. On all
  selected sources, 3 were correct without the fixes and 2 with them.
- The index-informed pruning of terms acted in 5 of the 34 runs where it could, because the large endpoints
  have no IRI prefix data.

Why most queries still fail with all three fixes:

1. **Endpoints hold copies of each other's data.** UniProt serves the Rhea graph, and GlyCosmos serves
   Cellosaurus data. Every combination of sources then has matches. Stock Comunica returned 57,360 rows for a
   query with 14,340 answers, and counts in aggregates are multiplied. No split of the join helps here. The
   engine needs to know that one source contains the other.
2. **A generic pattern over many sources floods the endpoints.** One run sent 9,442 requests in 45 seconds
   while binding intermediate results into `rdfs:subClassOf` at 80 sources.
3. **Blank nodes do not join across requests.** A query whose patterns share a blank node returns nothing
   unless all those patterns reach the endpoint as one query. Fix 3 repaired at least one such query at
   Cellosaurus.
4. **`VALUES` clauses and aggregates stay on the client**, so selective constants do not reach the endpoint.
   The prototype attaches `VALUES` to a source group. Aggregates are not handled.
5. **4 of the 6 wrong answers that remain** use IDSM's virtual search predicates, which no source list can express.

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
4. Fix the engine side before building more index. The VoID estimator and the handling of failing sources
   are small, verified changes. Splitting joins is not enough by itself: it needs cost estimates, and the
   engine needs to know which sources contain copies of other sources.
5. Record in the index which sources hold a copy of another source's data.
6. Add the WU catalogue and the DBpedia KG catalog as seed lists.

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
- Without fix 2, the harness answers for a failing endpoint in its HTTP layer. An endpoint that fails one
  request with a server error then counts as empty for the rest of the run. This made at least one stock run
  return no rows where fix 2 returned the correct rows, and it can have affected "no correct row" outcomes in
  the first execution runs as well.
- The fix prototypes were measured on 39 queries and 16 web client examples, once each. Differences of one
  or two queries are within what a rerun can change.
- The first execution runs put too much load on the endpoints: UniProt answered HTTP 400 for about an hour
  afterwards. Later runs were limited to one query at a time per process and 1,500 requests per run.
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
node src/void-audit.ts            # data/void-audit.json
node src/fix-check.ts             # data/fix-check.json
export TIMEOUT_MS=45000 REQUEST_CAP=1500
KIND=federated OUT=data/fix-experiment-a.json node src/fix-experiment.ts
KIND=single MAX=16 OUT=data/fix-experiment-s.json node src/fix-experiment.ts 0/2
WEBCLIENT=1 OUT=data/fix-webclient.json node src/fix-experiment.ts
node src/report.ts                # RESULTS.md
```

Requires Node 22.18 or later, which runs TypeScript directly. Paths to the IndeGx and `sparql-examples`
checkouts are constants at the top of `src/seeds.ts` and `src/workload.ts`.
The raw crawl output is not committed because of its size (19 MB).
