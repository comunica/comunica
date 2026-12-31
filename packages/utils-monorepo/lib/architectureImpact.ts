// eslint-disable-next-line import/no-nodejs-modules
import { existsSync, readdirSync, readFileSync } from 'node:fs';

// eslint-disable-next-line import/no-nodejs-modules
import * as Path from 'node:path';

/**
 * An actor or mediator, merged over all config files that define its id.
 */
export interface IArchitectureComponent {
  bus: string;
  type?: string;
  /**
   * Per parameter, its sorted values, with references shortened to their id.
   */
  params: Record<string, string[]>;
  /**
   * The sorted buses of the mediators that the component references at any depth.
   */
  calls: string[];
}

/**
 * The components of one engine, by their id without the `urn:comunica:default:` prefix.
 */
export interface IEngineArchitecture {
  actors: Record<string, IArchitectureComponent>;
  mediators: Record<string, IArchitectureComponent>;
}

/**
 * The output of `architecture-impact extract`.
 */
export interface IArchitectureExtraction {
  /**
   * Per engine, such as `query-sparql` or `query-sparql-file (browser)`, its components.
   */
  engines: Record<string, IEngineArchitecture>;
  /**
   * Per component type, the directory of the package that exports it.
   */
  packages: Record<string, string>;
}

/**
 * The components of one engine, with the buses and bus dependencies they form.
 */
export interface IArchitectureGraph extends IEngineArchitecture {
  buses: string[];
  /**
   * Per bus dependency, the sorted actors that cause it.
   */
  edges: Map<string, string[]>;
}

export interface IParameterChange {
  id: string;
  param: string;
  base: string[];
  head: string[];
}

export interface IEngineChanges {
  busesAdded: string[];
  busesRemoved: string[];
  actorsAdded: string[];
  actorsRemoved: string[];
  actorsChanged: IParameterChange[];
  mediatorsAdded: string[];
  mediatorsRemoved: string[];
  mediatorsChanged: IParameterChange[];
  edgesAdded: string[];
  edgesRemoved: string[];
}

export interface IEngineComparison {
  name: string;
  head: IArchitectureGraph;
  base: IArchitectureGraph;
  changes: IEngineChanges;
}

/**
 * The output of `compareArchitectures`, with the engines that exist on both sides.
 */
export interface IArchitectureComparison {
  engines: IEngineComparison[];
  enginesAdded: string[];
  enginesRemoved: string[];
  packages: Record<string, string>;
}

export interface IArchitectureReportOptions {
  headSha: string;
  baseSha: string;
  /**
   * Tables are cut until the report fits.
   */
  maxLength?: number;
}

export const ID_PREFIX = 'urn:comunica:default:';
export const MAIN_ENGINE = 'query-sparql';
export const MAX_REPORT_LENGTH = 60_000;
export const IMPORT_PREFIXES = new Map([
  [ 'ccqs', 'engines/config-query-sparql' ],
  [ 'cces', 'engines/config-expressions-sparql' ],
]);

const COMPONENT_ID_REGEX = /^urn:comunica:default:([^/]+)\/(actors|mediators)#(.+)$/u;
const IMPORT_REGEX = /^([^:]+):(.*)$/u;
const CLASS_REGEX = /export (?:abstract )?class (\w+)/gu;
const MINUS = '\u2212';
const REPOSITORY_URL = 'https://github.com/comunica/comunica';
const COLORS = { added: '#1a7f37', removed: '#cf222e', changed: '#0969da' };

type JsonObject = Record<string, unknown>;

/**
 * Call the visitor for every object in a JSON value, except in `@context`.
 * @param value A parsed JSON value.
 * @param visit The visitor.
 */
export function walkJson(value: unknown, visit: (node: JsonObject) => void): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      walkJson(child, visit);
    }
  } else if (value && typeof value === 'object') {
    visit(<JsonObject> value);
    for (const [ key, child ] of Object.entries(value)) {
      if (key !== '@context') {
        walkJson(child, visit);
      }
    }
  }
}

/**
 * Remove the `urn:comunica:default:` prefix from an id.
 * @param id An id.
 */
export function shortenId(id: string): string {
  return id.startsWith(ID_PREFIX) ? id.slice(ID_PREFIX.length) : id;
}

/**
 * The values of a parameter as comparable texts.
 * A reference becomes its shortened id, a literal its JSON form, and any other object a compact text of its members.
 * @param value A parsed JSON value.
 */
export function normalizeValue(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(normalizeValue);
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 1 && entries[0][0] === '@id') {
      return [ shortenId(String(entries[0][1])) ];
    }
    return [ `{ ${entries.map(([ key, child ]) => `${key}: ${normalizeValue(child).join(', ')}`).join(', ')} }` ];
  }
  return [ JSON.stringify(value) ];
}

/**
 * Resolve an import of a config file to a path relative to the monorepo.
 * @param imported An import such as `ccqs:config/http/actors.json`.
 */
export function resolveImport(imported: string): string {
  const [ , prefix, path ] = IMPORT_REGEX.exec(imported) ?? [];
  const directory = IMPORT_PREFIXES.get(prefix);
  if (!directory) {
    throw new Error(`Unknown import prefix in ${imported}, expected one of: ${[ ...IMPORT_PREFIXES.keys() ].join(', ')}`);
  }
  return Path.join(directory, path);
}

/**
 * The entry configs of all engines, as pairs of engine name and path relative to the monorepo, sorted by name.
 * @param monorepoPath The path to the monorepo.
 */
export function getEntryConfigs(monorepoPath: string): [string, string][] {
  const enginesPath = Path.join(monorepoPath, 'engines');
  const entries: [string, string][] = [];
  for (const engine of readdirSync(enginesPath)) {
    const configPath = Path.join(enginesPath, engine, 'config');
    if (engine.startsWith('query-') && existsSync(configPath)) {
      for (const file of readdirSync(configPath).filter(name => name.endsWith('.json'))) {
        const variant = file.replace(/^config-/u, '').replace(/\.json$/u, '');
        entries.push([ variant === 'default' ? engine : `${engine} (${variant})`, Path.join('engines', engine, 'config', file) ]);
      }
    }
  }
  return entries.sort(([ a ], [ b ]) => compareTexts(a, b));
}

/**
 * Extract the actors and mediators of one engine, following the imports of its entry config.
 * All definitions of an id are merged, as Components.js does.
 * @param monorepoPath The path to the monorepo.
 * @param entry The entry config, relative to the monorepo.
 */
export function extractEngine(monorepoPath: string, entry: string): IEngineArchitecture {
  interface IMergedComponent {
    bus: string;
    type?: string;
    params: Map<string, Set<string>>;
    calls: Set<string>;
  }
  const merged = { actors: new Map<string, IMergedComponent>(), mediators: new Map<string, IMergedComponent>() };
  const collect = (node: JsonObject): void => {
    const match = typeof node['@id'] === 'string' ? COMPONENT_ID_REGEX.exec(node['@id']) : null;
    // Objects with only an id are references
    if (!match || Object.keys(node).length === 1) {
      return;
    }
    const components = merged[<'actors' | 'mediators'> match[2]];
    const id = shortenId(match[0]);
    if (!components.has(id)) {
      components.set(id, { bus: match[1], params: new Map(), calls: new Set() });
    }
    const component = components.get(id)!;
    if (typeof node['@type'] === 'string') {
      component.type = node['@type'];
    }
    for (const [ key, value ] of Object.entries(node)) {
      if (!key.startsWith('@')) {
        const values = component.params.get(key) ?? new Set();
        component.params.set(key, values);
        for (const text of normalizeValue(value)) {
          values.add(text);
        }
      }
    }
    walkJson(Object.values(node), (child) => {
      const reference = typeof child['@id'] === 'string' ? COMPONENT_ID_REGEX.exec(child['@id']) : null;
      if (reference && reference[2] === 'mediators') {
        component.calls.add(reference[1]);
      }
    });
  };

  const seen = new Set<string>();
  const load = (file: string): void => {
    if (seen.has(file)) {
      return;
    }
    seen.add(file);
    const json = JSON.parse(readFileSync(Path.join(monorepoPath, file), 'utf8'));
    for (const imported of [ json.import ?? [] ].flat()) {
      const target = resolveImport(imported);
      if (!existsSync(Path.join(monorepoPath, target))) {
        throw new Error(`Could not find ${imported}, imported by ${file}`);
      }
      load(target);
    }
    walkJson(json, collect);
  };
  load(entry);

  const finish = (components: Map<string, IMergedComponent>): Record<string, IArchitectureComponent> => {
    const sorted = [ ...components.entries() ].sort(([ a ], [ b ]) => compareTexts(a, b));
    return Object.fromEntries(sorted.map(([ id, component ]) => [ id, {
      bus: component.bus,
      ...component.type === undefined ? {} : { type: component.type },
      params: Object.fromEntries([ ...component.params.entries() ]
        .sort(([ a ], [ b ]) => compareTexts(a, b))
        .map(([ key, values ]) => [ key, [ ...values ].sort(compareTexts) ])),
      calls: [ ...component.calls ].sort(compareTexts),
    }]));
  };
  return { actors: finish(merged.actors), mediators: finish(merged.mediators) };
}

/**
 * Map each exported class to the directory of its package, by scanning the TypeScript files of all packages.
 * @param monorepoPath The path to the monorepo.
 */
export function getPackageDirectories(monorepoPath: string): Record<string, string> {
  const packagesPath = Path.join(monorepoPath, 'packages');
  const directories: Record<string, string> = {};
  for (const directory of readdirSync(packagesPath).sort(compareTexts)) {
    const libPath = Path.join(packagesPath, directory, 'lib');
    if (existsSync(libPath)) {
      for (const file of readdirSync(libPath).filter(name => name.endsWith('.ts')).sort(compareTexts)) {
        for (const match of readFileSync(Path.join(libPath, file), 'utf8').matchAll(CLASS_REGEX)) {
          directories[match[1]] ??= directory;
        }
      }
    }
  }
  return directories;
}

/**
 * Extract the actors and mediators of all engines of a monorepo from its config files.
 * Neither installing nor building the monorepo is needed.
 * @param monorepoPath The path to the monorepo.
 */
export function extractArchitecture(monorepoPath: string): IArchitectureExtraction {
  const engines: Record<string, IEngineArchitecture> = {};
  for (const [ name, entry ] of getEntryConfigs(monorepoPath)) {
    engines[name] = extractEngine(monorepoPath, entry);
  }
  const types = new Set(Object.values(engines)
    .flatMap(engine => [ ...Object.values(engine.actors), ...Object.values(engine.mediators) ])
    .map(component => component.type));
  const packages = Object.fromEntries(Object.entries(getPackageDirectories(monorepoPath))
    .filter(([ type ]) => types.has(type)));
  return { engines, packages };
}

/**
 * Compare texts by their code units, independent of the locale.
 * @param a A text.
 * @param b Another text.
 */
export function compareTexts(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

function minus(values: string[], others: string[]): string[] {
  const set = new Set(others);
  return values.filter(value => !set.has(value));
}

/**
 * The key of a bus dependency.
 * @param from The bus of the calling actors.
 * @param to The bus of the called mediator.
 */
export function edgeKey(from: string, to: string): string {
  return JSON.stringify([ from, to ]);
}

/**
 * The buses of a bus dependency.
 * @param key The key of a bus dependency.
 */
export function edgeBuses(key: string): [string, string] {
  return JSON.parse(key);
}

/**
 * Add the buses and bus dependencies to the components of an engine.
 * A bus dependency A to B exists when at least one actor on A calls a mediator over B.
 * @param engine The components of an engine.
 */
export function toGraph(engine: IEngineArchitecture): IArchitectureGraph {
  const edges = new Map<string, string[]>();
  for (const [ id, actor ] of Object.entries(engine.actors)) {
    for (const target of actor.calls) {
      const key = edgeKey(actor.bus, target);
      edges.set(key, [ ...edges.get(key) ?? [], id ]);
    }
  }
  const buses = [ ...new Set([ ...Object.values(engine.actors), ...Object.values(engine.mediators) ]
    .map(component => component.bus)) ].sort(compareTexts);
  return { ...engine, buses, edges: new Map([ ...edges.entries() ].sort(([ a ], [ b ]) => compareTexts(a, b))) };
}

/**
 * The changed type and parameter values of the components that exist on both sides.
 * @param head The components of the head.
 * @param base The components of the base.
 */
export function getParameterChanges(
  head: Record<string, IArchitectureComponent>,
  base: Record<string, IArchitectureComponent>,
): IParameterChange[] {
  const changes: IParameterChange[] = [];
  for (const [ id, after ] of Object.entries(head)) {
    const before = base[id];
    if (before) {
      if (before.type !== after.type) {
        changes.push({
          id,
          param: '@type',
          base: before.type === undefined ? [] : [ before.type ],
          head: after.type === undefined ? [] : [ after.type ],
        });
      }
      const params = [ ...new Set([ ...Object.keys(before.params), ...Object.keys(after.params) ]) ].sort(compareTexts);
      for (const param of params) {
        const [ old, now ] = [ before.params[param] ?? [], after.params[param] ?? [] ];
        if (JSON.stringify(old) !== JSON.stringify(now)) {
          changes.push({ id, param, base: old, head: now });
        }
      }
    }
  }
  return changes;
}

/**
 * Compare the architecture of one engine.
 * @param head The graph of the head.
 * @param base The graph of the base.
 */
export function getEngineChanges(head: IArchitectureGraph, base: IArchitectureGraph): IEngineChanges {
  const headActors = Object.keys(head.actors);
  const baseActors = Object.keys(base.actors);
  const headMediators = Object.keys(head.mediators);
  const baseMediators = Object.keys(base.mediators);
  const headEdges = [ ...head.edges.keys() ];
  const baseEdges = [ ...base.edges.keys() ];
  return {
    busesAdded: minus(head.buses, base.buses),
    busesRemoved: minus(base.buses, head.buses),
    actorsAdded: minus(headActors, baseActors),
    actorsRemoved: minus(baseActors, headActors),
    actorsChanged: getParameterChanges(head.actors, base.actors),
    mediatorsAdded: minus(headMediators, baseMediators),
    mediatorsRemoved: minus(baseMediators, headMediators),
    mediatorsChanged: getParameterChanges(head.mediators, base.mediators),
    edgesAdded: minus(headEdges, baseEdges),
    edgesRemoved: minus(baseEdges, headEdges),
  };
}

/**
 * Compare two extractions, per engine that exists on both sides.
 * @param head The extraction of the head.
 * @param base The extraction of the base.
 */
export function compareArchitectures(
  head: IArchitectureExtraction,
  base: IArchitectureExtraction,
): IArchitectureComparison {
  const headNames = Object.keys(head.engines);
  const baseNames = Object.keys(base.engines);
  return {
    engines: headNames.filter(name => base.engines[name]).map((name) => {
      const headGraph = toGraph(head.engines[name]);
      const baseGraph = toGraph(base.engines[name]);
      return { name, head: headGraph, base: baseGraph, changes: getEngineChanges(headGraph, baseGraph) };
    }),
    enginesAdded: minus(headNames, baseNames),
    enginesRemoved: minus(baseNames, headNames),
    packages: { ...base.packages, ...head.packages },
  };
}

/**
 * If the architecture of any engine changed.
 * @param comparison A comparison.
 */
export function isArchitectureChanged(comparison: IArchitectureComparison): boolean {
  return comparison.enginesAdded.length > 0 ||
    comparison.enginesRemoved.length > 0 ||
    comparison.engines.some(engine => Object.values(engine.changes).some(list => list.length > 0));
}

/**
 * Link a commit, showing its SHA shortened as git does in this repository.
 * @param sha A full commit SHA.
 */
export function commitLink(sha: string): string {
  return `[${sha.slice(0, 10)}](${REPOSITORY_URL}/commit/${encodeURIComponent(sha)})`;
}

/**
 * Format a text as inline code that is safe inside a table cell.
 * @param text A text.
 */
export function code(text: string): string {
  const escaped = text.replaceAll(/\r\n|[\n\r]/gu, ' ').replaceAll('|', '\\|');
  const longestRun = Math.max(0, ...[ ...escaped.matchAll(/`+/gu) ].map(match => match[0].length));
  const fence = '`'.repeat(longestRun + 1);
  const padding = longestRun > 0 ? ' ' : '';
  return `${fence}${padding}${escaped}${padding}${fence}`;
}

/**
 * Format a text as plain text that is safe inside a table cell.
 * @param text A text.
 */
export function cell(text: string): string {
  return text.replaceAll(/\r\n|[\n\r]/gu, ' ').replaceAll('|', '\\|');
}

/**
 * Remove every character from a Mermaid label except letters, digits, spaces and `. # / -`.
 * @param text A text.
 */
export function mermaidLabel(text: string): string {
  return text.replaceAll(/[^\d .#/A-Za-z-]/gu, '');
}

function formatDelta(delta: number): string {
  if (delta > 0) {
    return `+${delta}`;
  }
  return delta < 0 ? `${MINUS}${-delta}` : '';
}

/**
 * Render a Mermaid flowchart of the buses of the main engine.
 * @param engine The main engine.
 * @param core If given, only these buses and the buses they share a dependency with are shown.
 */
export function renderMermaid(engine: IEngineComparison, core?: Set<string>): string {
  const { head, base, changes } = engine;
  const edges = [ ...new Set([ ...base.edges.keys(), ...head.edges.keys() ]) ]
    .sort(compareTexts)
    .filter((key) => {
      const [ from, to ] = edgeBuses(key);
      return from !== to && (!core || core.has(from) || core.has(to));
    });
  const shown = [ ...core ?
    new Set([ ...core, ...edges.flatMap(edgeBuses) ]) :
    new Set([ ...base.buses, ...head.buses ]) ].sort(compareTexts);
  const node = (bus: string): string => `b${shown.indexOf(bus)}`;
  const countOnBus = (ids: string[], graph: IArchitectureGraph, bus: string): number =>
    new Set(ids.filter(id => graph.actors[id].bus === bus)).size;

  const lines = [ 'flowchart LR' ];
  for (const bus of shown) {
    const count = Object.values(head.actors).filter(actor => actor.bus === bus).length;
    const added = countOnBus(changes.actorsAdded, head, bus);
    const removed = countOnBus(changes.actorsRemoved, base, bus);
    const changed = countOnBus(changes.actorsChanged.map(change => change.id), head, bus);
    const isAdded = changes.busesAdded.includes(bus);
    const isRemoved = changes.busesRemoved.includes(bus);
    const annotations = [
      `${count} actor${count === 1 ? '' : 's'}`,
      ...added > 0 ? [ `+${added}` ] : [],
      ...removed > 0 ? [ `${MINUS}${removed}` ] : [],
      ...changed > 0 ? [ `~${changed}` ] : [],
    ];
    let prefix = '';
    if (isAdded) {
      prefix = '+ ';
    } else if (isRemoved) {
      prefix = `${MINUS} `;
    }
    let cls = '';
    if (isAdded || added > 0) {
      cls = ':::added';
    } else if (isRemoved || removed > 0) {
      cls = ':::removed';
    } else if (changed > 0) {
      cls = ':::changed';
    }
    lines.push(`  ${node(bus)}["${prefix}${mermaidLabel(bus)}<br/>${annotations.join(', ')}"]${cls}`);
  }
  const styles: string[] = [];
  for (const [ index, key ] of edges.entries()) {
    const [ from, to ] = edgeBuses(key).map(node);
    if (changes.edgesAdded.includes(key)) {
      lines.push(`  ${from} -- "+" --> ${to}`);
      styles.push(`  linkStyle ${index} stroke:${COLORS.added},stroke-width:3px`);
    } else if (changes.edgesRemoved.includes(key)) {
      lines.push(`  ${from} -. "${MINUS}" .-> ${to}`);
      styles.push(`  linkStyle ${index} stroke:${COLORS.removed},stroke-width:3px`);
    } else {
      lines.push(`  ${from} --> ${to}`);
    }
  }
  lines.push(
    `  classDef added stroke:${COLORS.added},stroke-width:3px`,
    `  classDef removed stroke:${COLORS.removed},stroke-width:3px,stroke-dasharray:6 4`,
    `  classDef changed stroke:${COLORS.changed},stroke-width:3px`,
    ...styles,
  );
  return `\`\`\`mermaid\n${lines.join('\n')}\n\`\`\``;
}

/**
 * Render a Markdown table, of which only the first rows are shown.
 * @param headers The header cells.
 * @param rows The rows of cells.
 * @param limit The maximum number of rows to show.
 */
export function renderTable(headers: string[], rows: string[][], limit: number): string {
  const lines = [
    `| ${headers.join(' | ')} |`,
    `|${headers.map(() => '-').join('|')}|`,
    ...rows.slice(0, limit).map(row => `| ${row.join(' | ')} |`),
  ];
  const omitted = rows.length - limit;
  if (omitted > 0) {
    lines.push('', `${omitted} more row${omitted === 1 ? ' was' : 's were'} left out to keep this report short.`);
  }
  return lines.join('\n');
}

/**
 * The buses of the main engine that changed, or that are an end of a changed dependency.
 * @param engine The main engine.
 */
export function getChangedBuses(engine: IEngineComparison): Set<string> {
  const { head, base, changes } = engine;
  return new Set([
    ...changes.busesAdded,
    ...changes.busesRemoved,
    ...changes.actorsAdded.map(id => head.actors[id].bus),
    ...changes.actorsRemoved.map(id => base.actors[id].bus),
    ...changes.actorsChanged.map(change => head.actors[change.id].bus),
    ...changes.mediatorsAdded.map(id => head.mediators[id].bus),
    ...changes.mediatorsRemoved.map(id => base.mediators[id].bus),
    ...changes.mediatorsChanged.map(change => head.mediators[change.id].bus),
    ...[ ...changes.edgesAdded, ...changes.edgesRemoved ].flatMap(edgeBuses),
  ]);
}

const EMPTY_GRAPH: IArchitectureGraph = { actors: {}, mediators: {}, buses: [], edges: new Map() };

/**
 * A table row that is merged with the equal rows of other engines.
 */
interface IEngineRow {
  key: string;
  cells: string[];
  engine: string;
}

/**
 * Merge equal rows of several engines into one row, which ends with an engines cell.
 * @param rows The rows of all engines.
 * @param engineCount The number of compared engines.
 */
export function mergeEngineRows(rows: IEngineRow[], engineCount: number): string[][] {
  const merged = new Map<string, { cells: string[]; engines: string[] }>();
  for (const { key, cells, engine } of rows) {
    const row = merged.get(key) ?? { cells, engines: []};
    row.engines.push(engine);
    merged.set(key, row);
  }
  return [ ...merged.values() ].map(row => [
    ...row.cells,
    row.engines.length === engineCount ? 'all' : row.engines.map(cell).join(', '),
  ]);
}

/**
 * The table cell of an actor or mediator, linking its package at the given commit.
 * @param component The component.
 * @param id The id of the component.
 * @param packages Per component type, the directory of its package.
 * @param sha The commit to link to.
 */
export function renderComponentCell(
  component: IArchitectureComponent,
  id: string,
  packages: Record<string, string>,
  sha: string,
): string {
  const { type } = component;
  if (type === undefined) {
    return code(id);
  }
  const directory = packages[type];
  const name = directory ?
    `[${code(`@comunica/${directory}`)}](${REPOSITORY_URL}/tree/${encodeURIComponent(sha)}/packages/${encodeURIComponent(directory)})` :
    code(type);
  return `${name}<br>${code(id)}`;
}

/**
 * The rows of the added and removed bus dependencies, with the actors that cause them.
 * @param comparison A comparison.
 */
export function getDependencyRows(comparison: IArchitectureComparison): string[][] {
  return mergeEngineRows(comparison.engines.flatMap((engine) => {
    const sides: [string[], string, IArchitectureGraph][] = [
      [ engine.changes.edgesAdded, '+', engine.head ],
      [ engine.changes.edgesRemoved, MINUS, engine.base ],
    ];
    return sides.flatMap(([ keys, sign, graph ]) => keys.map((key) => {
      const [ from, to ] = edgeBuses(key);
      const causes = graph.edges.get(key)!;
      return {
        key: JSON.stringify([ sign, key, causes ]),
        cells: [ `**${sign}** ${code(`${from} \u2192 ${to}`)}`, causes.map(code).join(', ') ],
        engine: engine.name,
      };
    }));
  }), comparison.engines.length);
}

/**
 * The rows of the actors that were added or removed in any engine, with their state in every engine.
 * @param comparison A comparison.
 * @param added If the added actors are listed, otherwise the removed ones.
 * @param sha The commit to link the packages of the actors to.
 */
export function getPresenceRows(comparison: IArchitectureComparison, added: boolean, sha: string): string[][] {
  const { engines } = comparison;
  const side = added ? 'head' : 'base';
  const other = added ? 'base' : 'head';
  const ids = [ ...new Set(engines.flatMap(engine => engine.changes[added ? 'actorsAdded' : 'actorsRemoved'])) ]
    .sort(compareTexts);
  return ids.map((id) => {
    const actor = engines.find(engine => engine[side].actors[id])![side].actors[id];
    return [
      renderComponentCell(actor, id, comparison.packages, sha),
      actor.calls.length > 0 ? actor.calls.map(code).join(', ') : 'none',
      ...engines.map((engine) => {
        if (!engine[side].actors[id]) {
          return 'absent';
        }
        if (engine[other].actors[id]) {
          return 'present';
        }
        return added ? '**+ added**' : `**${MINUS} removed**`;
      }),
    ];
  });
}

/**
 * The values of a parameter, where the values that the other side lacks are marked.
 * @param values The values of this side.
 * @param others The values of the other side.
 * @param sign The mark.
 */
export function renderValues(values: string[], others: string[], sign: string): string {
  if (values.length === 0) {
    return 'not set';
  }
  return values.map(value => others.includes(value) ? code(value) : `**${sign}** ${code(value)}`).join('<br>');
}

/**
 * The rows of the changed types and parameters of actors and mediators that exist on both sides.
 * @param comparison A comparison.
 * @param sha The commit to link the packages of the components to.
 */
export function getParameterRows(comparison: IArchitectureComparison, sha: string): string[][] {
  return mergeEngineRows(comparison.engines.flatMap(engine => [
    ...engine.changes.actorsChanged,
    ...engine.changes.mediatorsChanged,
  ].map(change => ({
    key: JSON.stringify(change),
    cells: [
      renderComponentCell(
        engine.head.actors[change.id] ?? engine.head.mediators[change.id],
        change.id,
        comparison.packages,
        sha,
      ),
      code(change.param),
      renderValues(change.base, change.head, MINUS),
      renderValues(change.head, change.base, '+'),
    ],
    engine: engine.name,
  }))), comparison.engines.length);
}

/**
 * The rows of the counts of buses, actors, mediators and bus dependencies of one engine.
 * @param engine An engine.
 */
export function getCountRows(engine: IEngineComparison): string[][] {
  const size = (graph: IArchitectureGraph): number[] =>
    [ graph.buses.length, Object.keys(graph.actors).length, Object.keys(graph.mediators).length, graph.edges.size ];
  const before = size(engine.base);
  const after = size(engine.head);
  return [ 'Buses', 'Actors', 'Mediators', 'Bus dependencies' ].map((name, index) => [
    name,
    String(before[index]),
    String(after[index]),
    formatDelta(after[index] - before[index]),
  ]);
}

/**
 * Render the architecture impact report of a pull request as Markdown.
 * Tables are cut until the report fits in the maximum length.
 * @param comparison The comparison of the pull request with its base.
 * @param options The compared commits.
 */
export function renderArchitectureReport(
  comparison: IArchitectureComparison,
  options: IArchitectureReportOptions,
): string {
  const main = comparison.engines.find(engine => engine.name === MAIN_ENGINE) ?? {
    name: MAIN_ENGINE,
    head: EMPTY_GRAPH,
    base: EMPTY_GRAPH,
    changes: getEngineChanges(EMPTY_GRAPH, EMPTY_GRAPH),
  };
  const engineHeaders = comparison.engines.map(engine => cell(engine.name));
  const sections: [string, string, string[], string[][]][] = [
    [ 'Bus dependencies', '', [ 'Dependency', 'Caused by', 'Engines' ], getDependencyRows(comparison) ],
    [
      'Added actors',
      'An actor that is added to one engine but absent from another is worth a second look.',
      [ 'Actor', 'Calls buses', ...engineHeaders ],
      getPresenceRows(comparison, true, options.headSha),
    ],
    [
      'Removed actors',
      '',
      [ 'Actor', 'Called buses', ...engineHeaders ],
      getPresenceRows(comparison, false, options.baseSha),
    ],
    [
      'Changed parameters of existing actors and mediators',
      'Configs outside this repository that override these components may need the same change.',
      [ 'Component', 'Parameter', 'Base', 'Head', 'Engines' ],
      getParameterRows(comparison, options.headSha),
    ],
  ];
  const onlyIn: [string, string[]][] = [[ 'head', comparison.enginesAdded ], [ 'base', comparison.enginesRemoved ]];
  const intro = [
    `Base ${commitLink(options.baseSha)}, head ${commitLink(options.headSha)}.`,
    `The counts and graphs show the engine \`@comunica/${MAIN_ENGINE}\`.`,
    ...onlyIn
      .filter(([ , names ]) => names.length > 0)
      .map(([ side, names ]) => `Engines only in the ${side}, which are not compared: ${names.map(code).join(', ')}.`),
  ];
  const core = getChangedBuses(main);
  const focus = core.size > 0 ?
      [
        '## Changed buses and the buses they exchange actions with',
        [
          'An arrow from bus A to bus B means that at least one actor on A calls a mediator over B.',
          `Marked are added (\`+\`, green) and removed (\`${MINUS}\`, red) buses, actors and dependencies,`,
          'and actors with changed parameters (`~`, blue). Dependencies of a bus on itself are not drawn.',
        ].join(' '),
        renderMermaid(main, core),
      ] :
      [];
  const footer = [
    'Derived from the config files of the engine packages.',
    'Not covered are parameters that only have a default value in TypeScript, such as a `@default` annotation,',
    'and components of which the id does not start with `urn:comunica:default:`.',
  ].join(' ');

  // The marker identifies the comment of the report
  const render = (limit: number): string => `${[
    '<!-- architecture-impact -->',
    '# Architecture impact',
    intro.join(' '),
    ...isArchitectureChanged(comparison) ?
        [] :
        [ 'No buses, actors, mediators, bus dependencies or parameters changed in any engine.' ],
    renderTable([ '', 'Base', 'Head', 'Change' ], getCountRows(main), Number.POSITIVE_INFINITY),
    ...focus,
    `<details>\n<summary>Show all ${main.head.buses.length} buses</summary>\n\n${renderMermaid(main)}\n\n</details>`,
    ...sections.flatMap(([ heading, text, headers, rows ]) => rows.length === 0 ?
        [] :
        [ `## ${heading}`, ...text ? [ text ] : [], renderTable(headers, rows, limit) ]),
    footer,
  ].join('\n\n')}\n`;

  const maxLength = options.maxLength ?? MAX_REPORT_LENGTH;
  let limit = Math.max(0, ...sections.map(([ , , , rows ]) => rows.length));
  let markdown = render(limit);
  while (markdown.length > maxLength && limit > 0) {
    limit = Math.floor(limit / 2);
    markdown = render(limit);
  }
  return markdown;
}
