import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as Path from 'node:path';
import type { IExplainingEngine, IQueryPlanChange, IQueryPlanResult, IQueryPlanRun } from '../lib/queryPlans';
import {
  compareIds,
  compareQueryPlans,
  dedentDiff,
  describeChange,
  diffLines,
  explainQueries,
  fence,
  getChange,
  getOutcome,
  isQueryPlanChanged,
  normalizePlan,
  parseSource,
  readQueries,
  renderComparison,
  renderPlanDiff,
  renderPlanTree,
  renderQueryPlanReport,
  serializePlan,
  stableStringify,
  withoutFields,
  withTimeout,
} from '../lib/queryPlans';

const OPTIONS = { headSha: 'headsha', baseSha: 'basesha', runUrl: 'https://ci/run' };

function join(physical: string, patterns: string[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    logical: 'join-inner',
    physical,
    cardinality: { type: 'estimate', value: 10 },
    timeSelf: 1,
    ...extra,
    children: patterns.map(pattern => ({ logical: 'pattern', pattern, cardinalityReal: 3 })),
  };
}

function optionalBind(batches: number): Record<string, unknown> {
  return {
    logical: 'join-optional',
    physical: 'bind-source',
    cardinalities: [ 1, 2 ],
    children: [
      { logical: 'pattern', pattern: 'a' },
      { logical: 'pattern', pattern: 'b' },
      ...Array.from({ length: batches }, (_, index) => join('bind-source', [ 'b' ], { cardinality: index })),
    ],
  };
}

function plan(value: unknown, ms = 1): IQueryPlanResult {
  return { ms, plan: value };
}

function change(id: string, kind: IQueryPlanChange['change'], head?: unknown, base?: unknown): IQueryPlanChange {
  return {
    id,
    change: kind,
    ...head === undefined ? {} : { head: plan(head) },
    ...base === undefined ? {} : { base: plan(base) },
  };
}

describe('queryPlans', () => {
  describe('readQueries', () => {
    let directory: string;

    beforeEach(() => {
      directory = mkdtempSync(Path.join(tmpdir(), 'query-plans-'));
    });

    afterEach(() => {
      rmSync(directory, { recursive: true, force: true });
    });

    it('reads the queries of all files, numbering files with several queries', () => {
      writeFileSync(Path.join(directory, 'C10.sparql'), 'SELECT * { ?s ?p ?o }\n');
      writeFileSync(Path.join(directory, 'C2.sparql'), 'ASK { ?s ?p ?o }\r\n\r\nSELECT * {\n  ?s ?p ?o\n}\n\n\n');
      expect(readQueries(directory)).toEqual([
        { id: 'C2#0', query: 'ASK { ?s ?p ?o }' },
        { id: 'C2#1', query: 'SELECT * {\n  ?s ?p ?o\n}' },
        { id: 'C10', query: 'SELECT * { ?s ?p ?o }' },
      ]);
    });
  });

  describe('compareIds', () => {
    it('orders ids by their numbers', () => {
      expect([ 'S1', 'C10', 'C2', 'C1' ].sort(compareIds)).toEqual([ 'C1', 'C2', 'C10', 'S1' ]);
    });
  });

  describe('serializePlan', () => {
    it('replaces scoped sources by the text of their source', () => {
      const source = { toString: () => 'QuerySourceSparql(http://example.org/sparql)' };
      expect(serializePlan({ logical: 'pattern', children: [{ scopedSource: { source }, value: 1 }]})).toEqual({
        logical: 'pattern',
        children: [{ scopedSource: 'QuerySourceSparql(http://example.org/sparql)', value: 1 }],
      });
    });
  });

  describe('withoutFields', () => {
    it('leaves out fields at any depth', () => {
      expect(withoutFields(
        { a: 1, timeSelf: 2, b: [{ timeSelf: 3, c: 'x' }, 4, null ]},
        new Set([ 'timeSelf' ]),
      )).toEqual({ a: 1, b: [{ c: 'x' }, 4, null ]});
    });
  });

  describe('stableStringify', () => {
    it('orders the fields of objects', () => {
      expect(stableStringify({ b: [{ d: 1, c: 2 }], a: null })).toBe('{"a":null,"b":[{"c":2,"d":1}]}');
    });
  });

  describe('normalizePlan', () => {
    it('leaves out measured fields at any depth', () => {
      expect(normalizePlan(join('hash', [ 'a' ]))).toEqual({
        logical: 'join-inner',
        physical: 'hash',
        cardinality: { type: 'estimate', value: 10 },
        children: [{ logical: 'pattern', pattern: 'a' }],
      });
      expect(normalizePlan([{ timeSelf: 1 }])).toEqual([{}]);
      expect(normalizePlan('a')).toBe('a');
    });

    it('leaves out the batches of a bind join over sources', () => {
      expect(normalizePlan(optionalBind(3))).toEqual({
        logical: 'join-optional',
        physical: 'bind-source',
        cardinalities: [ 1, 2 ],
        children: [{ logical: 'pattern', pattern: 'a' }, { logical: 'pattern', pattern: 'b' }],
      });
      expect(normalizePlan({ ...optionalBind(1), cardinalities: undefined }))
        .toHaveProperty('children', expect.arrayContaining([ expect.objectContaining({ physical: 'bind-source' }) ]));
    });

    it('replaces repeated evaluations by their distinct shapes without estimates', () => {
      const shapes = [{ logical: 'pattern', pattern: 'a' }, { logical: 'pattern', pattern: 'b' }];
      expect(normalizePlan({
        logical: 'bindings',
        children: [{ pattern: 'b', logical: 'pattern', cardinality: 1 }],
        childrenCompact: [
          { occurrences: 2, firstOccurrence: { logical: 'pattern', pattern: 'b', cardinality: 2 }},
          { occurrences: 3, firstOccurrence: { logical: 'pattern', pattern: 'a' }},
        ],
      })).toEqual({ logical: 'bindings', repeated: shapes });
      expect(normalizePlan({ logical: 'alp', children: [ shapes[0] ]}))
        .toEqual({ logical: 'alp', repeated: [ shapes[0] ]});
      expect(normalizePlan({ logical: 'exists' })).toEqual({ logical: 'exists', repeated: []});
    });
  });

  describe('withTimeout', () => {
    it('returns the value of a promise that resolves in time', async() => {
      await expect(withTimeout(Promise.resolve('value'), 1_000)).resolves.toBe('value');
    });

    it('returns a symbol after a timeout', async() => {
      await expect(withTimeout(new Promise(() => {}), 1)).resolves.toEqual(expect.any(Symbol));
    });
  });

  describe('explainQueries', () => {
    let engine: IExplainingEngine;
    let saved: IQueryPlanRun[];
    const save = (run: IQueryPlanRun): void => {
      saved.push(structuredClone(run));
    };

    beforeEach(() => {
      saved = [];
      engine = {
        queryBoolean: jest.fn(async() => true),
        invalidateHttpCache: jest.fn(async() => undefined),
        explain: jest.fn(async(query: string) => {
          if (query === 'slow') {
            return new Promise(() => {});
          }
          if (query === 'fail') {
            throw new Error('Query failed');
          }
          return { data: { logical: query }};
        }),
      };
    });

    it('explains queries without a result until one times out', async() => {
      const run: IQueryPlanRun = { results: { Q1: { ms: 1, plan: 'earlier' }}};
      const queries = [ 'Q1', 'Q2', 'Q3', 'Q4', 'Q5' ].map((id, index) =>
        ({ id, query: [ 'skipped', 'join', 'fail', 'slow', 'never' ][index] }));
      const sources = [{ type: 'sparql', value: 'http://a/sparql' }, { type: 'sparql', value: 'http://b/sparql' }];
      await expect(explainQueries(engine, queries, run, { sources, timeout: 10, invalidateCache: true }, save))
        .resolves.toBe(true);
      const context = { sources };
      expect(engine.queryBoolean).toHaveBeenCalledWith('ASK { ?s ?p ?o }', context);
      expect(engine.invalidateHttpCache).toHaveBeenCalledTimes(3);
      expect(engine.explain).toHaveBeenCalledTimes(3);
      expect(engine.explain).toHaveBeenNthCalledWith(1, 'join', context, 'physical-json');
      expect(saved).toHaveLength(3);
      expect(run.results).toEqual({
        Q1: { ms: 1, plan: 'earlier' },
        Q2: { ms: expect.any(Number), plan: { logical: 'join' }},
        Q3: { ms: expect.any(Number), error: 'Query failed' },
        Q4: { ms: expect.any(Number), timeout: true },
      });
      expect(saved[2]).toEqual(run);
    });

    it('explains all queries if none times out, without invalidating the cache if not asked', async() => {
      const run: IQueryPlanRun = { results: {}};
      const options = { sources: [{ type: 'file', value: 'data.nt' }], timeout: 1_000, invalidateCache: false };
      await expect(explainQueries(engine, [{ id: 'Q1', query: 'join' }], run, options, save)).resolves.toBe(false);
      expect(saved).toEqual([{ results: { Q1: { ms: expect.any(Number), plan: { logical: 'join' }}}}]);
      expect(engine.invalidateHttpCache).not.toHaveBeenCalled();
    });
  });

  describe('parseSource', () => {
    it('splits a source into its type and value', () => {
      expect(parseSource('sparql@http://a/sparql')).toEqual({ type: 'sparql', value: 'http://a/sparql' });
      expect(parseSource('file@/data/a@b.nt')).toEqual({ type: 'file', value: '/data/a@b.nt' });
    });

    it('rejects a source without a type', () => {
      expect(() => parseSource('http://a/sparql')).toThrow('The source http://a/sparql does not start with its type');
      expect(() => parseSource('@data.nt')).toThrow('does not start with its type');
    });
  });

  describe('getOutcome', () => {
    it('distinguishes plans, timeouts and errors', () => {
      expect(getOutcome({ ms: 1, plan: {}})).toBe('plan');
      expect(getOutcome({ ms: 1, timeout: true })).toBe('timeout');
      expect(getOutcome({ ms: 1, error: 'failed' })).toBe('error');
    });
  });

  describe('getChange', () => {
    it('detects a changed outcome', () => {
      expect(getChange({ ms: 1, timeout: true }, plan({}))).toBe('outcome');
    });

    it('ignores timeouts and errors on both sides', () => {
      expect(getChange({ ms: 1, timeout: true }, { ms: 2, timeout: true })).toBeUndefined();
      expect(getChange({ ms: 1, error: 'a' }, { ms: 2, error: 'b' })).toBeUndefined();
    });

    it('ignores measured fields', () => {
      expect(getChange(
        plan({ ...join('hash', [ 'a' ]), timeLife: 5, sourceQuery: 'x', streamState: 'ended' }),
        plan(join('hash', [ 'a' ]), 2),
      )).toBeUndefined();
    });

    it('ignores how bindings are split into batches', () => {
      expect(getChange(plan(optionalBind(3)), plan(optionalBind(1)))).toBeUndefined();
      const pattern = { logical: 'pattern', pattern: 'a' };
      expect(getChange(
        plan({ logical: 'bindings', children: [ pattern ]}),
        plan({ logical: 'bindings', childrenCompact: [{ occurrences: 2, firstOccurrence: pattern }]}),
      )).toBeUndefined();
    });

    it('detects changed estimates', () => {
      expect(getChange(
        plan(join('hash', [ 'a' ], { joinCoefficients: { iterations: 2 }})),
        plan(join('hash', [ 'a' ], { joinCoefficients: { iterations: 1 }})),
      )).toBe('estimates');
    });

    it('detects changed patterns and variables', () => {
      expect(getChange(plan(join('hash', [ '?var1' ])), plan(join('hash', [ '?var0' ])))).toBe('patterns');
      expect(getChange(
        plan({ logical: 'project', variables: [ 'b' ], cardinality: 2 }),
        plan({ logical: 'project', variables: [ 'a' ], cardinality: 1 }),
      )).toBe('patterns');
    });

    it('detects changed operators', () => {
      expect(getChange(plan(join('bind', [ 'a' ])), plan(join('hash', [ 'a' ])))).toBe('operators');
      expect(getChange(plan(join('bind', [ 'b' ])), plan(join('hash', [ 'a' ])))).toBe('operators');
    });
  });

  describe('compareQueryPlans', () => {
    it('lists the changed queries in order', () => {
      const head: IQueryPlanRun = { results: {
        C10: plan(join('bind', [ 'a' ])),
        C2: plan(join('hash', [ 'a' ])),
        S1: plan(join('hash', [ 'a' ])),
      }};
      const base: IQueryPlanRun = { results: {
        C10: plan(join('hash', [ 'a' ])),
        C2: plan(join('hash', [ 'a' ])),
        C3: plan(join('hash', [ 'a' ])),
      }};
      expect(compareQueryPlans('COUNT', head, base)).toEqual({
        name: 'COUNT',
        changes: [
          { id: 'C3', change: 'removed', base: base.results.C3 },
          { id: 'C10', change: 'operators', head: head.results.C10, base: base.results.C10 },
          { id: 'S1', change: 'added', head: head.results.S1 },
        ],
      });
    });
  });

  describe('isQueryPlanChanged', () => {
    it('is true if any comparison has a change', () => {
      expect(isQueryPlanChanged([{ name: 'COUNT', changes: []}])).toBe(false);
      expect(isQueryPlanChanged([{ name: 'COUNT', changes: []}, { name: 'ASK', changes: [ change('C1', 'added') ]}]))
        .toBe(true);
    });
  });

  describe('renderPlanTree', () => {
    it('renders operators, their fields and repeated children', () => {
      expect(renderPlanTree({
        logical: 'project',
        cardinality: { type: 'estimate', value: 1 },
        children: [
          join('bind-source', [ '?s ?p ?o' ], { bindIndex: 1, bindOrder: 'depth-first' }),
          { logical: 'bindings', repeated: [{ logical: 'pattern', pattern: '?a ?b "c"' }]},
        ],
      })).toEqual([
        'project',
        '  join-inner (bind-source) bindIndex=1 bindOrder="depth-first"',
        '    pattern pattern="?s ?p ?o"',
        '    per-batch operations (left out, timing-dependent)',
        '  bindings',
        '    repeated',
        '      pattern pattern="?a ?b \\"c\\""',
      ]);
    });

    it('renders text plans by line and other values as JSON', () => {
      expect(renderPlanTree('a\nb', '  ')).toEqual([ '  a', '  b' ]);
      expect(renderPlanTree({ type: 'x' })).toEqual([ '{"type":"x"}' ]);
      expect(renderPlanTree(null)).toEqual([ 'null' ]);
    });
  });

  describe('diffLines', () => {
    it('shows changes with unchanged lines around them', () => {
      expect(diffLines([ 'a', 'b', 'c', 'd', 'e', 'f', 'g' ], [ 'a', 'b', 'c', 'x', 'e', 'f', 'g' ], 1)).toEqual([
        ' ...',
        ' c',
        '-d',
        '+x',
        ' e',
        ' ...',
      ]);
    });

    it('shows lines that are only on one side', () => {
      expect(diffLines([ 'a', 'b' ], [ 'b', 'c' ])).toEqual([ '-a', ' b', '+c' ]);
      expect(diffLines([], [ 'a' ])).toEqual([ '+a' ]);
      expect(diffLines([ 'a' ], [])).toEqual([ '-a' ]);
    });

    it('collapses texts without changes', () => {
      expect(diffLines([ 'a', 'b' ], [ 'a', 'b' ])).toEqual([ ' ...' ]);
    });
  });

  describe('dedentDiff', () => {
    it('removes the indentation that the shown lines share', () => {
      expect(dedentDiff([ ' ...', '     a', '-    b', '+      c', ' ...' ]))
        .toEqual([ ' ...', ' a', '-b', '+  c', ' ...' ]);
      expect(dedentDiff([ ' a', '-  b' ])).toEqual([ ' a', '-  b' ]);
    });
  });

  describe('fence', () => {
    it('uses a fence longer than any backticks in the text', () => {
      expect(fence('a', 'diff')).toBe('```diff\na\n```');
      expect(fence('a ```` b', 'diff')).toBe('`````diff\na ```` b\n`````');
    });
  });

  describe('describeChange', () => {
    it('describes each kind of change', () => {
      expect(describeChange(change('C1', 'operators'))).toBe('Operators');
      expect(describeChange(change('C1', 'patterns'))).toBe('Patterns');
      expect(describeChange(change('C1', 'estimates'))).toBe('Estimates');
      expect(describeChange(change('C1', 'added'))).toBe('Only at the head');
      expect(describeChange(change('C1', 'removed'))).toBe('Only at the base');
      expect(describeChange({ id: 'C1', change: 'outcome', head: { ms: 1, timeout: true }, base: plan({}) }))
        .toBe('Plan at the base, timeout at the head');
    });
  });

  describe('renderPlanDiff', () => {
    it('renders the diff of the plan trees', () => {
      expect(renderPlanDiff(change('C<1>', 'operators', join('bind', [ 'a' ]), join('hash', [ 'a' ]))))
        .toBe([
          '<details>',
          '<summary>C&lt;1&gt;: Operators</summary>',
          '',
          '```diff',
          '-join-inner (hash)',
          '+join-inner (bind)',
          '   pattern pattern="a"',
          '```',
          '',
          '</details>',
        ].join('\n'));
    });

    it('renders changes deep in a plan without their shared indentation', () => {
      const deep = (pattern: string): unknown => Array.from({ length: 5 })
        .reduce(child => ({ logical: 'join', children: [ child ]}), { logical: 'pattern', pattern });
      expect(renderPlanDiff(change('C1', 'patterns', deep('?var1'), deep('?var0')))).toContain([
        '```diff',
        ' ...',
        ' join',
        '   join',
        '     join',
        '-      pattern pattern="?var0"',
        '+      pattern pattern="?var1"',
        '```',
      ].join('\n'));
    });

    it('explains a change that the trees do not show', () => {
      const variables = change('C1', 'patterns', { logical: 'project', variables: [ 'a' ]}, { logical: 'project' });
      expect(renderPlanDiff(variables))
        .toContain('The change is in fields that the tree leaves out, such as sources or variables.');
    });
  });

  describe('renderComparison', () => {
    it('states that no plan changed', () => {
      expect(renderComparison({ name: 'ASK', changes: []}, 10)).toEqual([ '## ASK', 'No query plan changed.' ]);
    });

    it('lists the changes, the plan diffs within the limit and the queries with changed estimates', () => {
      const lines = renderComparison({ name: 'COUNT', changes: [
        change('C1', 'operators', join('bind', [ 'a' ]), join('hash', [ 'a' ])),
        change('C2', 'operators', join('bind', [ 'b' ]), join('hash', [ 'b' ])),
        change('C3', 'patterns', join('hash', [ 'd' ]), join('hash', [ 'c' ])),
        { id: 'C4', change: 'outcome', head: plan({}), base: { ms: 1, error: 'failed' }},
        change('S1', 'estimates'),
        change('S2', 'estimates'),
      ]}, 1);
      expect(lines[0]).toBe('## COUNT');
      expect(lines[1]).toBe([
        '| Query | Change |',
        '|-|-|',
        '| C4 | Error at the base, plan at the head |',
      ].join('\n'));
      expect(lines[2]).toContain('<summary>C1: Operators</summary>');
      expect(lines.slice(3)).toEqual([
        '2 more plan diffs were left out to keep this report short: C2 (Operators), C3 (Patterns).',
        'Only estimates changed in 2 queries: S1, S2.',
      ]);
    });

    it('uses the singular for one omitted diff and one query with changed estimates', () => {
      expect(renderComparison({ name: 'COUNT', changes: [
        change('C1', 'operators', join('bind', [ 'a' ]), join('hash', [ 'a' ])),
        change('S1', 'estimates'),
      ]}, 0).slice(1)).toEqual([
        '1 more plan diff was left out to keep this report short: C1 (Operators).',
        'Only estimates changed in 1 query: S1.',
      ]);
    });
  });

  describe('renderQueryPlanReport', () => {
    const comparisons = [
      { name: 'COUNT', changes: [
        change('C1', 'operators', join('bind', [ 'a' ]), join('hash', [ 'a' ])),
        change('C2', 'operators', join('bind', [ 'b' ]), join('hash', [ 'b' ])),
      ]},
      { name: 'ASK', changes: []},
    ];

    it('renders a report without changes', () => {
      const report = renderQueryPlanReport([{ name: 'COUNT', changes: []}], OPTIONS);
      expect(report.startsWith('<!-- query-plans -->\n\n# Query plans\n\nBase [basesha]')).toBe(true);
      expect(report).toContain('explained by [this CI run](https://ci/run), whose artifacts hold the plans.');
      expect(report).toContain('No query plan changed in any benchmark combination.');
      expect(report).not.toContain('## COUNT');
      expect(report).toContain('<summary>What is left out</summary>\n\n');
      expect(report).toContain('- The fields `timeSelf`, `timeLife`');
      expect(report.endsWith('\n\n</details>\n')).toBe(true);
    });

    it('renders the changes of each combination', () => {
      const report = renderQueryPlanReport(comparisons, OPTIONS);
      expect(report).toContain('## COUNT');
      expect(report).toContain('<summary>C2: Operators</summary>');
      expect(report).toContain('## ASK\n\nNo query plan changed.');
      expect(report).not.toContain('No query plan changed in any benchmark combination.');
      expect(report).toContain('Physical plans of the queries of COUNT and ASK, as `explain` logs them');
      expect(renderQueryPlanReport([ ...comparisons, { name: 'VoID', changes: []}], OPTIONS))
        .toContain('Physical plans of the queries of COUNT, ASK and VoID,');
    });

    it('leaves out plan diffs until the report is short enough', () => {
      const full = renderQueryPlanReport(comparisons, OPTIONS);
      const shorter = renderQueryPlanReport(comparisons, { ...OPTIONS, maxLength: full.length - 1 });
      expect(shorter).toContain('<summary>C1: Operators</summary>');
      expect(shorter).toContain('1 more plan diff was left out');
      const shortest = renderQueryPlanReport(comparisons, { ...OPTIONS, maxLength: 1 });
      expect(shortest).not.toContain('<summary>C');
      expect(shortest).toContain('2 more plan diffs were left out');
    });
  });
});
