import {
  getBytesPerTriple,
  getThroughput,
  getTriples,
  INGESTION_MEMORY_SUFFIX,
  INGESTION_STORE_SUFFIX,
  INGESTION_TIME_SUFFIX,
} from './performanceIngestion';

/**
 * An entry of a JSON file produced by `psbr csv ghbench --detailed --failures`.
 */
export interface IGhbenchEntry {
  name: string;
  unit: string;
  /**
   * The time, or null if the query was not executed.
   */
  value: number | null;
  extra?: string;
}

/**
 * The results of a query on one side of the comparison.
 */
export interface IQuerySide {
  /**
   * The time, or undefined if all instantiations failed.
   */
  value: number | undefined;
  unit: string;
  failed: number;
  count: number;
}

/**
 * A query compared across both sides, where a side is undefined if the query is missing there.
 */
export interface IQueryRow {
  suite: string;
  query: string;
  name: string;
  head: IQuerySide | undefined;
  base: IQuerySide | undefined;
}

export interface IComparisonOptions {
  headSha: string;
  baseSha: string;
  runUrl: string;
}

/**
 * The entries of both sides, as produced by `performance-ingestion`.
 */
export interface IIngestionComparison {
  head: IGhbenchEntry[];
  base: IGhbenchEntry[];
}

const FAILURES_SUFFIX = ' - failed queries';

function isFailuresEntry(entry: IGhbenchEntry): boolean {
  return entry.name.endsWith(FAILURES_SUFFIX);
}

function getSuite(name: string): string {
  return name.split(' - ')[0];
}

function getQuery(name: string): string {
  return name.split(' - ').slice(1).join(' - ');
}

/**
 * Format a ratio with two decimals, which is below 1 if current is faster.
 * @param current The current time.
 * @param previous The previous time.
 */
export function formatRatio(current: number, previous: number): string {
  if (previous === 0) {
    return current === 0 ? '1.00' : '∞';
  }
  const hundredths = Math.round(current * 100 / previous);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
}

/**
 * Format a time with at most two decimals.
 * @param value The time.
 */
export function formatTime(value: number): string {
  return String(Number(value.toFixed(2)));
}

/**
 * Determine the failed and total instantiations per query of one side.
 * psbr omits queries that failed for all instantiations, and lists them in its failed queries entries.
 * Otherwise, the error flags per instantiation are listed in the extra field of each query.
 * @param entries The ghbench entries of one side.
 */
export function getFailures(entries: IGhbenchEntry[]): Map<string, { failed: number; count: number }> {
  const failures = new Map<string, { failed: number; count: number }>();
  for (const entry of entries.filter(isFailuresEntry)) {
    const suite = entry.name.slice(0, -FAILURES_SUFFIX.length);
    for (const part of entry.extra === 'None' ? [] : (entry.extra ?? '').split('; ')) {
      const match = /^(.*): (\d+)\/(\d+) failed$/u.exec(part);
      if (match) {
        failures.set(`${suite} - ${match[1]}`, { failed: Number(match[2]), count: Number(match[3]) });
      }
    }
  }
  for (const entry of entries.filter(entry => !isFailuresEntry(entry))) {
    if (!failures.has(entry.name)) {
      const flags = /Error: \[([^\]]*)\]/u.exec(entry.extra ?? '')?.[1];
      const errors = flags ? flags.split(',') : [];
      failures.set(entry.name, { failed: errors.filter(error => error === 'true').length, count: errors.length });
    }
  }
  return failures;
}

/**
 * Combine the entries of both sides into rows, one per query.
 * @param headEntries The ghbench entries of the pull request.
 * @param baseEntries The ghbench entries of the base commit.
 */
export function getRows(headEntries: IGhbenchEntry[], baseEntries: IGhbenchEntry[]): IQueryRow[] {
  const headTimes = new Map(headEntries.filter(entry => !isFailuresEntry(entry)).map(entry => [ entry.name, entry ]));
  const baseTimes = new Map(baseEntries.filter(entry => !isFailuresEntry(entry)).map(entry => [ entry.name, entry ]));
  const headFailures = getFailures(headEntries);
  const baseFailures = getFailures(baseEntries);
  const names = new Set([ ...headTimes.keys(), ...baseTimes.keys(), ...headFailures.keys(), ...baseFailures.keys() ]);
  return [ ...names ]
    .map(name => ({
      suite: getSuite(name),
      query: getQuery(name),
      name,
      head: getSide(headTimes, headFailures, name),
      base: getSide(baseTimes, baseFailures, name),
    }))
    .filter(row => row.head !== undefined || row.base !== undefined);
}

function getSide(
  times: Map<string, IGhbenchEntry>,
  failures: Map<string, { failed: number; count: number }>,
  name: string,
): IQuerySide | undefined {
  // Every query with a time also has an entry in the failures
  const failure = failures.get(name);
  if (!failure) {
    return undefined;
  }
  const value = times.get(name)?.value ?? undefined;
  // Queries that were not executed have no time and no failures
  if (failure.failed === 0 && value === undefined) {
    return undefined;
  }
  const allFailed = failure.failed > 0 && failure.failed === failure.count;
  return {
    value: allFailed ? undefined : value,
    unit: 'ms',
    failed: failure.failed,
    count: failure.count,
  };
}

function isOk(side: IQuerySide | undefined): side is IQuerySide & { value: number } {
  return side !== undefined && side.failed === 0;
}

function isFailing(side: IQuerySide | undefined): boolean {
  return side !== undefined && side.failed > 0;
}

/**
 * The factors and offsets in ms, of which the time of a query must exceed either to be listed.
 * The second applies to queries below 60 ms, whose times vary by large factors but small amounts.
 * On 19 pull requests that did not change query evaluation, no query exceeded them: times differed by up to
 * 2.25 times for queries of a few ms, 148 ms for a query of 130 ms, and 16% for queries of 100 s.
 */
export const TIME_THRESHOLDS = [
  { factor: 1.5, offset: 100 },
  { factor: 3, offset: 10 },
];

/**
 * Check if a query time is larger than another by more than times vary across runs of the same commit.
 * @param slower The time that may be larger.
 * @param faster The time to compare with.
 */
export function isMuchSlower(slower: number, faster: number): boolean {
  return TIME_THRESHOLDS.some(({ factor, offset }) => slower >= factor * faster + offset);
}

function formatCell(side: IQuerySide | undefined, hasSuite: boolean): string {
  if (!side) {
    return hasSuite ? 'missing' : '';
  }
  if (side.value === undefined) {
    return 'failed';
  }
  if (side.failed > 0) {
    return `\`${formatTime(side.value)}\` ${side.unit} (${side.failed} failed)`;
  }
  return `\`${formatTime(side.value)}\` ${side.unit}`;
}

function formatRow(cells: string[]): string {
  return `| ${cells.join(' | ')} |`;
}

/**
 * A query in a listing of queries per benchmark suite.
 */
interface IListedQuery {
  suite: string;
  label: string;
}

function toListedQuery(row: IQueryRow): IListedQuery {
  return { suite: row.suite, label: row.query };
}

/**
 * A metric of the ingestion tables, which is rendered with a metric derived from the number of triples.
 */
export interface IIngestionMetric {
  title: string;
  suffix: string;
  derive: (triples: number, value: number) => string | undefined;
}

function deriveBytesPerTriple(triples: number, mebibytes: number): string | undefined {
  const bytes = getBytesPerTriple(triples, mebibytes);
  return bytes === undefined ? undefined : `${formatCount(bytes)} bytes/triple`;
}

export const INGESTION_METRICS: IIngestionMetric[] = [
  {
    title: 'Ingestion time',
    suffix: INGESTION_TIME_SUFFIX,
    derive(triples, value) {
      const throughput = getThroughput(triples, value);
      return throughput === undefined ? undefined : `${formatCount(throughput)} triples/s`;
    },
  },
  {
    title: 'Memory after ingestion',
    suffix: INGESTION_MEMORY_SUFFIX,
    derive: deriveBytesPerTriple,
  },
  {
    title: 'Store size after ingestion',
    suffix: INGESTION_STORE_SUFFIX,
    derive: deriveBytesPerTriple,
  },
];

/**
 * Format an integer with thousands separators.
 * @param value An integer.
 */
export function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

function formatIngestionCell(
  entry: IGhbenchEntry | undefined,
  hasSuite: boolean,
  metric: IIngestionMetric,
): string {
  if (entry === undefined || entry.value === null) {
    return hasSuite ? 'missing' : '';
  }
  const triples = getTriples(entry);
  const derived = triples === undefined ? undefined : metric.derive(triples, entry.value);
  return `\`${formatTime(entry.value)}\` ${entry.unit}${derived === undefined ? '' : ` (${derived})`}`;
}

function formatTriplesCell(head: IGhbenchEntry | undefined, base: IGhbenchEntry | undefined): string {
  const headTriples = head ? getTriples(head) : undefined;
  const baseTriples = base ? getTriples(base) : undefined;
  if (headTriples !== undefined && baseTriples !== undefined && headTriples !== baseTriples) {
    return `${formatCount(headTriples)} (base: ${formatCount(baseTriples)})`;
  }
  const triples = headTriples ?? baseTriples;
  return triples === undefined ? '' : formatCount(triples);
}

/**
 * Render the table rows that compare an ingestion metric of both sides, one per benchmark suite.
 * @param headEntries The ingestion entries of the pull request.
 * @param baseEntries The ingestion entries of the base commit.
 * @param metric The metric to compare.
 */
export function renderIngestionRows(
  headEntries: IGhbenchEntry[],
  baseEntries: IGhbenchEntry[],
  metric: IIngestionMetric,
): string[] {
  const getSuites = (entries: IGhbenchEntry[]): Set<string> => new Set(entries.map(entry => getSuite(entry.name)));
  const getMetricEntries = (entries: IGhbenchEntry[]): Map<string, IGhbenchEntry> => new Map(entries
    .filter(entry => entry.name.endsWith(metric.suffix))
    .map(entry => [ entry.name.slice(0, -metric.suffix.length), entry ]));
  const headSuites = getSuites(headEntries);
  const baseSuites = getSuites(baseEntries);
  const head = getMetricEntries(headEntries);
  const base = getMetricEntries(baseEntries);
  return [ ...new Set([ ...head.keys(), ...base.keys() ]) ].map((suite) => {
    const headEntry = head.get(suite);
    const baseEntry = base.get(suite);
    const hasBase = baseSuites.has(suite);
    let ratio = '';
    if (typeof headEntry?.value === 'number' && typeof baseEntry?.value === 'number') {
      ratio = `\`${formatRatio(headEntry.value, baseEntry.value)}\``;
    } else if (hasBase) {
      ratio = 'n/a';
    }
    return formatRow([
      `\`${suite}\``,
      formatTriplesCell(headEntry, baseEntry),
      formatIngestionCell(headEntry, headSuites.has(suite), metric),
      formatIngestionCell(baseEntry, hasBase, metric),
      ratio,
    ]);
  });
}

/**
 * Render the tables that compare the ingestion of both sides, one per metric.
 * @param ingestion The ingestion entries of both sides.
 * @param options The commits and CI run that are compared.
 */
export function renderIngestionTables(ingestion: IIngestionComparison, options: IComparisonOptions): string {
  const header = [
    formatRow([ 'Benchmark suite', 'Triples', `Current: ${options.headSha}`, `Base: ${options.baseSha}`, 'Ratio' ]),
    '|-|-|-|-|-|',
  ];
  return INGESTION_METRICS
    .map(metric => ({ metric, rows: renderIngestionRows(ingestion.head, ingestion.base, metric) }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ metric, rows }) => `\n\n# ${metric.title}\n\n${[ ...header, ...rows ].join('\n')}`)
    .join('');
}

/**
 * The entries of both sides, as produced by `performance-requests`.
 */
export interface IRequestsComparison {
  head: IGhbenchEntry[];
  base: IGhbenchEntry[];
}

/**
 * The minimal changes in the HTTP requests of a query that are listed, in requests and relative to the base.
 * On the same commit, the requests of a query varied by up to 33 requests, which was 16% for a query with few requests.
 */
export const REQUESTS_MIN_DIFFERENCE = 50;
export const REQUESTS_MIN_RELATIVE_DIFFERENCE = 0.05;

/**
 * Check if the HTTP requests of a query changed by more than they vary across runs of the same commit.
 * @param head The requests of the pull request.
 * @param base The requests of the base commit.
 */
export function isRequestsChange(head: number, base: number): boolean {
  const difference = Math.abs(head - base);
  return difference >= REQUESTS_MIN_DIFFERENCE && difference >= REQUESTS_MIN_RELATIVE_DIFFERENCE * base;
}

function getRequestsSides(entries: IGhbenchEntry[]): Map<string, IQuerySide> {
  // The totals of the suites are left out, as they are determined again over the queries that both sides compare
  return new Map(entries.filter(entry => entry.name.includes(' - ')).map((entry) => {
    const match = /Failed: (\d+)\/(\d+)/u.exec(entry.extra ?? '');
    return [ entry.name, {
      value: entry.value ?? undefined,
      unit: entry.unit,
      failed: match ? Number(match[1]) : 0,
      count: match ? Number(match[2]) : 1,
    }];
  }));
}

function formatRequests(value: number): string {
  return `\`${formatCount(value)}\``;
}

/**
 * Render the tables that compare the HTTP requests of both sides,
 * with the totals per benchmark suite, and the queries whose requests changed.
 * @param requests The request entries of both sides.
 * @param options The commits and CI run that are compared.
 */
export function renderRequestsTables(requests: IRequestsComparison, options: IComparisonOptions): string {
  const head = getRequestsSides(requests.head);
  const base = getRequestsSides(requests.base);
  const names = [ ...new Set([ ...head.keys(), ...base.keys() ]) ];
  if (names.length === 0) {
    return '';
  }
  const baseSuites = new Set([ ...base.keys() ].map(getSuite));
  const headers = (title: string): string[] => [
    formatRow([ title, `Current: ${options.headSha}`, `Base: ${options.baseSha}`, 'Ratio' ]),
    '|-|-|-|-|',
  ];

  // Totals only include queries that succeeded on both sides
  const totalRows: string[] = [];
  const exclusions: string[] = [];
  const changedRows: string[] = [];
  let compared = 0;
  for (const suite of new Set(names.map(getSuite))) {
    const hasBase = baseSuites.has(suite);
    const suiteNames = names.filter(name => getSuite(name) === suite);
    const included = suiteNames.flatMap((name) => {
      const headSide = head.get(name);
      const baseSide = base.get(name);
      return isOk(headSide) && (!hasBase || isOk(baseSide)) ?
          [{ name, head: headSide.value, base: baseSide?.value ?? 0 }] :
          [];
    });
    const headTotal = included.reduce((sum, entry) => sum + entry.head, 0);
    const baseTotal = included.reduce((sum, entry) => sum + entry.base, 0);
    if (!hasBase) {
      totalRows.push(formatRow([ `\`${suite}\``, formatRequests(headTotal), '', '' ]));
    } else if (included.length === 0) {
      totalRows.push(formatRow([ `\`${suite}\``, '', '', 'n/a' ]));
    } else {
      totalRows.push(formatRow([
        `\`${suite}\``,
        formatRequests(headTotal),
        formatRequests(baseTotal),
        `\`${formatRatio(headTotal, baseTotal)}\``,
      ]));
      compared += included.length;
      for (const entry of included.filter(entry => isRequestsChange(entry.head, entry.base))) {
        changedRows.push(formatRow([
          `\`${entry.name}\``,
          formatRequests(entry.head),
          formatRequests(entry.base),
          `\`${formatRatio(entry.head, entry.base)}\``,
        ]));
      }
    }
    const excluded = suiteNames.filter(name => !included.some(entry => entry.name === name)).map(getQuery);
    if (excluded.length > 0) {
      exclusions.push(`\n\`${suite}\` totals exclude queries that failed or are missing on either side: ${excluded.join(', ')}`);
    }
  }

  const threshold = `at least ${REQUESTS_MIN_RELATIVE_DIFFERENCE * 100}% and ${REQUESTS_MIN_DIFFERENCE} requests`;
  let changes = '';
  if (changedRows.length > 0) {
    changes = `\n\n<details>\n<summary>Show the ${changedRows.length} of ${compared} queries whose HTTP requests changed by ${threshold}</summary>\n\n${[ ...headers('Query'), ...changedRows ].join('\n')}\n\n</details>`;
  } else if (compared > 0) {
    changes = `\n\nNone of the ${compared} queries changed its HTTP requests by ${threshold}.`;
  }
  return `\n\n# HTTP requests\n\n${[ ...headers('Benchmark suite'), ...totalRows, ...exclusions ].join('\n')}${changes}`;
}

/**
 * Render the comparison comment of a pull request.
 * @param headEntries The ghbench entries of the pull request.
 * @param baseEntries The ghbench entries of the base commit.
 * @param options The commits and CI run that are compared.
 * @param ingestion The ingestion entries of both sides, if measured.
 * @param requests The request entries of both sides, if determined.
 */
export function renderComparisonComment(
  headEntries: IGhbenchEntry[],
  baseEntries: IGhbenchEntry[],
  options: IComparisonOptions,
  ingestion?: IIngestionComparison,
  requests?: IRequestsComparison,
): string {
  const rows = getRows(headEntries, baseEntries);
  const suites = [ ...new Set(rows.map(row => row.suite)) ];
  const headSuites = new Set(headEntries.map(entry => getSuite(entry.name)));
  const baseSuites = new Set(baseEntries.map(entry => getSuite(entry.name)));
  const header = [
    formatRow([ 'Benchmark suite', `Current: ${options.headSha}`, `Base: ${options.baseSha}`, 'Ratio' ]),
    '|-|-|-|-|',
  ];

  // Totals only include queries that succeeded on both sides
  const totalRows: string[] = [];
  const exclusions: string[] = [];
  for (const suite of suites) {
    const hasBase = baseSuites.has(suite);
    const suiteRows = rows.filter(row => row.suite === suite);
    const included = suiteRows.flatMap(row => isOk(row.head) && (!hasBase || isOk(row.base)) ?
        [{ row, head: row.head.value, base: row.base?.value ?? 0 }] :
        []);
    const headTotal = included.reduce((sum, entry) => sum + entry.head, 0);
    const baseTotal = included.reduce((sum, entry) => sum + entry.base, 0);
    if (!hasBase) {
      totalRows.push(formatRow([ `\`${suite}\``, `\`${formatTime(headTotal)}\` ms`, '', '' ]));
    } else if (included.length === 0) {
      totalRows.push(formatRow([ `\`${suite}\``, '', '', 'n/a' ]));
    } else {
      totalRows.push(formatRow([
        `\`${suite}\``,
        `\`${formatTime(headTotal)}\` ms`,
        `\`${formatTime(baseTotal)}\` ms`,
        `\`${formatRatio(headTotal, baseTotal)}\``,
      ]));
    }
    const excluded = suiteRows.filter(row => !included.some(entry => entry.row === row)).map(row => row.query);
    if (excluded.length > 0) {
      exclusions.push(`\n\`${suite}\` totals exclude queries that failed or are missing on either side: ${excluded.join(', ')}`);
    }
  }

  // Queries that succeeded on both sides, labeled with their ratio
  const timed = rows.flatMap(row => isOk(row.head) && isOk(row.base) ?
      [{
        suite: row.suite,
        label: `${row.query} (\`${formatRatio(row.head.value, row.base.value)}\`)`,
        head: row.head.value,
        base: row.base.value,
      }] :
      []);
  const threshold = (slower: string, faster: string): string => `${slower} time ≥ ${TIME_THRESHOLDS
    .map(({ factor, offset }) => `${factor} × ${faster} time + ${offset} ms`)
    .join(' or ')}`;
  // Queries with failures per side, for suites that both sides ran
  const compared = rows.filter(row => headSuites.has(row.suite) && baseSuites.has(row.suite));
  const sections: [string, IListedQuery[]][] = [
    [
      `:warning: Queries slower in this pull request (${threshold('current', 'base')})`,
      timed.filter(entry => isMuchSlower(entry.head, entry.base)),
    ],
    [
      `:rocket: Queries faster in this pull request (${threshold('base', 'current')})`,
      timed.filter(entry => isMuchSlower(entry.base, entry.head)),
    ],
    [
      ':warning: Queries failing in this pull request, but not on the base',
      compared.filter(row => isFailing(row.head) && !isFailing(row.base)).map(toListedQuery),
    ],
    [
      ':white_check_mark: Queries failing on the base, but not in this pull request',
      compared.filter(row => !isFailing(row.head) && isFailing(row.base)).map(toListedQuery),
    ],
    [
      ':x: Queries failing on both sides',
      compared.filter(row => isFailing(row.head) && isFailing(row.base)).map(toListedQuery),
    ],
  ];
  const listings = sections
    .filter(([ , queries ]) => queries.length > 0)
    .map(([ title, queries ]) => `${title}:\n${suites
      .filter(suite => queries.some(query => query.suite === suite))
      .map(suite => `- \`${suite}\`: ${queries.filter(query => query.suite === suite).map(query => query.label).join(', ')}`)
      .join('\n')}`)
    .join('\n\n');

  const detailRows = rows.map((row) => {
    const hasBase = baseSuites.has(row.suite);
    let ratio = '';
    if (isOk(row.head) && isOk(row.base)) {
      ratio = `\`${formatRatio(row.head.value, row.base.value)}\``;
      if (isMuchSlower(row.head.value, row.base.value)) {
        ratio += ' :warning:';
      } else if (isMuchSlower(row.base.value, row.head.value)) {
        ratio += ' :rocket:';
      }
    } else if (hasBase) {
      ratio = 'n/a';
    }
    return formatRow([
      `\`${row.name}\``,
      formatCell(row.head, headSuites.has(row.suite)),
      formatCell(row.base, hasBase),
      ratio,
    ]);
  });

  return [
    '<!-- performance-comparison -->\n\n# Benchmarks total results\n\n',
    [ ...header, ...totalRows, ...exclusions ].join('\n'),
    listings ? `\n\n${listings}` : '',
    '\n\n<details>\n<summary>Show detailed results</summary>\n\n',
    [ ...header, ...detailRows ].join('\n'),
    '\n\n</details>',
    requests ? renderRequestsTables(requests, options) : '',
    ingestion ? renderIngestionTables(ingestion, options) : '',
    `\n\nMeasured by [this CI run](${options.runUrl}).\n`,
  ].join('');
}
