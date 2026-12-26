// Prototypes of three engine-side fixes, applied to a Comunica engine instance at run time.
import { createRequire } from 'node:module';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContextKey } from '@comunica/core';
import { Algebra, AlgebraFactory, algebraUtils } from '@comunica/utils-algebra';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { assignOperationSource, getOperationSource } from '@comunica/utils-query-operation';
import { ArrayIterator } from 'asynciterator';

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

export interface FixReport {
  // Sources that were disabled for the rest of the query, with the first error.
  failed: Record<string, string>;
  // Sources with a failed request that were kept.
  rejected: Record<string, number>;
  joins: number;
  terms: number;
  termsDropped: number;
  branchesDropped: number;
}

export interface Fixes {
  // Fix 2: a failing source is treated as empty.
  lenient?: boolean;
  // Fix 2: time allowed for a source to describe itself before it is left out.
  identifyTimeout?: number;
  // Fix 3: maximum number of terms when distributing a join over unions of sources.
  distribute?: number;
  // Fix 3: 'full' keeps every combination of sources, 'chain' (default) needs one term per input.
  strategy?: 'full' | 'chain';
  // Fix 3b: tells whether two source-specific operations can share a value, by a source index.
  compatible?: (a: any, urlA: string, b: any, urlB: string) => boolean;
  report?: FixReport;
}

export const KEY_FIXES = new ActionContextKey<Fixes>('@source-index:fixes');

export const newReport = (): FixReport =>
  ({ failed: {}, rejected: {}, joins: 0, terms: 0, termsDropped: 0, branchesDropped: 0 });

/**
 * Fix 1: a VoID class partition without void:entities no longer counts as "no instances".
 * In mode 'verify', no zero from a VoID description is trusted: it becomes an estimate that Comunica checks with ASK.
 */
export type VoidFix = boolean | 'verify';
let voidFix: VoidFix = false;
let voidPatched = false;
export function setVoidFix(enabled: VoidFix): void {
  voidFix = enabled;
  if (voidPatched) {
    return;
  }
  voidPatched = true;
  const estimators = createRequire(import.meta.url)('@comunica/actor-rdf-metadata-extract-void/lib/Estimators');
  const original = estimators.estimatePatternCardinality;
  estimators.estimatePatternCardinality = (dataset: any, pattern: any) => {
    const estimate = original(dataset, pattern);
    const partition = pattern.predicate.value === RDF_TYPE && pattern.object.termType === 'NamedNode' &&
      dataset.classPartitions?.[pattern.object.value];
    if (voidFix && estimate.value === 0 && partition && partition.entities === undefined) {
      const value = dataset.entities !== undefined && dataset.classes ? dataset.entities / dataset.classes : dataset.triples;
      return { type: 'estimate', value };
    }
    if (voidFix === 'verify' && estimate.value === 0) {
      return { type: 'estimate', value: 1 };
    }
    return estimate;
  };
}

function optimizers(engine: any): any[] {
  return engine.actorInitQuery.mediatorQueryProcess.bus.actors
    .find((actor: any) => actor.mediatorOptimizeQueryOperation).mediatorOptimizeQueryOperation.bus.actors;
}

const urlOf = (source: any): string => String(source.source.referenceValue);

function emptyStream(variables: any[]): any {
  const empty = new ArrayIterator<any>([], { autoStart: false });
  empty.setProperty('metadata', {
    state: new MetadataValidationState(),
    cardinality: { type: 'exact', value: 0 },
    variables: variables.map(variable => ({ variable, canBeUndef: false })),
  });
  return empty;
}

// Wraps a query source so that errors end the stream instead of failing the query.
function lenientSource(wrapper: any, report: FixReport): any {
  const url = urlOf(wrapper);
  const note = (error: unknown): void => {
    const message = String((error as Error)?.message ?? error).split('\n')[0].slice(0, 160);
    // Requests that the caller cancelled say nothing about the source.
    if (/aborted/iu.test(message)) {
      return;
    }
    const status = Number(/HTTP status (\d+)/u.exec(message)?.[1]);
    // Client errors can be specific to one query, so only server and network errors disable the source.
    if (status >= 400 && status < 500) {
      report.rejected[url] = (report.rejected[url] ?? 0) + 1;
    } else {
      report.failed[url] ??= message;
    }
  };
  const guard = (stream: any): any => {
    const emit = stream.emit.bind(stream);
    stream.emit = (event: string, ...args: unknown[]) => {
      if (event !== 'error') {
        return emit(event, ...args);
      }
      if (!stream.done) {
        note(args[0]);
        stream.close();
      }
      return true;
    };
    return stream;
  };
  const source = new Proxy(wrapper.source, {
    get(target, property) {
      if (property === 'queryBindings') {
        return (operation: any, context: any, options: any) => url in report.failed ?
          emptyStream(algebraUtils.inScopeVariables(operation)) :
          guard(target.queryBindings(operation, context, options));
      }
      if (property === 'queryQuads') {
        return (operation: any, context: any) => url in report.failed ?
          emptyStream([]) :
          guard(target.queryQuads(operation, context));
      }
      if (property === 'queryBoolean') {
        return async(operation: any, context: any) => {
          try {
            return url in report.failed ? false : await target.queryBoolean(operation, context);
          } catch (error: unknown) {
            note(error);
            return false;
          }
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { ...wrapper, source };
}

// The single source below an operation, looking through wrappers such as a pushed-down filter.
function sourceOf(operation: any): any {
  return getOperationSource(operation) ??
    (operation.input && !Array.isArray(operation.input) ? sourceOf(operation.input) : undefined);
}

function leafOf(operation: any): any {
  return operation.input && !Array.isArray(operation.input) ? leafOf(operation.input) : operation;
}

interface Entry {
  operation: any;
  // Branches per source. One entry means the input has a single source, none means it is left alone.
  branches: Map<any, any>;
}

function entryOf(operation: any): Entry {
  const branches = new Map<any, any>();
  const single = sourceOf(operation);
  if (single) {
    branches.set(single, operation);
  } else if (operation.type === Algebra.Types.UNION) {
    for (const branch of operation.input) {
      const source = sourceOf(branch);
      if (!source || branches.has(source)) {
        return { operation, branches: new Map() };
      }
      branches.set(source, branch);
    }
  }
  return { operation, branches };
}

/**
 * Splits join(union over sources, ...) into a union of joins, so that the inputs of one source end up together.
 * Each step picks the source that occurs in most inputs and splits every union that contains it into
 * "this source" and "the other sources". All combinations are kept, so the result is equivalent.
 */
function split(entries: Entry[], budget: number, factory: AlgebraFactory): Entry[][] {
  const usage = new Map<any, { total: number; multi: number[] }>();
  for (const [ i, entry ] of entries.entries()) {
    for (const source of entry.branches.keys()) {
      const use = usage.get(source) ?? { total: 0, multi: []};
      usage.set(source, use);
      use.total++;
      if (entry.branches.size > 1) {
        use.multi.push(i);
      }
    }
  }
  const best = [ ...usage.entries() ]
    .filter(([ , use ]) => use.total >= 2 && use.multi.length > 0)
    .sort((a, b) => b[1].total - a[1].total || a[1].multi.length - b[1].multi.length)[0];
  const depth = Math.min(best?.[1].multi.length ?? 0, Math.floor(Math.log2(Math.max(1, budget))));
  if (!best || depth === 0) {
    return [ entries ];
  }
  const [ source, use ] = best;
  const chosen = use.multi.sort((a, b) => entries[a].branches.size - entries[b].branches.size).slice(0, depth);
  let terms: Entry[][] = [ entries ];
  for (const index of chosen) {
    const own = entries[index].branches.get(source);
    const others = new Map([ ...entries[index].branches ].filter(([ key ]) => key !== source));
    const rest: Entry = { operation: others.size === 1 ? [ ...others.values() ][0] : factory.createUnion([ ...others.values() ]), branches: others };
    terms = terms.flatMap(term => [
      term.map((entry, i) => i === index ? { operation: own, branches: new Map([[ source, own ]]) } : entry),
      term.map((entry, i) => i === index ? rest : entry),
    ]);
  }
  const share = Math.floor(budget / terms.length);
  return terms.flatMap(term => split(term, share, factory));
}

const variablesOf = (entry: Entry): string[] => algebraUtils.inScopeVariables(entry.operation).map(variable => variable.value);

/**
 * The same split with a linear number of terms. For inputs U1..Un that contain source S, with Ui = Si + Ri:
 * the first term takes S for every input, and term i takes S for the inputs before i, the other sources for
 * input i, and leaves the later inputs as they are. The terms do not overlap and together cover the join.
 */
function chain(entries: Entry[], budget: number, used: any[] = []): Entry[][] {
  const usage = new Map<any, { total: number; multi: number[] }>();
  for (const [ i, entry ] of entries.entries()) {
    for (const source of entry.branches.keys()) {
      const use = usage.get(source) ?? { total: 0, multi: []};
      usage.set(source, use);
      use.total++;
      if (entry.branches.size > 1) {
        use.multi.push(i);
      }
    }
  }
  const best = [ ...usage.entries() ]
    .filter(([ key, use ]) => !used.includes(key) && use.total >= 2 && use.multi.length > 0 && use.multi.length < budget)
    .sort((a, b) => b[1].total - a[1].total)[0];
  if (!best) {
    return [ entries ];
  }
  const [ source, use ] = best;
  // Inputs are taken in an order that keeps the part sent to S connected, to avoid cross products there.
  const bound = new Set(entries.filter(entry => entry.branches.size <= 1 && (entry.branches.size === 0 || entry.branches.has(source)))
    .flatMap(variablesOf));
  const pending = [ ...use.multi ];
  const order: number[] = [];
  while (pending.length > 0) {
    const next = Math.max(0, pending.findIndex(index => variablesOf(entries[index]).some(name => bound.has(name))));
    const [ index ] = pending.splice(next, 1);
    order.push(index);
    variablesOf(entries[index]).forEach(name => bound.add(name));
  }
  const own = (index: number): Entry =>
    ({ operation: entries[index].branches.get(source), branches: new Map([[ source, entries[index].branches.get(source) ]]) });
  const rest = (index: number): Entry => {
    const others = new Map([ ...entries[index].branches ].filter(([ key ]) => key !== source));
    return { operation: others.size === 1 ? [ ...others.values() ][0] : { ...entries[index].operation, input: [ ...others.values() ]}, branches: others };
  };
  const terms: Entry[][] = [ entries.map((entry, i) => order.includes(i) ? own(i) : entry) ];
  for (const [ position, index ] of order.entries()) {
    const before = new Set(order.slice(0, position));
    terms.push(entries.map((entry, i) => before.has(i) ? own(i) : (i === index ? rest(i) : entry)));
  }
  // The other terms are split once more for a second source, while the budget lasts.
  if (used.length > 0) {
    return terms;
  }
  const result: Entry[][] = [ terms[0] ];
  for (const [ i, term ] of terms.slice(1).entries()) {
    const remaining = terms.length - 2 - i;
    const parts = chain(term, budget - result.length - remaining, [ source ]);
    result.push(...parts);
  }
  return result;
}

// Removes inputs that the index shows cannot join with a single-source input of the same term.
function pruneTerm(term: Entry[], fixes: Fixes, factory: AlgebraFactory): Entry[] | undefined {
  const compatible = fixes.compatible!;
  const singles = term.filter(entry => entry.branches.size === 1)
    .map(entry => [ ...entry.branches ][0] as [ any, any ]);
  const result: Entry[] = [];
  for (const entry of term) {
    if (entry.branches.size === 0) {
      result.push(entry);
      continue;
    }
    const kept = new Map([ ...entry.branches ].filter(([ source, branch ]) => singles.every(([ other, operation ]) =>
      other === source || operation === branch ||
      compatible(leafOf(branch), urlOf(source), leafOf(operation), urlOf(other)))));
    if (kept.size === 0) {
      return undefined;
    }
    fixes.report!.branchesDropped += entry.branches.size - kept.size;
    result.push(kept.size === entry.branches.size ?
      entry :
        { operation: kept.size === 1 ? [ ...kept.values() ][0] : factory.createUnion([ ...kept.values() ]), branches: kept });
  }
  return result;
}

// A VALUES clause has no source of its own. It joins the source whose inputs share most of its variables.
function placeValues(term: Entry[]): Entry[] {
  return term.map((entry) => {
    if (entry.operation.type !== Algebra.Types.VALUES || entry.branches.size > 0) {
      return entry;
    }
    const names = new Set<string>(entry.operation.variables.map((variable: any) => variable.value));
    const votes = new Map<any, number>();
    for (const other of term) {
      if (other.branches.size === 1 &&
        algebraUtils.inScopeVariables(other.operation).some(variable => names.has(variable.value))) {
        const source = [ ...other.branches.keys() ][0];
        votes.set(source, (votes.get(source) ?? 0) + 1);
      }
    }
    const source = [ ...votes.entries() ].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!source) {
      return entry;
    }
    const operation = assignOperationSource(entry.operation, source);
    return { operation, branches: new Map([[ source, operation ]]) };
  });
}

function distribute(operation: any, fixes: Fixes, factory: AlgebraFactory): any {
  if (getOperationSource(operation) || !('input' in operation)) {
    return operation;
  }
  if (!Array.isArray(operation.input)) {
    return { ...operation, input: distribute(operation.input, fixes, factory) };
  }
  const inputs: any[] = operation.input.map((input: any) => distribute(input, fixes, factory));
  if (operation.type !== Algebra.Types.JOIN) {
    return { ...operation, input: inputs };
  }
  const report = fixes.report!;
  let terms = fixes.strategy === 'full' ?
    split(inputs.map(entryOf), fixes.distribute!, factory) :
    chain(inputs.map(entryOf), fixes.distribute!);
  if (fixes.compatible) {
    const before = terms.length;
    terms = terms.map(term => pruneTerm(term, fixes, factory)).filter(Boolean) as Entry[][];
    report.termsDropped += before - terms.length;
  }
  report.joins++;
  report.terms += terms.length;
  if (terms.length === 0) {
    return factory.createValues(algebraUtils.inScopeVariables(operation), []);
  }
  const joins = terms.map(term => factory.createJoin(placeValues(term).map(entry => entry.operation), false));
  return joins.length === 1 ? joins[0] : factory.createUnion(joins, false);
}

// Compact rendering of a plan, for debugging.
export function outline(operation: any, depth = 0): string {
  const source = getOperationSource(operation);
  const label = `${'  '.repeat(depth)}${operation.type}${source ? ` @${new URL(urlOf(source)).host}` : ''}` +
    `${operation.type === Algebra.Types.PATTERN ? ` ${operation.predicate.value.split(/[#/]/u).pop()}` : ''}`;
  const inputs = operation.input === undefined ? [] : (Array.isArray(operation.input) ? operation.input : [ operation.input ]);
  return [ label, ...inputs.map((input: any) => outline(input, depth + 1)) ].join('\n');
}

// Hooks fixes 2 and 3 into the optimizer actors of an engine. They only act when the context asks for them.
export function applyFixes(engine: any): void {
  const actors = optimizers(engine);
  const find = (name: string): any => actors.find(actor => actor.constructor.name === `ActorOptimizeQueryOperation${name}`);

  const identify = find('QuerySourceIdentify');
  const identifyRun = identify.run.bind(identify);
  identify.run = async(action: any) => {
    const fixes: Fixes | undefined = action.context.get(KEY_FIXES);
    if (!fixes?.lenient || !action.context.has(KeysInitQuery.querySourcesUnidentified)) {
      return identifyRun(action);
    }
    // Sources that cannot be identified, or whose description does not arrive in time, are left out.
    const unidentified: any[] = action.context.get(KeysInitQuery.querySourcesUnidentified);
    const limit = fixes.identifyTimeout ?? 8000;
    const usable = (await Promise.all(unidentified.map(async(source) => {
      const started = Date.now();
      let timer: NodeJS.Timeout | undefined;
      try {
        const identified = await identify.identifySource(await identify.expandSource(source), action.context);
        await Promise.race([
          identified.source.getSelectorShape(action.context),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`No source description within ${limit} ms`)), limit);
          }),
        ]);
        if (process.env.DEBUG_IDENTIFY) {
          console.error(`identified ${String(source.value)} in ${Date.now() - started} ms`);
        }
        return source;
      } catch (error: unknown) {
        fixes.report!.failed[String(source.value ?? source)] = String((error as Error)?.message ?? error).slice(0, 160);
      } finally {
        clearTimeout(timer);
      }
    }))).filter(Boolean);
    const output = await identifyRun({ ...action, context: action.context.set(KeysInitQuery.querySourcesUnidentified, usable) });
    const sources: any[] | undefined = output.context.get(KeysQueryOperation.querySources);
    return sources ?
        { ...output, context: output.context.set(KeysQueryOperation.querySources, sources.map(source => lenientSource(source, fixes.report!))) } :
      output;
  };

  const pushdown = find('FilterPushdown');
  const group = find('GroupSources');
  const groupRun = group.run.bind(group);
  group.run = async(action: any) => {
    const fixes: Fixes | undefined = action.context.get(KEY_FIXES);
    if (!fixes?.distribute) {
      return groupRun(action);
    }
    const factory = new AlgebraFactory(action.context.getSafe(KeysInitQuery.dataFactory));
    const distributed = distribute(action.operation, fixes, factory);
    if (process.env.DEBUG_PLAN) {
      console.error(`before:\n${outline(action.operation)}\nafter:\n${outline(distributed)}`);
    }
    // Filters that sat above a join can now move into the single-source terms.
    const pushed = await pushdown.run({ ...action, operation: distributed });
    return groupRun({ ...action, operation: pushed.operation, context: pushed.context });
  };
}
