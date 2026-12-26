// Parses the SIB example queries into triple patterns with join context and ground-truth endpoint.
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import type * as RDF from '@rdfjs/types';
import { toAlgebra } from '@traqula/algebra-sparql-1-2';
import { Parser as SparqlParser } from '@traqula/parser-sparql-1-2';
import { Parser as TurtleParser, Store } from 'n3';

const ROOT = '/home/user/sib-swiss/sparql-examples/examples';
const SH = 'http://www.w3.org/ns/shacl#';
const SCHEMA_TARGET = 'https://schema.org/target';

export interface Term { t: 'iri' | 'var' | 'lit' | 'alt'; v: string | string[] }
export interface Pattern { id: number; s: Term; p: Term; o: Term; truth: string | null; ctx: number[] }
export interface Query { id: string; group: string; target: string; services: string[]; patterns: Pattern[] }

// Simplified operator tree: which patterns are joined, optional or alternative.
type Node = { kind: 'pats'; ids: number[] } | { kind: 'join' | 'union'; ch: Node[] } | { kind: 'left'; l: Node; r: Node };
interface State { patterns: Pattern[]; fresh: number; services: Set<string> }
type Triple = Pick<Pattern, 's' | 'p' | 'o'>;

function term(t: RDF.Term): Term {
  if (t.termType === 'NamedNode') {
    return { t: 'iri', v: t.value };
  }
  if (t.termType === 'Variable' || t.termType === 'BlankNode') {
    return { t: 'var', v: t.value };
  }
  return { t: 'lit', v: t.value };
}

function expandPath(st: State, s: Term, path: any, o: Term): Triple[] {
  const fresh = (): Term => ({ t: 'var', v: `__path${st.fresh++}` });
  switch (path.type) {
    case 'link': return [{ s, p: { t: 'iri', v: path.iri.value }, o }];
    case 'inv': return expandPath(st, o, path.path, s);
    case 'seq': {
      const out: Triple[] = [];
      let current = s;
      for (const [ i, part ] of path.input.entries()) {
        const next = i === path.input.length - 1 ? o : fresh();
        out.push(...expandPath(st, current, part, next));
        current = next;
      }
      return out;
    }
    case 'alt':
      if (path.input.every((x: any) => x.type === 'link')) {
        return [{ s, p: { t: 'alt', v: path.input.map((x: any) => x.iri.value) }, o }];
      }
      // Branches are alternatives, so their ends are detached to keep them out of join pruning.
      return path.input.flatMap((part: any) => expandPath(st, fresh(), part, fresh()));
    case 'OneOrMorePath':
      return [ ...expandPath(st, s, path.path, fresh()), ...expandPath(st, fresh(), path.path, o) ];
    case 'ZeroOrMorePath':
    case 'ZeroOrOnePath':
      return expandPath(st, fresh(), path.path, fresh());
    default: return [{ s, p: fresh(), o }];
  }
}

function build(st: State, op: any, service: string | null): Node {
  const register = (triples: Triple[]): Node => ({ kind: 'pats', ids: triples.map((triple) => {
    st.patterns.push({ id: st.patterns.length, ...triple, truth: service, ctx: []});
    return st.patterns.length - 1;
  }) });
  switch (op.type) {
    case 'bgp':
      return register(op.patterns.map((p: RDF.Quad) => ({ s: term(p.subject), p: term(p.predicate), o: term(p.object) })));
    case 'path': return register(expandPath(st, term(op.subject), op.predicate, term(op.object)));
    case 'join': return { kind: 'join', ch: op.input.map((child: any) => build(st, child, service)) };
    case 'leftjoin':
    case 'minus': return { kind: 'left', l: build(st, op.input[0], service), r: build(st, op.input[1], service) };
    case 'union': return { kind: 'union', ch: op.input.map((child: any) => build(st, child, service)) };
    case 'service': {
      const name = op.name.termType === 'NamedNode' ? op.name.value : '?';
      st.services.add(name);
      return build(st, op.input, name);
    }
    default:
      if (Array.isArray(op.input)) {
        return { kind: 'join', ch: op.input.map((child: any) => build(st, child, service)) };
      }
      return op.input ? build(st, op.input, service) : { kind: 'pats', ids: []};
  }
}

// Patterns that every solution of this node must match.
function mandatory(node: Node): number[] {
  if (node.kind === 'pats') {
    return node.ids;
  }
  if (node.kind === 'join') {
    return node.ch.flatMap(mandatory);
  }
  return node.kind === 'left' ? mandatory(node.l) : [];
}

// Gives each pattern the patterns it is inner-joined with, which may be used to prune its sources.
function assign(st: State, node: Node, inherited: number[]): void {
  if (node.kind === 'pats') {
    for (const id of node.ids) {
      st.patterns[id].ctx = [ ...new Set([ ...inherited, ...node.ids ]) ].filter(other => other !== id);
    }
  } else if (node.kind === 'join') {
    for (const [ i, child ] of node.ch.entries()) {
      assign(st, child, [ ...inherited, ...node.ch.filter((_, j) => j !== i).flatMap(mandatory) ]);
    }
  } else if (node.kind === 'left') {
    assign(st, node.l, inherited);
    assign(st, node.r, [ ...inherited, ...mandatory(node.l) ]);
  } else {
    for (const child of node.ch) {
      assign(st, child, inherited);
    }
  }
}

function readTurtle(file: string): Store {
  return new Store(new TurtleParser({ baseIRI: `file://${file}` }).parse(readFileSync(file, 'utf8')));
}

function prefixesOf(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const store = readTurtle(file);
    for (const declaration of store.getObjects(null, `${SH}declare`, null)) {
      const prefix = store.getObjects(declaration, `${SH}prefix`, null)[0];
      const namespace = store.getObjects(declaration, `${SH}namespace`, null)[0];
      if (prefix && namespace) {
        out[prefix.value] = namespace.value;
      }
    }
  } catch {
    // Directories without a prefix file fall back to the shared prefixes.
  }
  return out;
}

export interface Example {
  id: string;
  group: string;
  kind: string;
  target?: string;
  text: string;
  prefixes: Record<string, string>;
}

export function* examples(): Generator<Example> {
  const basePrefixes = prefixesOf(`${ROOT}/prefixes.ttl`);
  for (const file of globSync(`${ROOT}/*/*.ttl`).sort()) {
    if (file.endsWith('prefixes.ttl')) {
      continue;
    }
    const prefixes = { ...basePrefixes, ...prefixesOf(`${dirname(file)}/prefixes.ttl`) };
    const store = readTurtle(file);
    const id = relative(ROOT, file);
    for (const kind of [ 'select', 'ask', 'construct', 'describe' ]) {
      for (const quad of store.getQuads(null, `${SH}${kind}`, null, null)) {
        const target = store.getObjects(quad.subject, SCHEMA_TARGET, null)[0]?.value;
        yield { id, group: id.split('/')[0], kind, target, text: quad.object.value, prefixes };
      }
    }
  }
}

export function parse(text: string, prefixes: Record<string, string>, quads = false): any {
  return toAlgebra(new SparqlParser().parse(text, { prefixes }), { quads, blankToVariable: true, prefixes });
}

export function extract(operation: unknown): { patterns: Pattern[]; services: string[] } {
  const st: State = { patterns: [], fresh: 0, services: new Set() };
  assign(st, build(st, operation, null), []);
  return { patterns: st.patterns, services: [ ...st.services ] };
}

if (import.meta.main) {
  const queries: Query[] = [];
  const errors: Record<string, number> = {};
  let total = 0;
  for (const example of examples()) {
    total++;
    try {
      const { patterns, services } = extract(parse(example.text, example.prefixes));
      if (example.target && patterns.length > 0) {
        queries.push({ id: example.id, group: example.group, target: example.target, services, patterns });
      }
    } catch (error: unknown) {
      const message = String((error as Error).message).split('\n')[0].slice(0, 70);
      errors[message] = (errors[message] ?? 0) + 1;
    }
  }
  writeFileSync('data/workload.json', JSON.stringify(queries));
  const federated = queries.filter(query => query.services.length > 0);
  console.log(`${queries.length} usable of ${total} queries; ${federated.length} federated; ` +
    `${queries.reduce((sum, query) => sum + query.patterns.length, 0)} patterns`);
  console.log('parse errors:', Object.entries(errors).sort((a, b) => b[1] - a[1]).slice(0, 8));
}
