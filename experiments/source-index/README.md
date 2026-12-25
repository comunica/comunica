# Source index experiment

Which kind of lightweight index lets a federated SPARQL engine such as Comunica pick relevant public
SPARQL endpoints for a query, without the user naming any sources?

This directory holds a one-off experiment, not a service. All tables are in [`RESULTS.md`](RESULTS.md).

## Outcome in short

- A predicate plus class index is cheap, small and reliable, and it is enough to answer
  "which endpoints have predicate X or class Y". It is not enough to make whole queries cheap.
- IRI prefix information per predicate is what makes whole queries cheap, but it can only be extracted
  remotely from a minority of endpoints.
- No variant met all three criteria that were fixed before the run (extractable from at least 80% of
  endpoints, at most 15 candidate sources per query at the 90th percentile, no ground-truth source missed).

## Method

1. **Seeds** (`src/seeds.ts`): endpoint URLs from the IndeGx catalogs, the SPARQLES list and the endpoints
   named in SIB's `sparql-examples`, tested with one `ASK` query each.
2. **Crawl** (`src/crawl.ts`): each live endpoint is queried through Comunica (`type: 'sparql'` source, one
   HTTP request per query, 60 s timeout, one request at a time per host) for predicates, classes, IRI
   prefixes per predicate, IRI ranges per predicate, and class-predicate pairs.
3. **Index** (`src/index-build.ts`): per-source layers. A layer whose query timed out, failed or was
   truncated is treated as missing.
4. **Workload** (`src/workload.ts`): the 1,323 SIB example queries are parsed with Traqula into 8,522 triple
   patterns. The endpoint a pattern was written for (the query target, or the enclosing `SERVICE`) is its
   ground truth.
5. **Simulation** (`src/simulate.ts`): for every query and index variant, the sources that the index would
   keep per pattern. No query is executed against the endpoints in this step.
6. **Validation** (`src/validate.ts`): about 1,000 sampled index decisions are checked with live `ASK` queries.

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

## Findings

Numbers are from the run on 2026-12-25.

### Endpoints

- 857 distinct endpoint URLs are known from the three seed lists. 147 answered an `ASK` (17%), 145 hold data.
- Of the IndeGx catalog, 25% is alive. Of the SPARQLES list, 5%.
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
- A full crawl took a median of 216 s per endpoint, about 30 minutes of wall time at 24 hosts in parallel.

### Size

Every layer fits on a static host: predicates 1.2 MB, classes 2.3 MB, prefixes 0.15 MB and ranges 0.34 MB,
all gzipped, for 145 sources.

### Selectivity per triple pattern

- More than 99% of the 137,207 predicates occur in at most 5 sources.
- Under D, the median pattern has 1 candidate source out of 110.
- 11% of the patterns still go to more than half of all sources. They use `rdfs:label`, `rdfs:comment`,
  `rdf:type` without a class, `skos:prefLabel` or a variable predicate.

### Selectivity per query

Candidate sources per query (median), over queries whose ground-truth endpoints are all in the universe:

| Universe | Sources | Queries | A | C | D | F | R | H |
|---|---|---|---|---|---|---|---|---|
| Sources with predicates and classes | 110 | 465 | 110 | 106 | 75 | 71 | 65 | 65 |
| Sources that also have ranges | 62 | 193 | 62 | 42 | 40 | 31 | 21 | 11 |
| Sources that also have prefixes | 40 | 73 | 40 | 38 | 27 | 7 | 16 | 7 |

- One generic pattern is enough to send a query to most sources, so D alone leaves a median of 75 sources.
- Where every source has prefix information, F brings the median from 27 to 7, and the share of queries with
  at most 15 sources from 23% to 82%.
- In the realistic first row, 47 of the 110 sources lack prefix information and must be treated as
  "may join with anything". That cancels most of the gain. The large endpoints that most queries join with
  (UniProt, Bgee, OMA, Wikidata) are among them.
- Authorities (Fa) performed the same as full prefixes (F) on this workload.
- A source without a predicate list has to match every pattern. There are 32 of them, so listing them adds
  32 candidates to every query.

### Correctness

- 0 of 496 sampled exclusions were wrong.
- 19 ground-truth patterns were sent away from their own endpoint. 17 of them have no match there (stale
  example queries, or virtual predicates such as IDSM's `sachem:substructureSearch`). 2 are real index
  errors: UniProt and STRING each omit one predicate from their own predicate listing.
- The join-aware pruning of F, R and H removed no source that had a real match.
- For patterns with a bound subject or object, 86% of the sources that D keeps have no match. H removes 38%
  of those; an `ASK` at query time removes the rest.

### Unsound shortcuts

- G reduced the mean but not the median, and missed 5 ground-truth patterns at WikiPathways.
- The locality heuristic (L, HL) cuts the median from 75 to 3 sources, but misses 16% to 20% of the
  ground-truth patterns in federated queries, against 2.6% for D. It is not usable as a default.

## Recommendation

1. Build the index from predicates and classes for every source, plus IRI prefixes per predicate where the
   scan completes and the IRI range where it does not (variant H). Leave out vocabulary namespaces (B) and
   class-predicate pairs (G).
2. List only sources with a complete predicate list. Publish the others separately as known but unprofiled.
3. Treat prefix coverage of the large endpoints as the main open problem. Candidates, none tested here:
   longer timeouts, a hand-maintained `void:uriSpace` for the 20 or so largest endpoints, and sampling.
4. In the engine, assign sources per pattern instead of per query, and confirm patterns that have a bound
   subject or object with `ASK`.

## Limits

- The workload is life-science only, and only 465 to 517 of its queries target endpoints that are still alive.
- One snapshot: nothing here measures availability or index drift over time.
- 52 endpoints on non-standard ports could not be reached from the experiment environment.
- The 5-minute budget per endpoint from the plan was not enforced. The median was 3.6 minutes and the 90th
  percentile 5.6 minutes, plus up to 2 minutes for the range queries.
- The simulation counts candidate sources. It does not run the queries, so it says nothing about run time.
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
node src/report.ts                # RESULTS.md
```

Requires Node 22.18 or later, which runs TypeScript directly. Paths to the IndeGx and `sparql-examples`
checkouts are constants at the top of `src/seeds.ts` and `src/workload.ts`.
The raw crawl output is not committed because of its size (19 MB).
