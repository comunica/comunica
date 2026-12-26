import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as Path from 'node:path';
import type {
  IArchitectureComponent,
  IArchitectureExtraction,
  IEngineArchitecture,
} from '../lib/architectureImpact';
import {
  code,
  commitLink,
  compareArchitectures,
  compareTexts,
  extractArchitecture,
  getCountRows,
  getEngineChanges,
  isArchitectureChanged,
  mermaidLabel,
  normalizeValue,
  renderArchitectureReport,
  renderComponentCell,
  renderMermaid,
  renderTable,
  resolveImport,
  toGraph,
  walkJson,
} from '../lib/architectureImpact';

const OPTIONS = { headSha: 'headsha', baseSha: 'basesha' };

function component(
  bus: string,
  type: string | undefined,
  params: Record<string, string[]> = {},
  calls: string[] = [],
): IArchitectureComponent {
  return { bus, ...type === undefined ? {} : { type }, params, calls };
}

function extraction(
  engines: Record<string, IEngineArchitecture>,
  packages: Record<string, string> = {},
): IArchitectureExtraction {
  return { engines, packages };
}

describe('extractArchitecture', () => {
  let monorepo: string;

  beforeEach(() => {
    monorepo = mkdtempSync(Path.join(tmpdir(), 'architecture-impact-'));
  });

  afterEach(() => {
    rmSync(monorepo, { recursive: true, force: true });
  });

  function write(file: string, contents: unknown): void {
    mkdirSync(Path.dirname(Path.join(monorepo, file)), { recursive: true });
    writeFileSync(Path.join(monorepo, file), typeof contents === 'string' ? contents : JSON.stringify(contents));
  }

  function writeMonorepo(): void {
    write('engines/query-sparql/config/config-default.json', { import: [ 'ccqs:config/config-default.json' ]});
    write('engines/query-sparql/config/README.md', 'Not a config');
    write('engines/query-sparql-file/config/config-default.json', {
      import: [ 'ccqs:config/config-default.json', 'ccqs:config/file.json' ],
    });
    write('engines/query-sparql-file/config/config-browser.json', { import: 'ccqs:config/config-default.json' });
    mkdirSync(Path.join(monorepo, 'engines', 'query-without-config'));
    write('engines/config-query-sparql/config/unused.json', {
      '@id': 'urn:comunica:default:unused/actors#a',
      '@type': 'Unused',
    });
    write('engines/config-query-sparql/config/config-default.json', {
      import: [
        'ccqs:config/http/actors.json',
        'ccqs:config/http/mediators.json',
        'cces:config/functions.json',
        'ccqs:config/http/actors.json',
      ],
    });
    write('engines/config-query-sparql/config/http/actors.json', {
      '@context': [{ '@id': 'urn:comunica:default:context/actors#ignored', '@type': 'Ignored' }],
      '@graph': [
        {
          '@id': 'urn:comunica:default:http/actors#fetch',
          '@type': 'ActorHttpFetch',
          mediatorRdfParse: { '@id': 'urn:comunica:default:rdf-parse/mediators#main' },
          beforeActors: [{ '@id': 'urn:comunica:default:http/actors#proxy' }],
          nested: { '@list': [{ '@id': 'urn:comunica:default:init/mediators#main' }]},
        },
        { '@id': 'urn:comunica:default:http/actors#proxy' },
        { '@id': 'urn:other:http/actors#other', '@type': 'Other' },
      ],
    });
    write('engines/config-query-sparql/config/http/mediators.json', {
      '@id': 'urn:comunica:default:http/mediators#main',
      '@type': 'MediatorNumber',
      bus: { '@id': 'ActorHttp:_default_bus' },
    });
    write('engines/config-query-sparql/config/file.json', [
      {
        '@id': 'urn:comunica:default:http/actors#fetch',
        timeout: 5,
        beforeActors: { '@id': 'urn:comunica:default:http/actors#limit' },
      },
      {
        '@id': 'urn:comunica:default:rdf-parse/actors#n3',
        mediaTypePriorities: { 'text/turtle': 1, 'text/n3': [ true, null ]},
      },
    ]);
    write('engines/config-expressions-sparql/config/functions.json', {
      '@id': 'urn:comunica:default:function-factory/actors#abs',
      '@type': 'ActorFunctionFactoryAbs',
    });
    write('packages/actor-http-fetch/lib/ActorHttpFetch.ts', 'export class ActorHttpFetch extends ActorHttp {}');
    write('packages/actor-http-fetch/lib/README.md', 'export class NotTypeScript {}');
    write('packages/duplicate/lib/Duplicate.ts', 'export class ActorHttpFetch {}\nexport class Unused {}');
    write('packages/mediator-number/lib/MediatorNumber.ts', 'export abstract class MediatorNumber {}');
    mkdirSync(Path.join(monorepo, 'packages', 'without-lib'));
  }

  const fetch = {
    bus: 'http',
    type: 'ActorHttpFetch',
    params: {
      mediatorRdfParse: [ 'rdf-parse/mediators#main' ],
      beforeActors: [ 'http/actors#proxy' ],
      nested: [ '{ @list: init/mediators#main }' ],
    },
    calls: [ 'init', 'rdf-parse' ],
  };
  const mediators = {
    'http/mediators#main': {
      bus: 'http',
      type: 'MediatorNumber',
      params: { bus: [ 'ActorHttp:_default_bus' ]},
      calls: [],
    },
  };
  const abs = { bus: 'function-factory', type: 'ActorFunctionFactoryAbs', params: {}, calls: []};

  it('extracts all engines, following imports through both prefixes and merging definitions of the same id', () => {
    writeMonorepo();
    const result = extractArchitecture(monorepo);
    expect(Object.keys(result.engines)).toEqual([ 'query-sparql', 'query-sparql-file', 'query-sparql-file (browser)' ]);
    expect(result.engines['query-sparql']).toEqual({
      actors: { 'function-factory/actors#abs': abs, 'http/actors#fetch': fetch },
      mediators,
    });
    expect(result.engines['query-sparql-file (browser)']).toEqual(result.engines['query-sparql']);
    expect(result.engines['query-sparql-file']).toEqual({
      actors: {
        'function-factory/actors#abs': abs,
        'http/actors#fetch': {
          ...fetch,
          params: {
            beforeActors: [ 'http/actors#limit', 'http/actors#proxy' ],
            mediatorRdfParse: [ 'rdf-parse/mediators#main' ],
            nested: [ '{ @list: init/mediators#main }' ],
            timeout: [ '5' ],
          },
        },
        'rdf-parse/actors#n3': {
          bus: 'rdf-parse',
          params: { mediaTypePriorities: [ '{ text/turtle: 1, text/n3: true, null }' ]},
          calls: [],
        },
      },
      mediators,
    });
    expect(result.packages).toEqual({ ActorHttpFetch: 'actor-http-fetch', MediatorNumber: 'mediator-number' });
  });

  it('throws on an import with an unknown prefix', () => {
    write('engines/query-sparql/config/config-default.json', { import: [ 'other:config/a.json' ]});
    expect(() => extractArchitecture(monorepo)).toThrow('Unknown import prefix in other:config/a.json');
  });

  it('throws on an import of a file that does not exist', () => {
    write('engines/query-sparql/config/config-default.json', { import: [ 'ccqs:config/missing.json' ]});
    expect(() => extractArchitecture(monorepo))
      .toThrow(`Could not find ccqs:config/missing.json, imported by ${Path.join('engines', 'query-sparql', 'config', 'config-default.json')}`);
  });
});

describe('resolveImport', () => {
  it('resolves both prefixes', () => {
    expect(resolveImport('ccqs:config/a.json'))
      .toBe(Path.join('engines', 'config-query-sparql', 'config', 'a.json'));
    expect(resolveImport('cces:config/a.json'))
      .toBe(Path.join('engines', 'config-expressions-sparql', 'config', 'a.json'));
  });

  it('throws on an import without a prefix', () => {
    expect(() => resolveImport('config/a.json'))
      .toThrow('Unknown import prefix in config/a.json, expected one of: ccqs, cces');
  });
});

describe('walkJson', () => {
  it('visits all objects except those in @context', () => {
    const visited: unknown[] = [];
    walkJson({ '@context': { a: {}}, b: [{ c: 1 }, 'd' ]}, node => visited.push(node));
    expect(visited).toEqual([{ '@context': { a: {}}, b: [{ c: 1 }, 'd' ]}, { c: 1 }]);
  });
});

describe('normalizeValue', () => {
  it('normalizes literals, references, lists and objects', () => {
    expect(normalizeValue('a')).toEqual([ '"a"' ]);
    expect(normalizeValue([ 1, { '@id': 'urn:comunica:default:a/actors#b' }, { '@id': 'urn:x' }])).toEqual([
      '1',
      'a/actors#b',
      'urn:x',
    ]);
    expect(normalizeValue({ '@id': 'urn:x', '@type': 'X', p: [ false ]}))
      .toEqual([ '{ @id: "urn:x", @type: "X", p: false }' ]);
  });
});

describe('compareTexts', () => {
  it('compares by code units', () => {
    expect(compareTexts('a', 'a')).toBe(0);
    expect(compareTexts('B', 'a')).toBe(-1);
    expect(compareTexts('a-b', 'a')).toBe(1);
  });
});

describe('commitLink', () => {
  it('shortens the SHA and links the full commit', () => {
    expect(commitLink('d29801d0ba80ac6de62a19d7dbb127f9feede0b4')).toBe(
      '[d29801d0ba](https://github.com/comunica/comunica/commit/d29801d0ba80ac6de62a19d7dbb127f9feede0b4)',
    );
  });
});

describe('code', () => {
  it('formats inline code that is safe in a table cell', () => {
    expect(code('a')).toBe('`a`');
    expect(code('a|b')).toBe('`a\\|b`');
    expect(code('a\nb\r\nc\rd')).toBe('`a b c d`');
    expect(code('a`b')).toBe('`` a`b ``');
    expect(code('a``b`')).toBe('``` a``b` ```');
  });
});

describe('mermaidLabel', () => {
  it('keeps only letters, digits, spaces and . # / -', () => {
    expect(mermaidLabel('rdf-join/actors#a b.c_"]<x>')).toBe('rdf-join/actors#a b.cx');
  });
});

describe('renderTable', () => {
  it('cuts rows above the limit', () => {
    const rows = [[ '1' ], [ '2' ], [ '3' ]];
    expect(renderTable([ 'A' ], rows, 3)).toBe('| A |\n|-|\n| 1 |\n| 2 |\n| 3 |');
    expect(renderTable([ 'A' ], rows, 2))
      .toBe('| A |\n|-|\n| 1 |\n| 2 |\n\n1 more row was left out to keep this report short.');
    expect(renderTable([ 'A' ], rows, 0)).toBe('| A |\n|-|\n\n3 more rows were left out to keep this report short.');
  });
});

describe('renderComponentCell', () => {
  it('links the package of a known type', () => {
    expect(renderComponentCell(component('a', 'T'), 'a/actors#x', { T: 'actor-a' }, 'sha'))
      .toBe('[`@comunica/actor-a`](https://github.com/comunica/comunica/tree/sha/packages/actor-a)<br>`a/actors#x`');
  });

  it('shows an unknown type without a link', () => {
    expect(renderComponentCell(component('a', 'T'), 'a/actors#x', {}, 'sha')).toBe('`T`<br>`a/actors#x`');
  });

  it('shows only the id without a type', () => {
    expect(renderComponentCell(component('a', undefined), 'a/actors#x', {}, 'sha')).toBe('`a/actors#x`');
  });
});

describe('compareArchitectures', () => {
  const engine: IEngineArchitecture = {
    actors: { 'a/actors#x': component('a', 'T', { p: [ '1' ]}, [ 'b' ]) },
    mediators: { 'b/mediators#main': component('b', 'M') },
  };

  it('reports an unchanged pair as unchanged', () => {
    const comparison = compareArchitectures(
      extraction({ 'query-sparql': engine }),
      extraction({ 'query-sparql': engine }),
    );
    expect(isArchitectureChanged(comparison)).toBe(false);
    const report = renderArchitectureReport(comparison, OPTIONS);
    expect(report).not.toContain('## ');
    expect(report).toBe(`<!-- architecture-impact -->

# Architecture impact

Base [basesha](https://github.com/comunica/comunica/commit/basesha), head [headsha](https://github.com/comunica/comunica/commit/headsha). The counts and graphs show the engine \`@comunica/query-sparql\`.

No buses, actors, mediators, bus dependencies or parameters changed in any engine.

|  | Base | Head | Change |
|-|-|-|-|
| Buses | 2 | 2 |  |
| Actors | 1 | 1 |  |
| Mediators | 1 | 1 |  |
| Bus dependencies | 1 | 1 |  |

<details>
<summary>Show all 2 buses</summary>

\`\`\`mermaid
flowchart LR
  b0["a<br/>1 actor"]
  b1["b<br/>0 actors"]
  b0 --> b1
  classDef added stroke:#1a7f37,stroke-width:3px
  classDef removed stroke:#cf222e,stroke-width:3px,stroke-dasharray:6 4
  classDef changed stroke:#0969da,stroke-width:3px
\`\`\`

</details>

Derived from the config files of the engine packages. Not covered are parameters that only have a default value in TypeScript, such as a \`@default\` annotation, and components of which the id does not start with \`urn:comunica:default:\`.
`);
  });

  it('only compares engines that exist on both sides', () => {
    const comparison = compareArchitectures(
      extraction({ 'query-sparql': engine, 'query-new': engine }),
      extraction({ 'query-sparql': engine, 'query-old': engine }),
    );
    expect(comparison.engines.map(entry => entry.name)).toEqual([ 'query-sparql' ]);
    expect(isArchitectureChanged(comparison)).toBe(true);
    expect(renderArchitectureReport(comparison, OPTIONS)).toContain(
      'Engines only in the head, which are not compared: `query-new`. ' +
      'Engines only in the base, which are not compared: `query-old`.',
    );
  });

  it('shows empty counts and graphs if the main engine is missing', () => {
    const comparison = compareArchitectures(extraction({ other: engine }), extraction({ other: engine }));
    const report = renderArchitectureReport(comparison, OPTIONS);
    expect(report).toContain('| Buses | 0 | 0 |  |');
    expect(report).toContain('<summary>Show all 0 buses</summary>');
  });

  it('reports a parameter that is removed', () => {
    const base = { actors: { 'a/actors#x': component('a', 'T', { p: [ '1' ]}) }, mediators: {}};
    const head = { actors: { 'a/actors#x': component('a', 'T') }, mediators: {}};
    expect(getEngineChanges(toGraph(head), toGraph(base)).actorsChanged).toEqual([
      { id: 'a/actors#x', param: 'p', base: [ '1' ], head: []},
    ]);
  });

  it('counts what was removed', () => {
    const removed = compareArchitectures(
      extraction({ 'query-sparql': { actors: {}, mediators: {}}}),
      extraction({ 'query-sparql': { actors: { 'a/actors#x': component('a', 'T', {}, [ 'b' ]) }, mediators: {}}}),
    );
    expect(getCountRows(removed.engines[0])).toEqual([
      [ 'Buses', '1', '0', '\u22121' ],
      [ 'Actors', '1', '0', '\u22121' ],
      [ 'Mediators', '0', '0', '' ],
      [ 'Bus dependencies', '1', '0', '\u22121' ],
    ]);
  });

  it('reports a changed type, including a type that is set on one side only', () => {
    const base = {
      actors: { 'a/actors#x': component('a', 'T'), 'a/actors#y': component('a', undefined) },
      mediators: {},
    };
    const head = {
      actors: { 'a/actors#x': component('a', undefined), 'a/actors#y': component('a', 'U') },
      mediators: {},
    };
    expect(getEngineChanges(toGraph(head), toGraph(base)).actorsChanged).toEqual([
      { id: 'a/actors#x', param: '@type', base: [ 'T' ], head: []},
      { id: 'a/actors#y', param: '@type', base: [], head: [ 'U' ]},
    ]);
  });
});

describe('renderArchitectureReport', () => {
  const base: IEngineArchitecture = {
    actors: {
      'init/actors#query': component(
        'init',
        'ActorInitQuery',
        { mediatorQueryProcess: [ 'query-process/mediators#main' ]},
        [ 'query-process' ],
      ),
      'query-process/actors#sequential': component('query-process', 'S', {}, [ 'query-parse', 'query-process' ]),
      'old/actors#gone': component('old', 'ActorOld', {}, [ 'query-parse' ]),
      'query-parse/actors#a': component('query-parse', 'P', { p: [ '1' ]}),
      'query-parse/actors#removed': component('query-parse', 'R'),
      'far/actors#a': component('far', 'F', {}, [ 'far-away' ]),
    },
    mediators: {
      'query-process/mediators#main': component('query-process', 'M'),
      'query-parse/mediators#main': component('query-parse', 'M', { bus: [ 'x' ]}),
      'old/mediators#gone': component('old', 'M'),
      'far-away/mediators#main': component('far-away', 'M'),
    },
  };
  const head: IEngineArchitecture = {
    actors: {
      'init/actors#query': component('init', 'ActorInitQuery', {
        mediatorQueryProcess: [ 'query-process/mediators#main' ],
        mediatorWarmup: [ 'warmup/mediators#main' ],
      }, [ 'query-process', 'warmup' ]),
      'warmup/actors#sampled': component('warmup', 'W'),
      'query-process/actors#sequential': base.actors['query-process/actors#sequential'],
      'query-parse/actors#a': component('query-parse', 'P2', { p: [ '1', '2' ]}),
      'query-parse/actors#new': component('query-parse', 'N', {}, [ 'query-process' ]),
      'far/actors#a': base.actors['far/actors#a'],
    },
    mediators: {
      'query-process/mediators#main': component('query-process', 'M'),
      'query-parse/mediators#main': component('query-parse', 'M', { bus: [ 'y' ]}),
      'warmup/mediators#main': component('warmup', 'M'),
      'far-away/mediators#main': component('far-away', 'M'),
    },
  };
  const unchangedEngine: IEngineArchitecture = {
    actors: {
      'warmup/actors#sampled': head.actors['warmup/actors#sampled'],
      'query-parse/actors#removed': base.actors['query-parse/actors#removed'],
    },
    mediators: {},
  };
  const packages = { ActorInitQuery: 'actor-init-query', W: 'actor-warmup-sampled', ActorOld: 'actor-old' };
  const comparison = compareArchitectures(
    extraction({ 'query-sparql': head, 'query-sparql-file': unchangedEngine, 'query-sparql-rdfjs': head }, packages),
    extraction({ 'query-sparql': base, 'query-sparql-file': unchangedEngine, 'query-sparql-rdfjs': base }, packages),
  );

  it('renders every kind of change', () => {
    const report = renderArchitectureReport(comparison, OPTIONS);
    expect(isArchitectureChanged(comparison)).toBe(true);
    expect(report).toBe(`<!-- architecture-impact -->

# Architecture impact

Base [basesha](https://github.com/comunica/comunica/commit/basesha), head [headsha](https://github.com/comunica/comunica/commit/headsha). The counts and graphs show the engine \`@comunica/query-sparql\`.

|  | Base | Head | Change |
|-|-|-|-|
| Buses | 6 | 6 |  |
| Actors | 6 | 6 |  |
| Mediators | 4 | 4 |  |
| Bus dependencies | 5 | 6 | +1 |

## Changed buses and the buses they exchange actions with

An arrow from bus A to bus B means that at least one actor on A calls a mediator over B. Marked are added (\`+\`, green) and removed (\`−\`, red) buses, actors and dependencies, and actors with changed parameters (\`~\`, blue). Dependencies of a bus on itself are not drawn.

\`\`\`mermaid
flowchart LR
  b0["init<br/>1 actor, ~1"]:::changed
  b1["− old<br/>0 actors, −1"]:::removed
  b2["query-parse<br/>2 actors, +1, −1, ~1"]:::added
  b3["query-process<br/>1 actor"]
  b4["+ warmup<br/>1 actor, +1"]:::added
  b0 --> b3
  b0 -- "+" --> b4
  b1 -. "−" .-> b2
  b2 -- "+" --> b3
  b3 --> b2
  classDef added stroke:#1a7f37,stroke-width:3px
  classDef removed stroke:#cf222e,stroke-width:3px,stroke-dasharray:6 4
  classDef changed stroke:#0969da,stroke-width:3px
  linkStyle 1 stroke:#1a7f37,stroke-width:3px
  linkStyle 2 stroke:#cf222e,stroke-width:3px
  linkStyle 3 stroke:#1a7f37,stroke-width:3px
\`\`\`

<details>
<summary>Show all 6 buses</summary>

\`\`\`mermaid
flowchart LR
  b0["far<br/>1 actor"]
  b1["far-away<br/>0 actors"]
  b2["init<br/>1 actor, ~1"]:::changed
  b3["− old<br/>0 actors, −1"]:::removed
  b4["query-parse<br/>2 actors, +1, −1, ~1"]:::added
  b5["query-process<br/>1 actor"]
  b6["+ warmup<br/>1 actor, +1"]:::added
  b0 --> b1
  b2 --> b5
  b2 -- "+" --> b6
  b3 -. "−" .-> b4
  b4 -- "+" --> b5
  b5 --> b4
  classDef added stroke:#1a7f37,stroke-width:3px
  classDef removed stroke:#cf222e,stroke-width:3px,stroke-dasharray:6 4
  classDef changed stroke:#0969da,stroke-width:3px
  linkStyle 2 stroke:#1a7f37,stroke-width:3px
  linkStyle 3 stroke:#cf222e,stroke-width:3px
  linkStyle 4 stroke:#1a7f37,stroke-width:3px
\`\`\`

</details>

## Bus dependencies

| Dependency | Caused by | Engines |
|-|-|-|
| **+** \`init → warmup\` | \`init/actors#query\` | query-sparql, query-sparql-rdfjs |
| **+** \`query-parse → query-process\` | \`query-parse/actors#new\` | query-sparql, query-sparql-rdfjs |
| **−** \`old → query-parse\` | \`old/actors#gone\` | query-sparql, query-sparql-rdfjs |

## Added actors

An actor that is added to one engine but absent from another is worth a second look.

| Actor | Calls buses | query-sparql | query-sparql-file | query-sparql-rdfjs |
|-|-|-|-|-|
| \`N\`<br>\`query-parse/actors#new\` | \`query-process\` | **+ added** | absent | **+ added** |
| [\`@comunica/actor-warmup-sampled\`](https://github.com/comunica/comunica/tree/headsha/packages/actor-warmup-sampled)<br>\`warmup/actors#sampled\` | none | **+ added** | present | **+ added** |

## Removed actors

| Actor | Called buses | query-sparql | query-sparql-file | query-sparql-rdfjs |
|-|-|-|-|-|
| [\`@comunica/actor-old\`](https://github.com/comunica/comunica/tree/basesha/packages/actor-old)<br>\`old/actors#gone\` | \`query-parse\` | **− removed** | absent | **− removed** |
| \`R\`<br>\`query-parse/actors#removed\` | none | **− removed** | present | **− removed** |

## Changed parameters of existing actors and mediators

Configs outside this repository that override these components may need the same change.

| Component | Parameter | Base | Head | Engines |
|-|-|-|-|-|
| [\`@comunica/actor-init-query\`](https://github.com/comunica/comunica/tree/headsha/packages/actor-init-query)<br>\`init/actors#query\` | \`mediatorWarmup\` | not set | **+** \`warmup/mediators#main\` | query-sparql, query-sparql-rdfjs |
| \`P2\`<br>\`query-parse/actors#a\` | \`@type\` | **−** \`P\` | **+** \`P2\` | query-sparql, query-sparql-rdfjs |
| \`P2\`<br>\`query-parse/actors#a\` | \`p\` | \`1\` | \`1\`<br>**+** \`2\` | query-sparql, query-sparql-rdfjs |
| \`M\`<br>\`query-parse/mediators#main\` | \`bus\` | **−** \`x\` | **+** \`y\` | query-sparql, query-sparql-rdfjs |

Derived from the config files of the engine packages. Not covered are parameters that only have a default value in TypeScript, such as a \`@default\` annotation, and components of which the id does not start with \`urn:comunica:default:\`.
`);
  });

  it('cuts tables until the report fits', () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [
      `a/actors#actor-${String(index).padStart(2, '0')}`,
      component('a', 'T'),
    ]));
    const large = compareArchitectures(
      extraction({ 'query-sparql': { actors: many, mediators: {}}}),
      extraction({ 'query-sparql': { actors: {}, mediators: {}}}),
    );
    const full = renderArchitectureReport(large, OPTIONS);
    expect(full).not.toContain('left out');
    const cut = renderArchitectureReport(large, { ...OPTIONS, maxLength: full.length - 1 });
    expect(cut).toContain('| `T`<br>`a/actors#actor-19` | none | **+ added** |\n\n20 more rows were left out');
    expect(cut).not.toContain('actor-20');
    expect(cut.length).toBeLessThan(full.length);
    const empty = renderArchitectureReport(large, { ...OPTIONS, maxLength: 1 });
    expect(empty).toContain('| Actor | Calls buses | query-sparql |\n|-|-|-|\n\n40 more rows were left out');
  });

  it('escapes ids and values in table cells', () => {
    const engine = (value: string): Record<string, IEngineArchitecture> => ({
      'query-sparql': { actors: { 'a|b/actors#c`d': component('a|b', 'T|U', { 'p|q': [ value ]}) }, mediators: {}},
    });
    const escaped = compareArchitectures(extraction(engine('`x`')), extraction(engine('|')));
    const report = renderArchitectureReport(escaped, OPTIONS);
    expect(report)
      .toContain('| `T\\|U`<br>`` a\\|b/actors#c`d `` | `p\\|q` | **\u2212** `\\|` | **+** `` `x` `` | all |');
    expect(report).toContain('b0["ab<br/>1 actor, ~1"]:::changed');
  });
});

describe('renderMermaid', () => {
  it('marks a removed bus and a bus with removed actors', () => {
    const engine = compareArchitectures(
      extraction({ 'query-sparql': { actors: { 'b/actors#x': component('b', 'T') }, mediators: {}}}),
      extraction({ 'query-sparql': {
        actors: {
          'a/actors#x': component('a', 'T', {}, [ 'b' ]),
          'b/actors#x': component('b', 'T'),
          'b/actors#y': component('b', 'T'),
        },
        mediators: {},
      }}),
    ).engines[0];
    expect(renderMermaid(engine)).toBe(`\`\`\`mermaid
flowchart LR
  b0["\u2212 a<br/>0 actors, \u22121"]:::removed
  b1["b<br/>1 actor, \u22121"]:::removed
  b0 -. "\u2212" .-> b1
  classDef added stroke:#1a7f37,stroke-width:3px
  classDef removed stroke:#cf222e,stroke-width:3px,stroke-dasharray:6 4
  classDef changed stroke:#0969da,stroke-width:3px
  linkStyle 0 stroke:#cf222e,stroke-width:3px
\`\`\``);
  });
});
