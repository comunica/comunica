// eslint-disable-next-line import/no-nodejs-modules
import { readdirSync, readFileSync } from 'node:fs';

// eslint-disable-next-line import/no-nodejs-modules
import { join } from 'node:path';

// eslint-disable-next-line import/no-nodejs-modules
import { isDeepStrictEqual } from 'node:util';

import { cell, commitLink, MAX_REPORT_LENGTH, renderTable } from './architectureImpact';

/**
 * The outcome of explaining one query.
 */
export interface IQueryPlanResult {
  /**
   * The time in ms to explain the query, which includes executing it.
   */
  ms: number;
  plan?: unknown;
  timeout?: true;
  error?: string;
}

/**
 * The output of `query-plans explain`: per query id, its result.
 */
export interface IQueryPlanRun {
  results: Record<string, IQueryPlanResult>;
}

export interface IQuery {
  id: string;
  query: string;
}

export interface IQuerySource {
  type: string;
  value: string;
}

export interface IExplainOptions {
  sources: IQuerySource[];
  /**
   * The timeout per query in ms.
   */
  timeout: number;
  /**
   * If the HTTP cache is invalidated before each query, as the Comunica command line does with -i.
   */
  invalidateCache: boolean;
}

/**
 * The parts of a Comunica query engine that explaining queries needs.
 */
export interface IExplainingEngine {
  queryBoolean: (query: string, context: Record<string, unknown>) => Promise<boolean>;
  explain: (query: string, context: Record<string, unknown>, mode: string) => Promise<{ data: unknown }>;
  invalidateHttpCache: () => Promise<unknown>;
}

/**
 * How the plan of a query changed: its operators, only its patterns and variables, only its estimates,
 * its outcome (a plan, timeout or error), or whether the query exists.
 */
export type QueryPlanChange = 'operators' | 'patterns' | 'estimates' | 'outcome' | 'added' | 'removed';

export interface IQueryPlanChange {
  id: string;
  change: QueryPlanChange;
  head?: IQueryPlanResult;
  base?: IQueryPlanResult;
}

export interface IQueryPlanComparison {
  /**
   * The name of the compared benchmark combination, such as `COUNT`.
   */
  name: string;
  changes: IQueryPlanChange[];
}

export interface IQueryPlanReportOptions {
  headSha: string;
  baseSha: string;
  /**
   * The URL of the CI run that explained the queries.
   */
  runUrl: string;
  maxLength?: number;
}

/**
 * Fields that differ between identical runs, so they never mark a plan as changed.
 * Besides timings, they depend on the order in which the SPARQL endpoints answer, or on when the plan is logged.
 */
export const MEASURED_FIELDS = new Set([
  'timeSelf',
  'timeLife',
  'timeSelfSum',
  'timeLifeSum',
  'sourceQuery',
  'httpRequests',
  'cardinalityReal',
  'cardinalityRealSum',
  'occurrences',
  'streamState',
]);

/**
 * Fields of the cost model, which change without the operators changing.
 */
export const ESTIMATE_FIELDS = new Set([ 'cardinality', 'cardinalities', 'joinCoefficients' ]);

/**
 * Fields that come from the parsed query, such as the names of the variables that the parser generates.
 */
export const PATTERN_FIELDS = new Set([ 'pattern', 'variables' ]);

/**
 * Logical operators of the nodes that group repeated evaluations of one operation,
 * as `groupRepeatedSubOperations` of `@comunica/utils-query-operation` logs them.
 */
export const REPEATED_OPERATORS = new Set([ 'alp', 'bindings', 'exists' ]);

export const EXPLAIN_MODE = 'physical-json';
const TIMEOUT = Symbol('timeout');
const TREE_FIELDS = [ 'pattern', 'bindIndex', 'bindOrder', 'lookupOrder' ];
const BATCHES_LINE = 'per-batch operations (left out, timing-dependent)';

interface IPlanNode {
  [key: string]: unknown;
  children?: unknown[];
  childrenCompact?: { firstOccurrence: unknown }[];
}

/**
 * Read the queries of a benchmark, which are separated by blank lines in their files, as jbr reads them.
 * A query is identified by its file name without extension,
 * followed by its index if the file holds more than one query.
 * @param directory The directory of the query files.
 */
export function readQueries(directory: string): IQuery[] {
  return readdirSync(directory).sort(compareIds).flatMap((file) => {
    const name = file.replace(/\.[^.]+$/u, '');
    const queries = readFileSync(join(directory, file), 'utf8').split(/\r?\n\r?\n/u)
      .map(query => query.trim())
      .filter(Boolean);
    return queries.map((query, index) => ({ id: queries.length === 1 ? name : `${name}#${index}`, query }));
  });
}

/**
 * Order query ids by their numbers, so that C2 comes before C10.
 * @param a A query id.
 * @param b Another query id.
 */
export function compareIds(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

/**
 * Turn a logged plan into JSON, with each scoped source as the text of its source.
 * @param plan A plan of the explain mode `physical-json`.
 */
export function serializePlan(plan: unknown): unknown {
  return JSON.parse(JSON.stringify(plan, (key, value) =>
    key === 'scopedSource' ? String((<{ source: unknown }> value).source) : value));
}

/**
 * Copy a JSON value without the given fields at any depth.
 * @param value A JSON value.
 * @param fields The names of the fields to leave out.
 */
export function withoutFields(value: unknown, fields: Set<string>): unknown {
  if (Array.isArray(value)) {
    return value.map(item => withoutFields(item, fields));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value)
      .filter(([ key ]) => !fields.has(key))
      .map(([ key, item ]) => [ key, withoutFields(item, fields) ]));
  }
  return value;
}

/**
 * Serialize a JSON value with the fields of each object in order, so that equal values serialize equally.
 * @param value A JSON value.
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) => typeof item === 'object' && item !== null && !Array.isArray(item) ?
    Object.fromEntries(Object.entries(item).sort(([ a ], [ b ]) => a.localeCompare(b))) :
    item);
}

/**
 * Copy a plan without what depends on when bindings arrive, so that identical runs share it:
 * measured fields, the operations that a bind join over sources runs per batch of bindings,
 * and how often an operation is repeated and the estimates of its repetitions.
 * @param plan A plan of the explain mode `physical-json`, or a part of it.
 */
export function normalizePlan(plan: unknown): unknown {
  if (typeof plan !== 'object' || plan === null || Array.isArray(plan)) {
    return withoutFields(plan, MEASURED_FIELDS);
  }
  const { children = [], childrenCompact, ...fields } = <IPlanNode> plan;
  const node = <Record<string, unknown>> withoutFields(fields, MEASURED_FIELDS);
  if (childrenCompact !== undefined || REPEATED_OPERATORS.has(<string> fields.logical)) {
    const shapes = [ ...children, ...(childrenCompact ?? []).map(group => group.firstOccurrence) ]
      .map(child => stableStringify(withoutFields(normalizePlan(child), ESTIMATE_FIELDS)));
    node.repeated = [ ...new Set(shapes) ].sort((a, b) => a.localeCompare(b)).map(shape => JSON.parse(shape));
    return node;
  }
  // The children of a bind join over sources after its entries are the operations of its batches
  const entries = fields.physical === 'bind-source' && Array.isArray(fields.cardinalities) ?
    fields.cardinalities.length :
    children.length;
  if (entries > 0) {
    node.children = children.slice(0, entries).map(normalizePlan);
  }
  return node;
}

/**
 * Wait for a promise, or for a timeout, whichever comes first.
 * @param promise A promise.
 * @param timeout The timeout in ms.
 */
export async function withTimeout<T>(promise: Promise<T>, timeout: number): Promise<T | typeof TIMEOUT> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Parse a source as the Comunica command line takes it, such as `sparql@http://localhost:3000/sparql`.
 * @param source A source type and value, separated by `@`.
 */
export function parseSource(source: string): IQuerySource {
  const separator = source.indexOf('@');
  if (separator < 1) {
    throw new Error(`The source ${source} does not start with its type, such as file@ or sparql@`);
  }
  return { type: source.slice(0, separator), value: source.slice(separator + 1) };
}

/**
 * Explain each query that the run has no result for yet, saving the run after each query.
 * Stops at the first timeout, as the query keeps running in the background and would slow down the next ones.
 * @param engine A query engine.
 * @param queries The queries.
 * @param run The results so far, to which the new results are added.
 * @param options The sources, the timeout and whether to invalidate the cache.
 * @param save Called after each query.
 * @return If a query timed out.
 */
export async function explainQueries(
  engine: IExplainingEngine,
  queries: IQuery[],
  run: IQueryPlanRun,
  options: IExplainOptions,
  save: (run: IQueryPlanRun) => void,
): Promise<boolean> {
  const context = { sources: options.sources };
  // Lets the engine identify the sources, and load a file source, before the first query
  await engine.queryBoolean('ASK { ?s ?p ?o }', context);
  for (const { id, query } of queries) {
    if (id in run.results) {
      continue;
    }
    if (options.invalidateCache) {
      await engine.invalidateHttpCache();
    }
    const start = performance.now();
    let result: IQueryPlanResult;
    try {
      const explained = await withTimeout(engine.explain(query, context, EXPLAIN_MODE), options.timeout);
      result = explained === TIMEOUT ?
          { ms: performance.now() - start, timeout: true } :
          { ms: performance.now() - start, plan: serializePlan(explained.data) };
    } catch (error: unknown) {
      result = { ms: performance.now() - start, error: (<Error> error).message };
    }
    run.results[id] = result;
    save(run);
    if (result.timeout) {
      return true;
    }
  }
  return false;
}

/**
 * Determine the outcome of explaining a query.
 * @param result The result of explaining a query.
 */
export function getOutcome(result: IQueryPlanResult): 'plan' | 'timeout' | 'error' {
  if ('plan' in result) {
    return 'plan';
  }
  return result.timeout ? 'timeout' : 'error';
}

/**
 * Determine how the plan of a query changed.
 * @param head The result at the head.
 * @param base The result at the base.
 * @return The change, or undefined if nothing changed.
 */
export function getChange(head: IQueryPlanResult, base: IQueryPlanResult): QueryPlanChange | undefined {
  const outcome = getOutcome(head);
  if (outcome !== getOutcome(base)) {
    return 'outcome';
  }
  if (outcome !== 'plan') {
    return undefined;
  }
  const headPlan = normalizePlan(head.plan);
  const basePlan = normalizePlan(base.plan);
  if (isDeepStrictEqual(headPlan, basePlan)) {
    return undefined;
  }
  const headOperators = withoutFields(headPlan, ESTIMATE_FIELDS);
  const baseOperators = withoutFields(basePlan, ESTIMATE_FIELDS);
  if (isDeepStrictEqual(headOperators, baseOperators)) {
    return 'estimates';
  }
  return isDeepStrictEqual(withoutFields(headOperators, PATTERN_FIELDS), withoutFields(baseOperators, PATTERN_FIELDS)) ?
    'patterns' :
    'operators';
}

/**
 * Compare the query plans of a pull request with those of its base.
 * @param name The name of the compared benchmark combination.
 * @param head The run at the head.
 * @param base The run at the base.
 */
export function compareQueryPlans(name: string, head: IQueryPlanRun, base: IQueryPlanRun): IQueryPlanComparison {
  const ids = [ ...new Set([ ...Object.keys(head.results), ...Object.keys(base.results) ]) ].sort(compareIds);
  const changes = ids.flatMap((id): IQueryPlanChange[] => {
    const headResult = head.results[id];
    const baseResult = base.results[id];
    if (!baseResult) {
      return [{ id, change: 'added', head: headResult }];
    }
    if (!headResult) {
      return [{ id, change: 'removed', base: baseResult }];
    }
    const change = getChange(headResult, baseResult);
    return change ? [{ id, change, head: headResult, base: baseResult }] : [];
  });
  return { name, changes };
}

/**
 * Check if any query plan changed.
 * @param comparisons The comparisons per benchmark combination.
 */
export function isQueryPlanChanged(comparisons: IQueryPlanComparison[]): boolean {
  return comparisons.some(comparison => comparison.changes.length > 0);
}

/**
 * Render a normalized plan as an indented tree of operators, without estimates, sources and variables.
 * A bind join over sources gets a line in place of the batches that `normalizePlan` leaves out.
 * @param plan A plan as `normalizePlan` returns it, or a part of it.
 * @param indent The indentation of the root.
 */
export function renderPlanTree(plan: unknown, indent = ''): string[] {
  if (typeof plan === 'string') {
    return plan.split('\n').map(line => `${indent}${line}`);
  }
  const node = <Record<string, unknown>> plan;
  if (typeof node !== 'object' || node === null || typeof node.logical !== 'string') {
    return [ `${indent}${JSON.stringify(plan)}` ];
  }
  const label = typeof node.physical === 'string' ? `${node.logical} (${node.physical})` : node.logical;
  const fields = TREE_FIELDS.filter(field => field in node).map(field => `${field}=${JSON.stringify(node[field])}`);
  const children = <unknown[]> (node.children ?? []);
  const repeated = <unknown[]> (node.repeated ?? []);
  return [
    `${indent}${[ label, ...fields ].join(' ')}`,
    ...children.flatMap(child => renderPlanTree(child, `${indent}  `)),
    ...node.physical === 'bind-source' ? [ `${indent}  ${BATCHES_LINE}` ] : [],
    ...repeated.length > 0 ? [ `${indent}  repeated` ] : [],
    ...repeated.flatMap(child => renderPlanTree(child, `${indent}    `)),
  ];
}

/**
 * Diff two texts by line, showing a number of unchanged lines around each change and `...` for the others.
 * @param base The lines of the base.
 * @param head The lines of the head.
 * @param context The number of unchanged lines to show before and after each change.
 */
export function diffLines(base: string[], head: string[], context = 3): string[] {
  // The lengths of the longest common subsequences of all pairs of suffixes
  const lengths = Array.from({ length: base.length + 1 }, () =>
    Array.from<number>({ length: head.length + 1 }).fill(0));
  for (let i = base.length - 1; i >= 0; i--) {
    for (let j = head.length - 1; j >= 0; j--) {
      lengths[i][j] = base[i] === head[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const lines: [string, string][] = [];
  let i = 0;
  let j = 0;
  while (i < base.length || j < head.length) {
    if (i < base.length && j < head.length && base[i] === head[j]) {
      lines.push([ ' ', base[i++] ]);
      j++;
    } else if (i < base.length && (j === head.length || lengths[i + 1][j] >= lengths[i][j + 1])) {
      lines.push([ '-', base[i++] ]);
    } else {
      lines.push([ '+', head[j++] ]);
    }
  }
  const shown = lines.map((_, index) => lines
    .slice(Math.max(0, index - context), index + context + 1)
    .some(([ sign ]) => sign !== ' '));
  return lines.flatMap(([ sign, line ], index) => {
    if (shown[index]) {
      return [ `${sign}${line}` ];
    }
    return index === 0 || shown[index - 1] ? [ ' ...' ] : [];
  });
}

/**
 * Remove the indentation that the shown lines of a diff share, so that changes deep in a plan fit on screen.
 * @param lines The lines of a diff, as `diffLines` returns them.
 */
export function dedentDiff(lines: string[]): string[] {
  const indents = lines.filter(line => line !== ' ...')
    .map(line => line.length - 1 - line.slice(1).trimStart().length);
  const indent = Math.min(...indents);
  return lines.map(line => line === ' ...' ? line : `${line[0]}${line.slice(1 + indent)}`);
}

/**
 * Wrap a text in a fenced code block that is longer than any run of backticks in it.
 * @param text A text.
 * @param language The language of the code block.
 */
export function fence(text: string, language: string): string {
  const longestRun = Math.max(0, ...[ ...text.matchAll(/`+/gu) ].map(match => match[0].length));
  const marker = '`'.repeat(Math.max(3, longestRun + 1));
  return `${marker}${language}\n${text}\n${marker}`;
}

/**
 * Describe how the outcome of a query changed, such as `Plan at the base, timeout at the head`.
 * @param change A change of a query.
 */
export function describeChange(change: IQueryPlanChange): string {
  switch (change.change) {
    case 'operators':
      return 'Operators';
    case 'patterns':
      return 'Patterns';
    case 'estimates':
      return 'Estimates';
    case 'added':
      return 'Only at the head';
    case 'removed':
      return 'Only at the base';
    case 'outcome': {
      const base = getOutcome(change.base!);
      return `${base[0].toUpperCase()}${base.slice(1)} at the base, ${getOutcome(change.head!)} at the head`;
    }
  }
}

/**
 * Render the diff of the plan trees of a query.
 * @param change An operator or pattern change of a query.
 */
export function renderPlanDiff(change: IQueryPlanChange): string {
  const base = renderPlanTree(normalizePlan(change.base!.plan));
  const head = renderPlanTree(normalizePlan(change.head!.plan));
  const body = isDeepStrictEqual(base, head) ?
    'The change is in fields that the tree leaves out, such as sources or variables.' :
    fence(dedentDiff(diffLines(base, head)).join('\n'), 'diff');
  const id = change.id.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<details>\n<summary>${id}: ${describeChange(change)}</summary>\n\n${body}\n\n</details>`;
}

/**
 * Render the changes of one benchmark combination.
 * @param comparison The comparison of one combination.
 * @param limit The maximum number of plan diffs to show.
 */
export function renderComparison(comparison: IQueryPlanComparison, limit: number): string[] {
  const diffs = comparison.changes.filter(change => change.change === 'operators' || change.change === 'patterns');
  const estimates = comparison.changes.filter(change => change.change === 'estimates');
  const others = comparison.changes.filter(change => !diffs.includes(change) && !estimates.includes(change));
  const rows = others.map(change => [ cell(change.id), describeChange(change) ]);
  const omitted = diffs.slice(limit).map(change => `${cell(change.id)} (${describeChange(change)})`);
  const estimateIds = estimates.map(change => cell(change.id)).join(', ');
  return [
    `## ${comparison.name}`,
    ...comparison.changes.length === 0 ? [ 'No query plan changed.' ] : [],
    ...rows.length > 0 ? [ renderTable([ 'Query', 'Change' ], rows, Number.POSITIVE_INFINITY) ] : [],
    ...diffs.slice(0, limit).map(renderPlanDiff),
    ...omitted.length > 0 ?
        [ `${omitted.length} more plan diff${omitted.length === 1 ? ' was' : 's were'} left out to keep this report short: ${
          omitted.join(', ')}.` ] :
        [],
    ...estimates.length > 0 ?
        [ `Only estimates changed in ${estimates.length} quer${estimates.length === 1 ? 'y' : 'ies'}: ${estimateIds}.` ] :
        [],
  ];
}

/**
 * Render the query plan report of a pull request as Markdown.
 * Plan diffs are left out until the report fits in the maximum length.
 * @param comparisons The comparisons per benchmark combination.
 * @param options The compared commits and the CI run.
 */
export function renderQueryPlanReport(comparisons: IQueryPlanComparison[], options: IQueryPlanReportOptions): string {
  const intro = [
    `Base ${commitLink(options.baseSha)}, head ${commitLink(options.headSha)},`,
    `explained by [this CI run](${options.runUrl}), whose artifacts hold the plans.`,
    `Physical plans of the queries of ${new Intl.ListFormat('en-GB').format(comparisons.map(({ name }) => name))},`,
    'as `explain` logs them in the mode `physical-json`.',
    'Operators cover the join actors, bind orders, sources and the shape of the plan.',
    'Patterns cover the triple patterns and variables of the operations.',
    'Estimates cover cardinalities and join coefficients.',
  ];
  const footer = [
    '<details>',
    '<summary>What is left out</summary>',
    '',
    'These differ between identical runs, so they never mark a plan as changed:',
    '',
    `- The fields ${[ ...MEASURED_FIELDS ].map(field => `\`${field}\``).join(', ')}.`,
    `- The operations that a bind join over sources runs per batch of bindings, shown as \`${BATCHES_LINE}\`.`,
    '- How often an operation is repeated, and the estimates of its repetitions.',
    '- The combination LargeRDFBench-File-VoID, as its join costs include measured request times.',
    '',
    '</details>',
  ].join('\n');

  // The marker identifies the comment of the report
  const render = (limit: number): string => `${[
    '<!-- query-plans -->',
    '# Query plans',
    intro.join(' '),
    ...isQueryPlanChanged(comparisons) ?
        comparisons.flatMap(comparison => renderComparison(comparison, limit)) :
        [ 'No query plan changed in any benchmark combination.' ],
    footer,
  ].join('\n\n')}\n`;

  const maxLength = options.maxLength ?? MAX_REPORT_LENGTH;
  let limit = Math.max(0, ...comparisons.map(comparison => comparison.changes.length));
  let markdown = render(limit);
  while (markdown.length > maxLength && limit > 0) {
    limit = Math.floor(limit / 2);
    markdown = render(limit);
  }
  return markdown;
}
