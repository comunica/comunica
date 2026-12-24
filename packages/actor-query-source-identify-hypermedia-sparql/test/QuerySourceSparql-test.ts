import { PassThrough } from 'node:stream';
import { ActorQuerySerializeSparql } from '@comunica/actor-query-serialize-sparql';
import { KeysCore, KeysHttp, KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, ActionContextKey } from '@comunica/core';
import type { IActionContext, IDataset, QueryResultCardinality } from '@comunica/types';
import { AlgebraFactory, Algebra } from '@comunica/utils-algebra';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { MetadataValidationState } from '@comunica/utils-metadata';
import { assignOperationEquivalentQueryString, CountBatch } from '@comunica/utils-query-operation';
import type * as RDF from '@rdfjs/types';
import type { AsyncIterator } from 'asynciterator';
import { ArrayIterator, wrap } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';

// Needed to load Headers
import 'jest-rdf';
import { Readable } from 'readable-stream';
import { QuerySourceSparql } from '../lib/QuerySourceSparql';
import '@comunica/utils-jest';

/**
 * Match the context of a COUNT request: the given context with an HTTP timeout over the whole response.
 * @param context The expected context without abort signal and HTTP timeout.
 */
function countContext(context: IActionContext): any {
  return {
    asymmetricMatch(actual: IActionContext): boolean {
      if (typeof actual.get(KeysHttp.httpTimeout) !== 'number' || actual.get(KeysHttp.httpBodyTimeout) !== true) {
        return false;
      }
      try {
        expect(actual.delete(KeysHttp.httpAbortSignal).delete(KeysHttp.httpTimeout).delete(KeysHttp.httpBodyTimeout))
          .toEqual(context.delete(KeysHttp.httpAbortSignal).delete(KeysHttp.httpTimeout));
        return true;
      } catch {
        return false;
      }
    },
    toString: () => 'countContext',
  };
}

/**
 * Create the error of an HTTP request that exceeded its HTTP timeout.
 */
function timeoutError(): Error {
  return Object.assign(new Error('Fetch timed out'), { name: 'TimeoutError' });
}

/**
 * Match a context that equals the given context, extended with an abort signal for count requests.
 * @param context The expected context without abort signal.
 */
function contextWithAbortSignal(context: IActionContext): any {
  return {
    asymmetricMatch(actual: IActionContext): boolean {
      if (!(actual.get(KeysHttp.httpAbortSignal) instanceof AbortSignal)) {
        return false;
      }
      try {
        expect(actual.delete(KeysHttp.httpAbortSignal)).toEqual(context);
        return true;
      } catch {
        return false;
      }
    },
    toString: () => 'contextWithAbortSignal',
  };
}

const DF = new DataFactory();
const AF = new AlgebraFactory();
const BF = new BindingsFactory(DF);
const url = 'http://example.org/sparql';

function testUrl(label: string): string {
  return `https://ex/${label}`;
}
const iriS = DF.namedNode(testUrl('s'));
const iriP = DF.namedNode(testUrl('p'));
const iriO = DF.namedNode(testUrl('o'));

/**
 * Request the metadata of the given stream, so that its cardinality is determined, and return the stream.
 * @param stream A stream from a query source.
 */
function withMetadata<T extends AsyncIterator<any>>(stream: T): T {
  stream.getProperty('metadata');
  return stream;
}

function isCountQuery(query: string): boolean {
  return query.indexOf('COUNT') > 0;
}

describe('QuerySourceSparql', () => {
  let logger: any;
  let ctx: IActionContext;
  const mediatorHttp: any = {
    mediate: jest.fn((action: any) => {
      const query: string = action.init.method === 'GET' ? action.input : action.init.body.toString();
      return {
        headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
        body: isCountQuery(query) ?
          Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": {
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
          Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": {
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
        ok: true,
      };
    }),
  };
  const mediatorQuerySerialize: any = {
    mediate: jest.fn((action: any) => new ActorQuerySerializeSparql(<any> {
      bus: { subscribe: jest.fn() },
    }).run(action)),
  };
  let source: QuerySourceSparql;

  function sentQueries(): (string | null)[] {
    return mediatorHttp.mediate.mock.calls
      .map((call: any) => new URLSearchParams(call[0].init.body.toString()).get('query'));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    logger = { warn: jest.fn() };
    ctx = new ActionContext({
      [KeysCore.log.name]: logger,
      [KeysInitQuery.queryFormat.name]: { language: 'sparql', version: '1.1' },
    });
    source = new QuerySourceSparql(
      url,
      url,
      ctx,
      mediatorHttp,
      mediatorQuerySerialize,
      'values',
      DF,
      AF,
      BF,
      false,
      64,
      10000,
      true,
      true,
      0,
      false,

      {},
    );
  });

  describe('getSelectorShape', () => {
    it('should return a selector shape', async() => {
      await expect(source.getSelectorShape()).resolves.toEqual({
        type: 'conjunction',
        children: [
          {
            type: 'disjunction',
            children: [
              {
                type: 'operation',
                operation: { operationType: 'wildcard' },
                joinBindings: true,
              },
            ],
          },
          {
            type: 'negation',
            child: {
              type: 'operation',
              operation: { operationType: 'type', type: Algebra.Types.DISTINCT },
              children: [
                {
                  type: 'operation',
                  operation: { operationType: 'type', type: Algebra.Types.CONSTRUCT },
                  children: [
                    {
                      type: 'operation',
                      operation: { operationType: 'wildcard' },
                      joinBindings: true,
                    },
                  ],
                },
              ],
            },
          },
        ],
      });
    });
  });

  describe('getFilterFactor', () => {
    it('should return 1', async() => {
      await expect(source.getFilterFactor()).resolves.toBe(1);
    });
  });

  describe('toString', () => {
    it('should return a string representation', async() => {
      expect(source.toString()).toBe(`QuerySourceSparql(${url})`);
    });
  });

  describe('when a physical query plan is logged', () => {
    let planNode: any;
    let planContext: IActionContext;

    beforeEach(() => {
      planNode = { appendMetadata: jest.fn(), adoptInput: jest.fn(), setOutput: jest.fn() };
      planContext = ctx.set(KeysInitQuery.physicalQueryPlanNode, planNode);
    });

    it('should report the query that is sent for bindings', async() => {
      await source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), planContext).toArray();

      expect(planNode.appendMetadata).toHaveBeenCalledWith({
        sourceQuery: `SELECT ?p WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }`,
      });
    });

    it('should report the query that is sent for quads', async() => {
      // The stubbed endpoint always answers with bindings, which the quad parser rejects
      await source.queryQuads(AF.createConstruct(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        [ AF.createPattern(iriS, DF.variable('p'), iriO) ],
      ), planContext).toArray().catch(() => {
        // Ignore
      });

      expect(planNode.appendMetadata).toHaveBeenCalledWith({ sourceQuery: expect.stringContaining('CONSTRUCT') });
    });

    it('should report the query that is sent for a boolean', async() => {
      // The stubbed endpoint always answers with bindings, which the ASK parser rejects
      await source.queryBoolean(<any> AF.createAsk(AF.createPattern(iriS, DF.variable('p'), iriO)), planContext)
        .catch(() => {
          // Ignore
        });

      expect(planNode.appendMetadata).toHaveBeenCalledWith({ sourceQuery: expect.stringContaining('ASK') });
    });

    it('should report the query that is sent for a void operation', async() => {
      await source.queryVoid(AF.createDeleteInsert([ AF.createPattern(iriS, iriP, iriO) ]), planContext);

      expect(planNode.appendMetadata).toHaveBeenCalledWith({ sourceQuery: expect.stringContaining('DELETE') });
    });

    it('should count the HTTP requests it makes', async() => {
      await withMetadata(source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), planContext)).toArray();

      expect(planNode.appendMetadata).toHaveBeenCalledWith({ httpRequests: 1 });
      expect(planNode.appendMetadata).toHaveBeenCalledWith({ httpRequests: 2 });
    });

    it('should not count HTTP requests without a plan node', async() => {
      await source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx).toArray();

      expect(planNode.appendMetadata).not.toHaveBeenCalled();
    });
  });

  describe('queryBindings', () => {
    it('should return data', async() => {
      await expect(withMetadata(source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
      ), ctx)))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);
      expect(mediatorHttp.mediate).toHaveBeenCalledWith({
        context: countContext(ctx),
        init: {
          body: new URLSearchParams({ query: `SELECT ( COUNT( * ) AS ?count ) WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }` }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should only send a count query once the metadata is requested', async() => {
      const stream = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx);
      await expect(stream.toArray()).resolves.toHaveLength(3);
      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(1);

      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 3 }});
      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);
      expect(mediatorHttp.mediate).toHaveBeenLastCalledWith({
        context: countContext(ctx),
        init: {
          body: new URLSearchParams({ query: `SELECT ( COUNT( * ) AS ?count ) WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }` }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should return data with local cardinality estimation', async() => {
      jest.spyOn(source, 'estimateOperationCardinality').mockResolvedValue({
        type: 'estimate',
        value: 1,
        dataset: url,
      });
      await expect(withMetadata(source.queryBindings(
        AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o')),
        ctx,
      )))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(1);
    });

    it('should return data with quoted triples', async() => {
      const thisMediator: any = {
        mediate: jest.fn((action: any) => {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": {
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "s" ]
  } ,
  "results": {
    "bindings": [
      {
        "s": { "type": "triple", "value": { "subject": { "type": "uri" , "value": "s1" }, "predicate": { "type": "uri" , "value": "p1" }, "object": { "type": "uri" , "value": "o1" } } }
      },
      {
        "s": { "type": "triple", "value": { "subject": { "type": "uri" , "value": "s2" }, "predicate": { "type": "uri" , "value": "p2" }, "object": { "type": "uri" , "value": "o2" } } }
      },
      {
        "s": { "type": "triple", "value": { "subject": { "type": "uri" , "value": "s3" }, "predicate": { "type": "uri" , "value": "p3" }, "object": { "type": "uri" , "value": "o3" } } }
      }
    ]
  }
}` ]),
            ok: true,
          };
        }),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(AF.createPattern(
        DF.variable('s'),
        iriP,
        iriO,
      ), ctx))
        .toEqualBindingsStream([
          BF.fromRecord({
            s: DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')),
          }),
          BF.fromRecord({
            s: DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2')),
          }),
          BF.fromRecord({
            s: DF.quad(DF.namedNode('s3'), DF.namedNode('p3'), DF.namedNode('o3')),
          }),
        ]);
    });

    it('should return data with quoted triple patterns', async() => {
      const thisMediator: any = {
        mediate: jest.fn((action: any) => {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": {
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "s" ]
  } ,
  "results": {
    "bindings": [
      {
        "s": { "type": "uri" , "value": "s1" }
      },
      {
        "s": { "type": "uri" , "value": "s2" }
      },
      {
        "s": { "type": "uri" , "value": "s3" }
      }
    ]
  }
}` ]),
            ok: true,
          };
        }),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(
        source.queryBindings(AF.createPattern(
          DF.quad(DF.variable('s'), iriP, iriO),
          iriP,
          iriO,
          DF.defaultGraph(),
        ), ctx),
      ).toEqualBindingsStream([
        BF.fromRecord({
          s: DF.namedNode('s1'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s2'),
        }),
        BF.fromRecord({
          s: DF.namedNode('s3'),
        }),
      ]);
    });

    it('should return data for a web stream', async() => {
      const thisMediator: any = {
        mediate(action: any) {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: require('readable-stream-node-to-web')(isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": { 
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": { 
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ])),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
      ), ctx))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);
    });

    it('should emit metadata', async() => {
      const stream = source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },
          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await expect(stream).toEqualBindingsStream([
        BF.fromRecord({
          p: DF.namedNode('p1'),
        }),
        BF.fromRecord({
          p: DF.namedNode('p2'),
        }),
        BF.fromRecord({
          p: DF.namedNode('p3'),
        }),
      ]);
    });

    it('should not send a COUNT query when the query has a single source', async() => {
      const singleSourceContext = ctx.set(KeysQueryOperation.querySources, [ <any> {} ]);
      const stream = source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), singleSourceContext);
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await expect(stream.toArray()).resolves.toHaveLength(3);
      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(1);
    });

    it('should send a COUNT query for a query with multiple sources after a query with a single source', async() => {
      const pattern = AF.createPattern(iriS, DF.variable('p'), iriO, DF.defaultGraph());
      const stream1 = source.queryBindings(pattern, ctx.set(KeysQueryOperation.querySources, [ <any> {} ]));
      await expect(new Promise(resolve => stream1.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY }});
      await stream1.toArray();

      const stream2 = source.queryBindings(pattern, ctx.set(KeysQueryOperation.querySources, [ <any> {}, <any> {} ]));
      await expect(new Promise(resolve => stream2.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 3 }});
      await stream2.toArray();
    });

    it('should share the SPARQL query parser of endpoint fetchers between sources', () => {
      const otherSource = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
      );
      expect((<any> otherSource).endpointFetcher.sparqlQueryParser)
        .toBe((<any> source).endpointFetcher.sparqlQueryParser);
      expect((<any> source).endpointFetcher.sparqlQueryParser).toBe(QuerySourceSparql.getSparqlQueryParser());
    });

    it('should emit metadata when cardinalityCountQueries is false', async() => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        false,
        true,
        0,
        false,

        {},
      );
      const stream = source.queryBindings(AF.createPattern(
        DF.namedNode('s'),
        DF.variable('p'),
        DF.namedNode('o'),
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await expect(stream).toEqualBindingsStream([
        BF.fromRecord({
          p: DF.namedNode('p1'),
        }),
        BF.fromRecord({
          p: DF.namedNode('p2'),
        }),
        BF.fromRecord({
          p: DF.namedNode('p3'),
        }),
      ]);
    });

    it.each([
      [ 'in the default graph', DF.defaultGraph() ],
      [ 'in a variable graph', DF.variable('g') ],
    ])('should not send a count query for a pattern of only variables %s', async(_, graph) => {
      const stream = source.queryBindings(AF.createPattern(
        DF.variable('s'),
        DF.variable('p'),
        DF.variable('o'),
        graph,
      ), ctx);
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url }});
      expect(mediatorHttp.mediate).not.toHaveBeenCalled();
      stream.destroy();
    });

    it('should send a count query for a pattern of only variables if an exact cardinality is needed', async() => {
      const stream = source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
        ctx.set(KeysQueryOperation.exactCardinalityIndicator, true),
      );
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 3, dataset: url }});
      expect(mediatorHttp.mediate.mock.calls.filter((call: any) => isCountQuery(call[0].init.body.toString())))
        .toHaveLength(1);
      stream.destroy();
    });

    it('should emit metadata twice, and reuse from cache', async() => {
      const stream1 = source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream1.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },
          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await stream1.toArray();

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);

      const stream2 = source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream2.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },
          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await stream2.toArray();

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(3);
    });

    it('should not cache different queries', async() => {
      const stream1 = source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream1.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },
          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await stream1.toArray();

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);

      const stream2 = source.queryBindings(AF.createPattern(
        DF.namedNode(testUrl('s2')),
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream2.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },

          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await stream2.toArray();

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(4);
    });

    describe('with identical COUNT queries', () => {
      beforeEach(() => {
        // Without a cache, results of earlier COUNT queries are not reused
        source = new QuerySourceSparql(
          url,
          url,
          ctx,
          mediatorHttp,
          mediatorQuerySerialize,
          'values',
          DF,
          AF,
          BF,
          false,
          0,
          10,
          true,
          true,
          0,
          false,
          {},
        );
      });

      function countRequests(): number {
        return mediatorHttp.mediate.mock.calls.filter((call: any) => isCountQuery(call[0].init.body.toString())).length;
      }

      it('should send one COUNT query while an identical one is being sent', async() => {
        const stream1 = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO, DF.defaultGraph()), ctx);
        const stream2 = source.queryBindings(AF.createPattern(iriS, DF.variable('q'), iriO, DF.defaultGraph()), ctx);
        const metadata = await Promise.all([
          new Promise(resolve => stream1.getProperty('metadata', resolve)),
          new Promise(resolve => stream2.getProperty('metadata', resolve)),
        ]);
        expect(metadata[0]).toMatchObject({ cardinality: { type: 'exact', value: 3, dataset: url }});
        expect(metadata[1]).toMatchObject({ cardinality: { type: 'exact', value: 3, dataset: url }});
        expect(countRequests()).toBe(1);
        stream1.destroy();
        stream2.destroy();
      });

      it('should send an identical COUNT query again once the earlier one was answered', async() => {
        const stream1 = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO, DF.defaultGraph()), ctx);
        await expect(new Promise(resolve => stream1.getProperty('metadata', resolve))).resolves
          .toMatchObject({ cardinality: { type: 'exact', value: 3, dataset: url }});
        const stream2 = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO, DF.defaultGraph()), ctx);
        await expect(new Promise(resolve => stream2.getProperty('metadata', resolve))).resolves
          .toMatchObject({ cardinality: { type: 'exact', value: 3, dataset: url }});
        expect(countRequests()).toBe(2);
        stream1.destroy();
        stream2.destroy();
      });
    });

    it('should not cache if cache is disabled', async() => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        0,
        10,
        true,
        true,
        0,
        false,

        {},
      );

      const stream1 = source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream1.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },
          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await stream1.toArray();

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);

      const stream2 = source.queryBindings(AF.createPattern(
        iriS,
        DF.variable('p'),
        iriO,
        DF.defaultGraph(),
      ), ctx);
      await expect(new Promise(resolve => stream2.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },

          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await stream2.toArray();

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(4);
    });

    it('should emit an error on server errors', async() => {
      const thisMediator: any = {
        mediate() {
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: Readable.from([ `empty body` ]),
            ok: false,
            status: 500,
            statusText: 'Error!',
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      ).toArray())
        .rejects.toThrow(new Error(`Invalid SPARQL endpoint response from ${url} (HTTP status 500):\nempty body`));
    });

    it('should fallback to backup URL on server 404', async() => {
      const thisMediator: any = {
        mediate(action: any) {
          const query = action.init.body.toString();
          if (!(<string> action.input).includes('backup')) {
            return {
              headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
              body: Readable.from([ `empty body` ]),
              ok: false,
              status: 404,
              statusText: 'Error!',
            };
          }
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": { 
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": { 
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        `${url}backup`,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable(testUrl('p')), iriO, DF.defaultGraph()),
        ctx,
      )).toEqualBindingsStream([
        BF.fromRecord({}),
        BF.fromRecord({}),
        BF.fromRecord({}),
      ]);
      expect(logger.warn).toHaveBeenCalledTimes(4);
      expect(logger.warn).toHaveBeenCalledWith(`Encountered a 404 when requesting ${url} according to the service description of ${url}backup. This is a server configuration issue. Retrying the current and modifying future requests to ${url}backup instead.`);
      expect((<any> source).url).toBe(`${url}backup`);
    });

    it('should fallback to backup URL on server 404 for requests sent before an earlier fallback', async() => {
      const thisMediator: any = {
        async mediate(action: any) {
          if (!(<string> action.input).includes('backup')) {
            // Both requests are sent before the first one fails
            await new Promise(resolve => setTimeout(resolve, 10));
            return {
              headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
              body: Readable.from([ `empty body` ]),
              ok: false,
              status: 404,
              statusText: 'Error!',
            };
          }
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: Readable.from([ `{ "head": { "vars": [ "p" ] }, "results": { "bindings": [
              { "p": { "type": "uri" , "value": "p1" } }
            ] } }` ]),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        `${url}backup`,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        false,
        false,
        0,
        false,
        {},
      );
      const operation = AF.createPattern(iriS, DF.variable(testUrl('p')), iriO, DF.defaultGraph());
      await expect(Promise.all([
        source.queryBindings(operation, ctx).toArray(),
        source.queryBindings(operation, ctx).toArray(),
      ])).resolves.toHaveLength(2);
      expect((<any> source).url).toBe(`${url}backup`);
    });

    it('should not fallback to identical backup URL on server 404', async() => {
      const thisMediator: any = {
        mediate() {
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: Readable.from([ `empty body` ]),
            ok: false,
            status: 404,
            statusText: 'Error!',
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      ).toArray())
        .rejects.toThrow(new Error(`Invalid SPARQL endpoint response from ${url} (HTTP status 404):\nempty body`));
      expect(logger.warn).toHaveBeenCalledTimes(0);
      expect((<any> source).url).toBe(url);
    });

    it('should not fallback to backup URL on server 404 for request objects', async() => {
      const thisMediator: any = {
        mediate: jest.fn(() => ({ headers: new Headers(), ok: false, status: 404 })),
      };
      source = new QuerySourceSparql(
        url,
        `${url}backup`,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
      );
      await expect((<any> source).fetch(new Request(url), undefined, ctx)).resolves.toMatchObject({ status: 404 });
      expect(thisMediator.mediate).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledTimes(0);
      expect((<any> source).url).toBe(url);
    });

    it('should emit a warning error for unexpected undefs', async() => {
      const thisMediator: any = {
        mediate(action: any) {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": { 
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": { 
    "bindings": [
      {
        "notp": { "type": "uri" , "value": "p1" }
      },
      {
        "notp": { "type": "uri" , "value": "p2" }
      },
      {
        "notp": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable(testUrl('p')), iriO, DF.defaultGraph()),
        ctx,
      )).toEqualBindingsStream([
        BF.fromRecord({}),
        BF.fromRecord({}),
        BF.fromRecord({}),
      ]);
      expect(logger.warn).toHaveBeenCalledTimes(3);
      expect(logger.warn).toHaveBeenCalledWith(`The endpoint ${url} failed to provide a binding for ${testUrl('p')}.`);
    });

    it('should not emit an error for undef binding results for optionals', async() => {
      const thisMediator: any = {
        mediate(action: any) {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": { 
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "p1" ]
  } ,
  "results": { 
    "bindings": [
      {
        "notp": { "type": "uri" , "value": "p1" }
      },
      {
        "notp": { "type": "uri" , "value": "p2" }
      },
      {
        "notp": { "type": "uri" , "value": "p3" },
        "p1": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10_000,
        true,
        true,
        0,
        false,

        {},
      );
      const stream = source.queryBindings(
        AF.createLeftJoin(
          AF.createPattern(iriS, DF.variable('p1'), iriO, DF.defaultGraph()),
          AF.createPattern(iriS, DF.variable('p2'), iriO, DF.defaultGraph()),
        ),
        ctx,
      );

      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },
          variables: [
            { variable: DF.variable('p1'), canBeUndef: false },
            { variable: DF.variable('p2'), canBeUndef: true },
          ],
        });
      await expect(stream).toEqualBindingsStream([
        BF.fromRecord({}),
        BF.fromRecord({}),
        BF.fromRecord({
          p1: DF.namedNode('p3'),
        }),
      ]);
    });

    it('should emit an error for an erroring stream', async() => {
      const thisMediator: any = {
        mediate() {
          const stream = new PassThrough();
          stream._read = () => setImmediate(() => stream.emit('error', new Error('Some stream error')));
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: stream,
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source
        .queryBindings(
          AF.createPattern(iriS, DF.variable('p'), iriO, DF.defaultGraph()),
          ctx,
        ).toArray())
        .rejects.toThrow(new Error('Some stream error'));
    });

    it('should emit metadata with infinity count for an erroring count stream', async() => {
      const thisMediator: any = {
        mediate() {
          const stream = new PassThrough();
          stream._read = () => setImmediate(() => stream.emit('error', new Error('Some stream error')));
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: stream,
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
      );
      const stream = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO, DF.defaultGraph()), ctx);
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY },
      });
    });

    it('should emit metadata with infinity count for invalid count results', async() => {
      const thisMediator: any = {
        mediate(action: any) {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": { 
    "bindings": [
      {
        "count": { "type": "literal" , "value": "notanint" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": { 
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      const stream = source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      );
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },

          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
    });

    it('should emit metadata with infinity count for missing count results', async() => {
      const thisMediator: any = {
        mediate(action: any) {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": { 
    "bindings": [
      {
        "nocount": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": { 
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      const stream = source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      );
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),

          cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },

          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
    });

    it('should allow multiple read calls on query bindings', () => {
      const data = source.queryBindings(
        AF.createPattern(DF.namedNode('http://ex'), DF.namedNode(''), DF.variable('o')),
        ctx,
      );
      const r1 = data.read();
      const r2 = data.read();
      expect(r1).toBeNull();
      expect(r2).toBeNull();
    });

    it('should return data for HTTP GET requests', async() => {
      const thisMediator: any = {
        mediate(action: any) {
          const query = action.input;
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": { 
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": { 
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        true,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);
    });

    it('should perform HTTP GET request when url length is below forceGetIfUrlLengthBelow', async() => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        300,
        false,

        {},
      );

      await expect(withMetadata(source.queryBindings(
        AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o')),
        ctx,
      )))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);

      expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);
      expect(mediatorHttp.mediate).toHaveBeenCalledWith({
        context: countContext(ctx),
        init: {
          headers: expect.anything(),
          method: 'GET',
        },
        input: `${url}?query=SELECT%20(%20COUNT(%20*%20)%20AS%20%3Fcount%20)%20WHERE%20%7B%20%3Cs%3E%20%3Fp%20%3Co%3E%20.%20%7D`,
      });
    });

    describe('when acceptPost is defined', () => {
      let getSource: (arg0: string[]) => QuerySourceSparql;
      let operationIn: Algebra.Operation;
      let expectedResult: RDF.Bindings[];

      beforeEach(() => {
        getSource = (acceptPost: string[]) => new QuerySourceSparql(
          url,
          url,
          ctx,
          mediatorHttp,
          mediatorQuerySerialize,
          'values',
          DF,
          AF,
          BF,
          false,
          64,
          10,
          true,
          true,
          0,
          false,

          { postAccepted: acceptPost },
        );
        operationIn = AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o'));
        expectedResult = [
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ];
      });

      it('should perform an url encoded HTTP POST request when acceptPost includes the url-encoded type', async() => {
        source = getSource([ 'application/x-www-form-urlencoded', 'application/sparql-query' ]);

        await expect(withMetadata(source.queryBindings(operationIn, ctx))).toEqualBindingsStream(expectedResult);

        expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);
        expect(mediatorHttp.mediate).toHaveBeenCalledWith({
          context: countContext(ctx),
          init: {
            body: new URLSearchParams({ query: 'SELECT ( COUNT( * ) AS ?count ) WHERE { <s> ?p <o> . }' }),
            headers: expect.anything(),
            method: 'POST',
          },
          input: url,
        });
      });

      it('should perform a direct HTTP POST request when acceptPost doesn\'t include the url-encoded type', async() => {
        source = getSource([ 'application/sparql-query' ]);

        await expect(withMetadata(source.queryBindings(operationIn, ctx))).toEqualBindingsStream(expectedResult);

        expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);
        expect(mediatorHttp.mediate).toHaveBeenCalledWith({
          context: countContext(ctx),
          init: {
            body: 'SELECT ( COUNT( * ) AS ?count ) WHERE { <s> ?p <o> . }',
            headers: expect.anything(),
            method: 'POST',
          },
          input: url,
        });
      });
    });

    describe('when queryAccepted is defined', () => {
      let getSource: (queryAccepted: string[], httpMediator?: any) => QuerySourceSparql;
      let operationIn: Algebra.Operation;
      let expectedResult: RDF.Bindings[];

      beforeEach(() => {
        getSource = (queryAccepted: string[], httpMediator: any = mediatorHttp) => new QuerySourceSparql(
          url,
          url,
          ctx,
          httpMediator,
          mediatorQuerySerialize,
          'values',
          DF,
          AF,
          BF,
          false,
          64,
          10,
          true,
          true,
          0,
          false,

          { queryAccepted },
        );
        operationIn = AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o'));
        expectedResult = [
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ];
      });

      it('should perform an HTTP QUERY request when queryAccepted includes application/sparql-query', async() => {
        source = getSource([ 'application/sparql-query' ]);

        const stream = source.queryBindings(operationIn, ctx);
        await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves.toBeDefined();
        await expect(stream).toEqualBindingsStream(expectedResult);

        expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);
        expect(mediatorHttp.mediate).toHaveBeenCalledWith({
          context: countContext(ctx),
          init: {
            body: 'SELECT ( COUNT( * ) AS ?count ) WHERE { <s> ?p <o> . }',
            headers: expect.anything(),
            method: 'QUERY',
          },
          input: url,
        });
      });

      it('should perform an HTTP POST request when queryAccepted excludes application/sparql-query', async() => {
        source = getSource([ 'application/graphql-query' ]);

        const stream = source.queryBindings(operationIn, ctx);
        await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves.toBeDefined();
        await expect(stream).toEqualBindingsStream(expectedResult);

        expect(mediatorHttp.mediate).toHaveBeenCalledTimes(2);
        expect(mediatorHttp.mediate).toHaveBeenCalledWith({
          context: countContext(ctx),
          init: {
            body: new URLSearchParams({ query: 'SELECT ( COUNT( * ) AS ?count ) WHERE { <s> ?p <o> . }' }),
            headers: expect.anything(),
            method: 'POST',
          },
          input: url,
        });
      });

      it('should fall back to POST when the endpoint rejects an HTTP QUERY request', async() => {
        const thisMediator: any = {
          mediate: jest.fn((action: any) => {
            if (action.init.method === 'QUERY') {
              return {
                headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
                body: Readable.from([ `empty body` ]),
                ok: false,
                status: 405,
                statusText: 'Method Not Allowed',
              };
            }
            return mediatorHttp.mediate(action);
          }),
        };
        source = getSource([ 'application/sparql-query' ], thisMediator);

        const stream = source.queryBindings(operationIn, ctx);
        await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves.toBeDefined();
        await expect(stream).toEqualBindingsStream(expectedResult);

        expect(logger.warn).toHaveBeenCalledWith(`Encountered a 405 for an HTTP QUERY request to ${url}, even though it advertises support for it via the Accept-Query header. Retrying the current and modifying future requests to use POST instead.`);

        // The count query is attempted over QUERY, rejected, and retried over POST,
        // after which the bindings query goes over POST straight away.
        expect(thisMediator.mediate).toHaveBeenCalledTimes(3);
        expect(thisMediator.mediate).toHaveBeenNthCalledWith(1, expect.objectContaining({
          init: expect.objectContaining({
            body: 'SELECT ( COUNT( * ) AS ?count ) WHERE { <s> ?p <o> . }',
            method: 'QUERY',
          }),
        }));
        expect(thisMediator.mediate).toHaveBeenNthCalledWith(2, expect.objectContaining({
          init: expect.objectContaining({
            body: 'SELECT ( COUNT( * ) AS ?count ) WHERE { <s> ?p <o> . }',
            method: 'POST',
          }),
        }));
        expect(thisMediator.mediate).toHaveBeenNthCalledWith(3, expect.objectContaining({
          init: expect.objectContaining({ method: 'POST' }),
        }));
      });

      it('should fall back to POST when the endpoint does not implement HTTP QUERY', async() => {
        const thisMediator: any = {
          mediate: jest.fn((action: any) => {
            if (action.init.method === 'QUERY') {
              return {
                headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
                body: Readable.from([ `empty body` ]),
                ok: false,
                status: 501,
                statusText: 'Not Implemented',
              };
            }
            return mediatorHttp.mediate(action);
          }),
        };
        source = getSource([ 'application/sparql-query' ], thisMediator);

        const stream = source.queryBindings(operationIn, ctx);
        await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves.toBeDefined();
        await expect(stream).toEqualBindingsStream(expectedResult);

        expect(thisMediator.mediate).toHaveBeenCalledTimes(3);
      });
    });

    it('should return data when joining bindings', async() => {
      await expect(withMetadata(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
        {
          joinBindings: {
            bindings: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
            metadata: <any> { variables: []},
          },
        },
      )))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);
      // The SELECT and COUNT queries are sent independently, so their order is not fixed
      expect(sentQueries()).toHaveLength(2);
      expect(sentQueries()).toEqual(expect.arrayContaining([
        `SELECT ?p WHERE { VALUES( ){ } <${testUrl('s')}> ?p <${testUrl('o')}> . }`,
        `SELECT ( COUNT( * ) AS ?count ) WHERE { VALUES( ){ } <${testUrl('s')}> ?p <${testUrl('o')}> . }`,
      ]));

      expect(mediatorHttp.mediate).toHaveBeenCalledWith({
        context: countContext(ctx),
        init: {
          body: new URLSearchParams({ query: `SELECT ( COUNT( * ) AS ?count ) WHERE { VALUES( ){ } <${testUrl('s')}> ?p <${testUrl('o')}> . }` }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should return no results without a request for operations with blank nodes', async() => {
      const stream = source.queryBindings(AF.createPattern(DF.blankNode('b0'), DF.variable('p'), iriO), ctx);
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves.toEqual({
        state: expect.any(MetadataValidationState),
        cardinality: { type: 'exact', value: 0, dataset: url },
        variables: [{ variable: DF.variable('p'), canBeUndef: false }],
      });
      await expect(stream).toEqualBindingsStream([]);
      expect(mediatorHttp.mediate).not.toHaveBeenCalled();
    });

    it('should leave out join bindings with blank nodes', async() => {
      await expect(withMetadata(source.queryBindings(
        AF.createPattern(DF.variable('s'), DF.variable('p'), iriO),
        ctx,
        {
          joinBindings: {
            bindings: new ArrayIterator<RDF.Bindings>([
              BF.fromRecord({ s: DF.blankNode('b0') }),
              BF.fromRecord({ s: iriS }),
            ], { autoStart: false }),
            metadata: <any> { variables: [{ variable: DF.variable('s'), canBeUndef: false }]},
          },
        },
      ))).toEqualBindingsStream([
        BF.fromRecord({ p: DF.namedNode('p1') }),
        BF.fromRecord({ p: DF.namedNode('p2') }),
        BF.fromRecord({ p: DF.namedNode('p3') }),
      ]);
      const queries = mediatorHttp.mediate.mock.calls.map((call: any) => call[0].init.body.get('query'));
      expect(queries).toContain(`SELECT ?s ?p WHERE { VALUES ?s { <${testUrl('s')}> } ?s ?p <${testUrl('o')}> . }`);
      for (const query of queries) {
        expect(query).not.toContain('_:');
      }
    });

    it('ignores queryString for joinBindings', async() => {
      await expect(withMetadata(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx.set(KeysInitQuery.queryString, 'abc'), // This must be ignored
        {
          joinBindings: {
            bindings: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
            metadata: <any> { variables: []},
          },
        },
      )))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);
      // The SELECT and COUNT queries are sent independently, so their order is not fixed
      expect(sentQueries()).toHaveLength(2);
      expect(sentQueries()).toEqual(expect.arrayContaining([
        `SELECT ?p WHERE { VALUES( ){ } <${testUrl('s')}> ?p <${testUrl('o')}> . }`,
        `SELECT ( COUNT( * ) AS ?count ) WHERE { VALUES( ){ } <${testUrl('s')}> ?p <${testUrl('o')}> . }`,
      ]));

      expect(mediatorHttp.mediate).toHaveBeenCalledWith({
        context: countContext(ctx.set(KeysInitQuery.queryString, 'abc')),
        init: {
          body: new URLSearchParams({ query: `SELECT ( COUNT( * ) AS ?count ) WHERE { VALUES( ){ } <${testUrl('s')}> ?p <${testUrl('o')}> . }` }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should emit an error if an error occurs when joining bindings', async() => {
      const stream = new PassThrough();
      stream._read = () => setImmediate(() => stream.emit('error', new Error('Some stream error')));
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
        {
          joinBindings: {
            bindings: wrap(stream),
            metadata: <any> { variables: []},
          },
        },
      ).toArray()).rejects.toThrow(`Some stream error`);
    });

    it('should emit metadata if an error occurs when joining bindings', async() => {
      const stream = new PassThrough();
      stream._read = () => setImmediate(() => stream.emit('error', new Error('Some stream error')));
      const ret = source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
        {
          joinBindings: {
            bindings: wrap(stream),
            metadata: <any> { variables: []},
          },
        },
      );
      await expect(new Promise(resolve => ret.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },

          variables: [],
        });
    });

    function createSourceWithMediator(thisMediator: any): QuerySourceSparql {
      return new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        false,
        false,
        0,
        false,
        {},
      );
    }

    it('should not emit an error of a request that fails after the stream was destroyed', async() => {
      let rejectRequest: (error: Error) => void = () => {};
      let requested: () => void;
      const request = new Promise<void>((resolve) => {
        requested = resolve;
      });
      source = createSourceWithMediator({
        mediate: () => new Promise((_resolve, reject) => {
          rejectRequest = reject;
          requested();
        }),
      });
      const stream = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx);
      stream.on('data', () => {
        // Start the request
      });
      await request;
      stream.destroy();
      const onError = jest.fn();
      stream.on('error', onError);

      rejectRequest(new Error('aborted'));
      await new Promise(resolve => setImmediate(resolve));
      expect(onError).not.toHaveBeenCalled();
    });

    it('should not emit errors once the stream was destroyed, also if its request failed before that', async() => {
      source = createSourceWithMediator({
        mediate: () => Promise.reject(new Error('failed')),
      });
      const stream = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx);
      stream.destroy();
      // Like the error of a request that failed before the stream was destroyed, which is only emitted after it
      expect(() => stream.emit('error', new Error('failed'))).not.toThrow();
      expect(stream.emit('error', new Error('failed'))).toBe(false);
    });

    it('should emit errors while the stream is not destroyed', async() => {
      source = createSourceWithMediator({
        mediate: () => Promise.reject(new Error('failed')),
      });
      const stream = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx);
      await expect(stream.toArray()).rejects.toThrow('failed');
    });

    it('should abort the request when its results are not read until the end', async() => {
      let requestContext: IActionContext | undefined;
      const body = new Readable({
        read() {
          // Never end, like a large result that is not read further
        },
      });
      body.push('{ "head": { "vars": [ "p" ] }, "results": { "bindings": [ { "p": { "type": "uri", "value": "p1" } },');
      source = createSourceWithMediator({
        async mediate(action: any) {
          requestContext = action.context;
          // Like a real response, the body errors when the request is aborted
          action.context.get(KeysHttp.httpAbortSignal)
            .addEventListener('abort', () => body.destroy(new Error('aborted')));
          return { headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }), body, ok: true };
        },
      });
      const stream = source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx);
      await expect(new Promise(resolve => stream.once('data', resolve))).resolves.toBeDefined();
      const signal = requestContext!.get(KeysHttp.httpAbortSignal)!;
      expect(signal.aborted).toBeFalsy();

      stream.destroy();
      await new Promise(resolve => setImmediate(resolve));
      expect(signal.aborted).toBeTruthy();
    });

    it('should not abort the request when its results are read until the end', async() => {
      let requestContext: IActionContext | undefined;
      source = createSourceWithMediator({
        mediate(action: any) {
          requestContext = action.context;
          return mediatorHttp.mediate(action);
        },
      });
      await expect(source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), ctx).toArray())
        .resolves.toHaveLength(3);
      await new Promise(resolve => setImmediate(resolve));
      expect(requestContext!.get(KeysHttp.httpAbortSignal)!.aborted).toBeFalsy();
    });

    it.each([
      [ 'the count timeout without HTTP timeout', undefined, 10 ],
      [ 'a lower HTTP timeout', 5, 5 ],
      [ 'the count timeout below the HTTP timeout', 100, 10 ],
    ])('should send count requests with %s, over the whole response', async(_, httpTimeout, expected) => {
      let countContext: IActionContext | undefined;
      const thisMediator: any = {
        mediate(action: any) {
          countContext = action.context;
          return new Promise(() => {
            // Never resolve, like a hanging count query
          });
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        false,
        0,
        false,
        {},
      );
      const queryContext = httpTimeout ? ctx.set(KeysHttp.httpTimeout, httpTimeout) : ctx;
      withMetadata(source.queryBindings(AF.createPattern(iriS, DF.variable('p'), iriO), queryContext));
      await new Promise(resolve => setImmediate(resolve));
      expect(countContext!.get(KeysHttp.httpTimeout)).toBe(expected);
      expect(countContext!.get(KeysHttp.httpBodyTimeout)).toBe(true);
    });

    it('should abort the count request when an existing abort signal is aborted', async() => {
      const existingAbortController = new AbortController();
      let countContext: IActionContext | undefined;
      const thisMediator: any = {
        mediate(action: any) {
          countContext = action.context;
          return new Promise(() => {
            // Never resolve, like a hanging count query
          });
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10_000,
        true,
        false,
        0,
        false,
        {},
      );
      withMetadata(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx.set(KeysHttp.httpAbortSignal, existingAbortController.signal),
      ));
      await new Promise(resolve => setImmediate(resolve));
      const signal = countContext!.get(KeysHttp.httpAbortSignal)!;
      expect(signal.aborted).toBeFalsy();
      existingAbortController.abort();
      expect(signal.aborted).toBeTruthy();
    });

    it('should emit metadata with infinity count with timeout', async() => {
      const thisMediator: any = {
        async mediate() {
          throw timeoutError();
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
      );
      const stream = source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      );
      await expect(new Promise((resolve) => {
        stream.getProperty('metadata', resolve);
      })).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },

          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
    });

    it('should pass the original queryString if defined', async() => {
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx.set(KeysInitQuery.queryString, 'abc'),
      ))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);

      expect(mediatorHttp.mediate).toHaveBeenCalledWith({
        context: contextWithAbortSignal(ctx.set(KeysInitQuery.queryString, 'abc')),
        init: {
          body: new URLSearchParams({ query: 'abc' }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should prefer the equivalent query string of the operation over the queryString', async() => {
      await expect(source.queryBindings(
        assignOperationEquivalentQueryString(AF.createPattern(iriS, DF.variable('p'), iriO), 'equivalent'),
        ctx.set(KeysInitQuery.queryString, 'abc'),
      )).toEqualBindingsStream([
        BF.fromRecord({ p: DF.namedNode('p1') }),
        BF.fromRecord({ p: DF.namedNode('p2') }),
        BF.fromRecord({ p: DF.namedNode('p3') }),
      ]);

      expect(mediatorHttp.mediate).toHaveBeenCalledWith({
        context: contextWithAbortSignal(ctx.set(KeysInitQuery.queryString, 'abc')),
        init: {
          body: new URLSearchParams({ query: 'equivalent' }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should not pass the original queryString if queryFormat is not sparql', async() => {
      await expect(withMetadata(source.queryBindings(
        AF.createPattern(DF.namedNode('s'), DF.variable('p'), DF.namedNode('o')),
        ctx
          .set(KeysInitQuery.queryString, 'abc')
          .set(KeysInitQuery.queryFormat, { language: 'graphql', version: '1.0' }),
      )))
        .toEqualBindingsStream([
          BF.fromRecord({
            p: DF.namedNode('p1'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p2'),
          }),
          BF.fromRecord({
            p: DF.namedNode('p3'),
          }),
        ]);

      expect(mediatorHttp.mediate).toHaveBeenCalledWith({
        context: countContext(ctx
          .set(KeysInitQuery.queryString, 'abc')
          .set(KeysInitQuery.queryFormat, { language: 'graphql', version: '1.0' })),
        init: {
          body: new URLSearchParams({ query: 'SELECT ( COUNT( * ) AS ?count ) WHERE { <s> ?p <o> . }' }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should emit an for an unknown in-band version', async() => {
      const thisMediator: any = {
        mediate() {
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: Readable.from([ `{
  "head": { "vars": [ "p" ], "version": "1.2-unknown"
  } ,
  "results": {
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
            status: 200,
            statusText: 'Ok!',
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      ).toArray())
        .rejects.toThrow(new Error(`Detected unsupported version: 1.2-unknown`));
    });

    it('should not emit an for an unknown in-band version when parseUnsupportedVersions is true', async() => {
      const thisMediator: any = {
        mediate() {
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: Readable.from([ `{
  "head": { "vars": [ "p" ], "version": "1.2-unknown"
  } ,
  "results": {
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
            status: 200,
            statusText: 'Ok!',
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        true,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      ).toArray()).resolves.toHaveLength(3);
    });

    it('should emit an for an unknown out-of-band version', async() => {
      const thisMediator: any = {
        mediate() {
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json; version=1.2-unknown' }),
            body: Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": {
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
            status: 200,
            statusText: 'Ok!',
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      ).toArray())
        .rejects.toThrow(new Error(`Detected unsupported version as media type parameter: 1.2-unknown`));
    });

    it('should not emit an for an unknown out-of-band version when parseUnsupportedVersions is true', async() => {
      const thisMediator: any = {
        mediate() {
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json; version=1.2-unknown' }),
            body: Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "results": {
    "bindings": [
      {
        "p": { "type": "uri" , "value": "p1" }
      },
      {
        "p": { "type": "uri" , "value": "p2" }
      },
      {
        "p": { "type": "uri" , "value": "p3" }
      }
    ]
  }
}` ]),
            ok: true,
            status: 200,
            statusText: 'Ok!',
          };
        },
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        true,

        {},
      );
      await expect(source.queryBindings(
        AF.createPattern(iriS, DF.variable('p'), iriO),
        ctx,
      ).toArray()).resolves.toHaveLength(3);
    });
  });

  describe('queryQuads', () => {
    it('should emit errors until the stream is destroyed', async() => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        <any> { mediate: () => Promise.reject(new Error('failed')) },
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
      );
      const stream = source.queryQuads(AF.createConstruct(AF.createPattern(iriS, DF.variable('p'), iriO), []), ctx);
      await expect(stream.toArray()).rejects.toThrow('failed');
      stream.destroy();
      // Like the error of a request that failed before the stream was destroyed, which is only emitted after it
      expect(stream.emit('error', new Error('failed'))).toBe(false);
    });

    it('should not emit an error of a request that fails after the stream was destroyed', async() => {
      let rejectRequest: (error: Error) => void = () => {};
      const thisMediator: any = {
        mediate: () => new Promise((_resolve, reject) => {
          rejectRequest = reject;
        }),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
      );
      const stream = source.queryQuads(AF.createConstruct(AF.createPattern(iriS, DF.variable('p'), iriO), []), ctx);
      await new Promise(resolve => setImmediate(resolve));
      stream.destroy();
      const onError = jest.fn();
      stream.on('error', onError);

      rejectRequest(new Error('aborted'));
      await new Promise(resolve => setImmediate(resolve));
      expect(onError).not.toHaveBeenCalled();
    });

    it('should return data', async() => {
      const thisMediator: any = {
        mediate: jest.fn(() => ({
          headers: new Headers({ 'Content-Type': 'text/turtle' }),
          body: Readable.from([ `<s1> <p1> <o1>. <s2> <p2> <o2>.` ]),
          ok: true,
        })),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );

      await expect(source.queryQuads(
        AF.createConstruct(AF.createPattern(iriS, DF.variable('p'), iriO), []),
        ctx,
      ).toArray()).resolves
        .toBeRdfIsomorphic([
          DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')),
          DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2')),
        ]);

      expect(thisMediator.mediate).toHaveBeenCalledWith({
        context: ctx,
        init: {
          body: new URLSearchParams({ query: `CONSTRUCT { } WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }` }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should emit metadata', async() => {
      const thisMediator: any = {
        mediate: jest.fn((action: any) => {
          const query = action.init.body.toString();
          return {
            headers: new Headers({ 'Content-Type': isCountQuery(query) ?
              'application/sparql-results+json' :
              'text/turtle' }),
            body: isCountQuery(query) ?
              Readable.from([ `{
  "head": { "vars": [ "count" ]
  } ,
  "results": {
    "bindings": [
      {
        "count": { "type": "literal" , "value": "3" }
      }
    ]
  }
}` ]) :
              Readable.from([ `<s1> <p1> <o1>. <s2> <p2> <o2>.` ]),
            ok: true,
          };
        }),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10_000,
        true,
        true,
        0,
        false,

        {},
      );

      const stream = source.queryQuads(
        AF.createConstruct(AF.createPattern(iriS, DF.variable('p'), iriO), []),
        ctx,
      );
      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toEqual({
          state: expect.any(MetadataValidationState),
          cardinality: { type: 'exact', value: 3, dataset: url },

          variables: [
            { variable: DF.variable('p'), canBeUndef: false },
          ],
        });
      await expect(stream.toArray()).resolves.toBeRdfIsomorphic([
        DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')),
        DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2')),
      ]);
    });

    it('should pass the original queryString if defined', async() => {
      const thisMediator: any = {
        mediate: jest.fn(() => ({
          headers: new Headers({ 'Content-Type': 'text/turtle' }),
          body: Readable.from([ `<s1> <p1> <o1>. <s2> <p2> <o2>.` ]),
          ok: true,
        })),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );

      await expect(source.queryQuads(
        AF.createConstruct(AF.createPattern(iriS, DF.variable('p'), iriO), []),
        ctx.set(KeysInitQuery.queryString, 'abc'),
      ).toArray()).resolves
        .toBeRdfIsomorphic([
          DF.quad(DF.namedNode('s1'), DF.namedNode('p1'), DF.namedNode('o1')),
          DF.quad(DF.namedNode('s2'), DF.namedNode('p2'), DF.namedNode('o2')),
        ]);

      expect(thisMediator.mediate).toHaveBeenCalledWith({
        context: ctx.set(KeysInitQuery.queryString, 'abc'),
        init: {
          body: new URLSearchParams({ query: 'abc' }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });
  });

  describe('getQueryStringAsIs', () => {
    const operation = AF.createPattern(iriS, DF.variable('p'), iriO);
    const contextQueryString = new ActionContext().set(KeysInitQuery.queryString, 'abc');

    it('should return the equivalent query string of the operation', () => {
      expect(QuerySourceSparql.getQueryStringAsIs(
        assignOperationEquivalentQueryString(operation, 'equivalent'),
        contextQueryString,
      )).toBe('equivalent');
    });

    it('should fall back to the queryString without a query format', () => {
      expect(QuerySourceSparql.getQueryStringAsIs(operation, contextQueryString)).toBe('abc');
    });

    it('should fall back to the queryString for a SPARQL query format', () => {
      expect(QuerySourceSparql.getQueryStringAsIs(
        operation,
        contextQueryString.set(KeysInitQuery.queryFormat, { language: 'sparql', version: '1.1' }),
      )).toBe('abc');
    });

    it('should not fall back to the queryString for a non-SPARQL query format', () => {
      expect(QuerySourceSparql.getQueryStringAsIs(
        operation,
        contextQueryString.set(KeysInitQuery.queryFormat, { language: 'graphql', version: '1.0' }),
      )).toBeUndefined();
    });
  });

  describe('queryBoolean', () => {
    it('should return false without a request for operations with blank nodes', async() => {
      await expect(source.queryBoolean(
        AF.createAsk(AF.createPattern(iriS, DF.variable('p'), DF.blankNode('b0'))),
        ctx,
      )).resolves.toBe(false);
      expect(mediatorHttp.mediate).not.toHaveBeenCalled();
    });

    it('should return data', async() => {
      const thisMediator: any = {
        mediate: jest.fn(() => ({
          headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
          body: Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "boolean": true
}` ]),
          ok: true,
        })),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );

      await expect(source.queryBoolean(
        AF.createAsk(AF.createPattern(iriS, DF.variable('p'), iriO)),
        ctx,
      )).resolves.toBe(true);

      expect(thisMediator.mediate).toHaveBeenCalledWith({
        context: ctx,
        init: {
          body: new URLSearchParams({ query: `ASK WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }` }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should pass the original queryString if defined', async() => {
      const thisMediator: any = {
        mediate: jest.fn(() => ({
          headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
          body: Readable.from([ `{
  "head": { "vars": [ "p" ]
  } ,
  "boolean": true
}` ]),
          ok: true,
        })),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );

      await expect(source.queryBoolean(
        AF.createAsk(AF.createPattern(iriS, DF.variable('p'), iriO)),
        ctx.set(KeysInitQuery.queryString, 'abc'),
      )).resolves.toBe(true);

      expect(thisMediator.mediate).toHaveBeenCalledWith({
        context: ctx.set(KeysInitQuery.queryString, 'abc'),
        init: {
          body: new URLSearchParams({ query: 'abc' }),
          headers: expect.anything(),
          method: 'POST',
        },
        input: url,
      });
    });

    it('should shortcut to true if operation uses property features', async() => {
      jest.spyOn(source, 'operationUsesPropertyFeatures').mockReturnValue(true);
      jest.spyOn((<any>source).endpointFetcher, 'fetchAsk');
      await expect(source.queryBoolean(AF.createAsk(AF.createNop()), ctx)).resolves.toBeTruthy();
      expect((<any>source).endpointFetcher.fetchAsk).not.toHaveBeenCalled();
    });
  });

  describe('with a COUNT avoidance', () => {
    const pattern = AF.createPattern(iriS, DF.variable('p'), iriO);
    let countAvoidance: { isActive: jest.Mock; activate: jest.Mock };

    function createSource(mediator: any): QuerySourceSparql {
      return new QuerySourceSparql(
        url,
        url,
        ctx,
        mediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        false,
        0,
        false,
        {},
        countAvoidance,
      );
    }

    async function getMetadata(stream: AsyncIterator<any>): Promise<any> {
      return new Promise(resolve => stream.getProperty('metadata', resolve));
    }

    beforeEach(() => {
      countAvoidance = { isActive: jest.fn(() => false), activate: jest.fn() };
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should not send COUNT queries while it is active', async() => {
      countAvoidance.isActive.mockReturnValue(true);
      source = createSource(mediatorHttp);
      await expect(getMetadata(source.queryBindings(pattern, ctx))).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
      });
      expect(mediatorHttp.mediate.mock.calls.filter((call: any) => isCountQuery(call[0].init.body.toString())))
        .toHaveLength(0);
      expect(countAvoidance.isActive).toHaveBeenCalledWith(true);
      expect(countAvoidance.activate).not.toHaveBeenCalled();
    });

    it('should still use cached COUNT results while it is active', async() => {
      source = createSource(mediatorHttp);
      await expect(getMetadata(source.queryBindings(pattern, ctx))).resolves.toMatchObject({
        cardinality: { type: 'exact', value: 3 },
      });
      countAvoidance.isActive.mockReturnValue(true);
      await expect(getMetadata(source.queryBindings(pattern, ctx))).resolves.toMatchObject({
        cardinality: { type: 'exact', value: 3 },
      });
      expect(countAvoidance.activate).not.toHaveBeenCalled();
    });

    it('should be activated when a COUNT query times out', async() => {
      source = createSource({ mediate: async() => {
        throw timeoutError();
      } });
      const metadata = getMetadata(source.queryBindings(pattern, ctx));
      await expect(metadata).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
      });
      expect(countAvoidance.activate).toHaveBeenCalledTimes(1);
      expect(countAvoidance.activate).toHaveBeenCalledWith(true);
    });

    it('should be activated for other operations when a COUNT query over another operation times out', async() => {
      source = createSource({ mediate: async() => {
        throw timeoutError();
      } });
      const join = AF.createJoin([ pattern, AF.createPattern(DF.variable('p'), iriP, DF.variable('o')) ]);
      const metadata = getMetadata(source.queryBindings(join, ctx));
      await expect(metadata).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
      });
      expect(countAvoidance.isActive).toHaveBeenCalledWith(false);
      expect(countAvoidance.activate).toHaveBeenCalledWith(false);
    });

    it('should not be activated when the COUNT query of an aborted query times out', async() => {
      source = createSource({ mediate: async() => {
        throw timeoutError();
      } });
      const abortController = new AbortController();
      abortController.abort();
      const metadata = getMetadata(source
        .queryBindings(pattern, ctx.set(KeysHttp.httpAbortSignal, abortController.signal)));
      await expect(metadata).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
      });
      expect(countAvoidance.activate).not.toHaveBeenCalled();
    });

    it('should be activated when a COUNT request fails', async() => {
      source = createSource({ mediate: async() => ({
        headers: new Headers(),
        body: Readable.from([ 'failure' ]),
        ok: false,
        status: 500,
      }) });
      await expect(getMetadata(source.queryBindings(pattern, ctx))).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
      });
      expect(countAvoidance.activate).toHaveBeenCalledTimes(1);
    });

    it('should be activated when a COUNT response fails', async() => {
      source = createSource({ mediate: async() => ({
        headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
        body: new Readable({
          read() {
            this.destroy(new Error('failure'));
          },
        }),
        ok: true,
        status: 200,
      }) });
      await expect(getMetadata(source.queryBindings(pattern, ctx))).resolves.toMatchObject({
        cardinality: { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url },
      });
      expect(countAvoidance.activate).toHaveBeenCalledTimes(1);
    });
  });

  describe('queryBoolean with batched ASK queries', () => {
    const patternA = AF.createPattern(iriS, DF.variable('p'), iriO);
    const patternB = AF.createPattern(DF.variable('s'), iriP, iriO);
    let queries: string[];
    let respond: (query: string) => any;
    let mediator: any;
    let batch: { fill: jest.Mock; release: jest.Mock; send: () => void };
    let ctxBatch: IActionContext;

    function jsonResponse(body: string) {
      return {
        headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
        body: Readable.from([ body ]),
        ok: true,
        status: 200,
      };
    }

    function askBindings(values: Record<string, string>) {
      const bindings = Object.fromEntries(Object.entries(values)
        .map(([ key, value ]) => [ key, { type: 'literal', value, datatype: 'http://www.w3.org/2001/XMLSchema#boolean' }]));
      return jsonResponse(JSON.stringify({ head: { vars: Object.keys(values) }, results: { bindings: [ bindings ]}}));
    }

    beforeEach(() => {
      // Stands in for the entries of a batch, which sends its queries once send is called
      const added: { query: any; resolve: (answer: boolean) => void; reject: (error: unknown) => void }[] = [];
      let sendQueries: (queries: any[]) => Promise<boolean[]>;
      batch = {
        fill: jest.fn((query, send) => new Promise((resolve, reject) => {
          sendQueries = send;
          added.push({ query, resolve, reject });
        })),
        release: jest.fn(),
        send() {
          sendQueries(added.map(({ query }) => query)).then(
            (answers) => {
              for (const [ index, { resolve }] of added.entries()) {
                resolve(answers[index]);
              }
            },
            (error: unknown) => {
              for (const { reject } of added) {
                reject(error);
              }
            },
          );
        },
      };
      ctxBatch = ctx.set(KeysQueryOperation.askBatchEntry, batch);
      queries = [];
      respond = () => jsonResponse('{ "head": {}, "boolean": true }');
      mediator = {
        mediate: jest.fn(async(action: any) => {
          const query = new URLSearchParams(action.init.body.toString()).get('query')!;
          queries.push(query);
          return respond(query);
        }),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
      );
    });

    it('should send ASK queries without a batch on their own', async() => {
      await expect(source.queryBoolean(AF.createAsk(patternA), ctx)).resolves.toBe(true);
      await expect(source.queryBoolean(AF.createAsk(patternB), ctx)).resolves.toBe(true);
      expect(queries).toEqual([
        `ASK WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }`,
        `ASK WHERE { ?s <${testUrl('p')}> <${testUrl('o')}> . }`,
      ]);
    });

    it('should send ASK queries with a query string as is', async() => {
      const operation = AF.createAsk(patternA);
      jest.spyOn(QuerySourceSparql, 'getQueryStringAsIs').mockReturnValueOnce('ASK { ?s ?p ?o }');
      await expect(source.queryBoolean(operation, ctxBatch)).resolves.toBe(true);
      expect(queries).toEqual([ 'ASK { ?s ?p ?o }' ]);
      expect(batch.fill).not.toHaveBeenCalled();
    });

    it('should send a single ASK query of a batch as is', async() => {
      const answer = source.queryBoolean(AF.createAsk(patternA), ctxBatch);
      expect(batch.fill)
        .toHaveBeenCalledWith({ operation: AF.createAsk(patternA), context: ctxBatch }, expect.anything());
      batch.send();
      await expect(answer).resolves.toBe(true);
      expect(queries).toEqual([ `ASK WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }` ]);
    });

    it('should send the ASK queries of a batch in a single request', async() => {
      respond = () => askBindings({ ask0: 'true', ask1: 'false' });
      const answers = Promise.all([
        source.queryBoolean(AF.createAsk(patternA), ctxBatch),
        source.queryBoolean(AF.createAsk(patternB), ctxBatch),
      ]);
      batch.send();
      await expect(answers).resolves.toEqual([ true, false ]);
      expect(queries).toEqual([
        `SELECT ( EXISTS { <${testUrl('s')}> ?p_b0 <${testUrl('o')}> . } AS ?ask0 ) ` +
        `( EXISTS { ?s_b1 <${testUrl('p')}> <${testUrl('o')}> . } AS ?ask1 ) WHERE { }`,
      ]);
    });

    it('should use different variables for each ASK query of a single request', async() => {
      respond = () => askBindings({ ask0: 'true', ask1: 'true' });
      const answers = Promise.all([
        source.queryBoolean(AF.createAsk(patternB), ctxBatch),
        source.queryBoolean(AF.createAsk(AF.createPattern(DF.variable('s'), iriP, DF.variable('o'))), ctxBatch),
      ]);
      batch.send();
      await expect(answers).resolves.toEqual([ true, true ]);
      expect(queries).toEqual([
        `SELECT ( EXISTS { ?s_b0 <${testUrl('p')}> <${testUrl('o')}> . } AS ?ask0 ) ` +
        `( EXISTS { ?s_b1 <${testUrl('p')}> ?o_b1 . } AS ?ask1 ) WHERE { }`,
      ]);
    });

    it('should consider numeric false values and assume results without a value', async() => {
      respond = () => askBindings({ ask0: '0', ask2: 'true' });
      const answers = Promise.all([
        source.queryBoolean(AF.createAsk(patternA), ctxBatch),
        source.queryBoolean(AF.createAsk(patternB), ctxBatch),
        source.queryBoolean(AF.createAsk(patternB), ctxBatch),
      ]);
      batch.send();
      await expect(answers).resolves.toEqual([ false, true, true ]);
    });

    it('should assume results without a solution', async() => {
      respond = () => jsonResponse('{ "head": { "vars": [ "ask0", "ask1" ] }, "results": { "bindings": [] } }');
      const answers = Promise.all([
        source.queryBoolean(AF.createAsk(patternA), ctxBatch),
        source.queryBoolean(AF.createAsk(patternB), ctxBatch),
      ]);
      batch.send();
      await expect(answers).resolves.toEqual([ true, true ]);
    });

    it('should reject all ASK queries of a failing request', async() => {
      respond = () => ({ headers: new Headers(), body: Readable.from([ 'failure' ]), ok: false, status: 500 });
      const answers = Promise.allSettled([
        source.queryBoolean(AF.createAsk(patternA), ctxBatch),
        source.queryBoolean(AF.createAsk(patternB), ctxBatch),
      ]);
      batch.send();
      const results = await answers;
      expect(results.map(result => result.status)).toEqual([ 'rejected', 'rejected' ]);
    });

    it('should send batched requests with an abort signal if all ASK queries have one', async() => {
      respond = () => askBindings({ ask0: 'true', ask1: 'true' });
      const controllerA = new AbortController();
      const controllerB = new AbortController();
      const answers = Promise.all([
        source.queryBoolean(AF.createAsk(patternA), ctxBatch.set(KeysHttp.httpAbortSignal, controllerA.signal)),
        source.queryBoolean(AF.createAsk(patternB), ctxBatch.set(KeysHttp.httpAbortSignal, controllerB.signal)),
      ]);
      batch.send();
      await expect(answers).resolves.toEqual([ true, true ]);
      expect(mediator.mediate.mock.calls[0][0].context.get(KeysHttp.httpAbortSignal)).toBeDefined();
    });
  });

  describe('with batched COUNT queries', () => {
    const patternA = AF.createPattern(iriS, DF.variable('p'), iriO);
    const patternB = AF.createPattern(DF.variable('s'), iriP, iriO);
    const countA = `SELECT ( COUNT( * ) AS ?count ) WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . }`;
    const countB = `SELECT ( COUNT( * ) AS ?count ) WHERE { ?s <${testUrl('p')}> <${testUrl('o')}> . }`;
    const countBoth = `SELECT ?count0 ?count1 WHERE { ` +
      `{ SELECT ( COUNT( * ) AS ?count0 ) WHERE { <${testUrl('s')}> ?p <${testUrl('o')}> . } } UNION ` +
      `{ SELECT ( COUNT( * ) AS ?count1 ) WHERE { ?s <${testUrl('p')}> <${testUrl('o')}> . } } }`;
    const unknown = { type: 'estimate', value: Number.POSITIVE_INFINITY, dataset: url };
    let queries: string[];
    let respond: (query: string, signal: AbortSignal) => any;
    let mediator: any;
    let countAvoidance: { isActive: jest.Mock; activate: jest.Mock };

    function exact(value: number): QueryResultCardinality {
      return { type: 'exact', value, dataset: url };
    }

    function counts(...bindings: Record<string, string>[]): any {
      return {
        headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
        body: Readable.from([ JSON.stringify({ head: {}, results: { bindings: bindings.map(binding => Object
          .fromEntries(Object.entries(binding).map(([ key, value ]) => [ key, { type: 'literal', value }]))) }}) ]),
        ok: true,
        status: 200,
      };
    }

    function getCardinalities(
      patterns: Algebra.Pattern[],
      contexts: IActionContext[] = patterns.map(() => ctx),
    ): Promise<QueryResultCardinality[]> {
      const batch = new CountBatch();
      return Promise.all(patterns
        .map((_, index) => contexts[index].set(KeysQueryOperation.countBatchEntry, batch.createEntry()))
        .map((context, index) => new Promise<QueryResultCardinality>((resolve) => {
          source.queryBindings(patterns[index], context)
            .getProperty('metadata', (metadata: any) => resolve(metadata.cardinality));
        })));
    }

    beforeEach(() => {
      queries = [];
      mediator = {
        mediate: jest.fn(async(action: any) => {
          const query = new URLSearchParams(action.init.body.toString()).get('query')!;
          queries.push(query);
          return respond(query, action.context.get(KeysHttp.httpAbortSignal));
        }),
      };
      countAvoidance = { isActive: jest.fn(() => false), activate: jest.fn() };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        false,
        0,
        false,
        {},
        countAvoidance,
      );
    });

    it('should send the COUNT queries of a batch in a single request, and cache their answers', async() => {
      respond = () => counts({ count1: '5' }, { count0: '3' });
      await expect(getCardinalities([ patternA, patternB ])).resolves.toEqual([ exact(3), exact(5) ]);
      expect(queries).toEqual([ countBoth ]);
      const { context } = mediator.mediate.mock.calls[0][0];
      expect(context.delete(KeysQueryOperation.countBatchEntry)).toEqual(countContext(ctx));
      expect(context.get(KeysHttp.httpTimeout)).toBe(10);
      expect(logger.warn).not.toHaveBeenCalled();

      await expect(getCardinalities([ patternB, patternA ])).resolves.toEqual([ exact(5), exact(3) ]);
      expect(queries).toHaveLength(1);
    });

    it('should send a single COUNT query of a batch as is', async() => {
      respond = () => counts({ count: '3' });
      await expect(getCardinalities([ patternA ])).resolves.toEqual([ exact(3) ]);
      expect(queries).toEqual([ countA ]);
    });

    it('should send identical COUNT queries of a batch once', async() => {
      respond = () => counts({ count: '3' });
      await expect(getCardinalities([ patternA, patternA ])).resolves.toEqual([ exact(3), exact(3) ]);
      expect(queries).toEqual([ countA ]);
    });

    it('should separately send COUNT queries without valid answer', async() => {
      respond = query => query === countBoth ?
        counts({ count0: '3' }, { count1: 'unknown' }) :
        counts({ count: '5' });
      await expect(getCardinalities([ patternA, patternB ])).resolves.toEqual([ exact(3), exact(5) ]);
      expect(queries).toEqual([ countBoth, countB ]);
    });

    it('should separately send all COUNT queries after a batch failed', async() => {
      respond = query => query === countBoth ?
          { headers: new Headers(), body: Readable.from([ 'failure' ]), ok: false, status: 500 } :
        counts({ count: query === countA ? '3' : 'unknown' });
      await expect(getCardinalities([ patternA, patternB ])).resolves.toEqual([ exact(3), unknown ]);
      expect(queries).toEqual([ countBoth, countA, countB ]);
      expect(countAvoidance.activate).not.toHaveBeenCalled();

      // Later batches are not attempted anymore
      const patternC = AF.createPattern(DF.variable('s'), iriO, iriO);
      await getCardinalities([ patternB, patternC ]);
      expect(queries.slice(3)).toEqual([ countB, countB.replace(testUrl('p'), testUrl('o')) ]);
    });

    it('should keep the answers that were received before a batch failed', async() => {
      respond = (query) => {
        if (query !== countBoth) {
          throw timeoutError();
        }
        return {
          ...counts(),
          body: Readable.from([ '{"head":{},"results":{"bindings":[{"count0":{"type":"literal","value":"3"}},{' ]),
        };
      };
      await expect(getCardinalities([ patternA, patternB ])).resolves.toEqual([ exact(3), unknown ]);
      expect(queries).toEqual([ countBoth, countB ]);
      expect(countAvoidance.activate).toHaveBeenCalledTimes(1);
    });

    it('should not stop batching if all queries of the batch were aborted', async() => {
      const controller = new AbortController();
      const ctxAbort = ctx.set(KeysHttp.httpAbortSignal, controller.signal);
      respond = (_query, signal) => {
        controller.abort();
        expect(signal.aborted).toBe(true);
        throw new Error('aborted');
      };
      await expect(getCardinalities([ patternA, patternB ], [ ctxAbort, ctxAbort ]))
        .resolves.toEqual([ unknown, unknown ]);
      expect(countAvoidance.activate).not.toHaveBeenCalled();

      queries = [];
      respond = () => counts({ count0: '3' }, { count1: '5' });
      await expect(getCardinalities([ patternA, patternB ])).resolves.toEqual([ exact(3), exact(5) ]);
      expect(queries).toEqual([ countBoth ]);
    });

    it('should not abort the request if only one query of the batch is aborted', async() => {
      const controller = new AbortController();
      respond = (_query, signal) => {
        controller.abort();
        expect(signal.aborted).toBe(false);
        return counts({ count0: '3' }, { count1: '5' });
      };
      await expect(getCardinalities(
        [ patternA, patternB ],
        [ ctx.set(KeysHttp.httpAbortSignal, controller.signal), ctx ],
      )).resolves.toEqual([ exact(3), exact(5) ]);
    });
  });

  describe('with join bindings and forced HTTP GET', () => {
    it('should split the bindings over multiple requests', async() => {
      const queries: string[] = [];
      const mediator: any = {
        mediate: jest.fn(async(action: any) => {
          const query = new URL(action.input).searchParams.get('query')!;
          queries.push(query);
          const subjects = isCountQuery(query) ? [] : [ ...query.matchAll(/<ex:(\d+)>/gu) ].map(match => match[0]);
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: Readable.from([ JSON.stringify({ head: {}, results: { bindings: subjects.length > 0 ?
              subjects.map(subject => ({ s: { type: 'uri', value: subject.slice(1, -1) }})) :
                [{ count: { type: 'literal', value: '7' }}]}}) ]),
            ok: true,
            status: 200,
          };
        }),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        true,
        64,
        10,
        true,
        false,
        0,
        false,
        {},
      );
      const bindings = Array.from({ length: 60 }, (_, index) => BF.fromRecord({ s: DF.namedNode(`ex:${index}`) }));
      const stream = source.queryBindings(AF.createPattern(DF.variable('s'), iriP, iriO), ctx, { joinBindings: {
        bindings: <any> new ArrayIterator(bindings, { autoStart: false }),
        metadata: <any> { variables: [{ variable: DF.variable('s'), canBeUndef: false }]},
      }});
      await expect(stream).toEqualBindingsStream(bindings, true);
      expect(queries.map(query => query.match(/<ex:/gu)!.length)).toEqual([ 25, 25, 10 ]);

      await expect(new Promise(resolve => stream.getProperty('metadata', resolve))).resolves
        .toMatchObject({ cardinality: { type: 'exact', value: 7 }});
      expect(queries).toHaveLength(4);
    });
  });

  describe('abortSignalOfAll', () => {
    it('should be undefined if a signal is undefined', () => {
      expect(QuerySourceSparql.abortSignalOfAll([ new AbortController().signal, undefined ])).toBeUndefined();
    });

    it('should abort once all signals have aborted', () => {
      const controllerA = new AbortController();
      const controllerB = new AbortController();
      const signal = QuerySourceSparql.abortSignalOfAll([ controllerA.signal, controllerB.signal ])!;
      controllerA.abort();
      expect(signal.aborted).toBe(false);
      controllerB.abort();
      expect(signal.aborted).toBe(true);
    });

    it('should abort if a signal that is given multiple times aborts', () => {
      const controllerA = new AbortController();
      const signal = QuerySourceSparql.abortSignalOfAll([ controllerA.signal, controllerA.signal ])!;
      expect(signal.aborted).toBe(false);
      controllerA.abort();
      expect(signal.aborted).toBe(true);
    });

    it('should consider signals that already aborted', () => {
      const controllerA = new AbortController();
      controllerA.abort();
      expect(QuerySourceSparql.abortSignalOfAll([ controllerA.signal ])!.aborted).toBe(true);
    });
  });

  describe('queryVoid', () => {
    it('should return data', async() => {
      const thisMediator: any = {
        mediate: jest.fn(() => ({
          headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
          body: Readable.from([ `OK` ]),
          ok: true,
        })),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );

      await source.queryVoid(
        AF.createDrop(iriS),
        ctx,
      );

      expect(thisMediator.mediate).toHaveBeenCalledWith({
        context: ctx,
        init: {
          body: `DROP GRAPH <${testUrl('s')}>`,
          headers: {
            'content-type': 'application/sparql-update',
          },
          method: 'POST',
          signal: expect.anything(),
        },
        input: url,
      });
    });

    it('should pass the original queryString if defined', async() => {
      const thisMediator: any = {
        mediate: jest.fn(() => ({
          headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
          body: Readable.from([ `OK` ]),
          ok: true,
        })),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        thisMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        {},
      );

      await source.queryVoid(
        AF.createDrop(iriS),
        ctx.set(KeysInitQuery.queryString, 'abc'),
      );

      expect(thisMediator.mediate).toHaveBeenCalledWith({
        context: ctx.set(KeysInitQuery.queryString, 'abc'),
        init: {
          body: 'abc',
          headers: {
            'content-type': 'application/sparql-update',
          },
          method: 'POST',
          signal: expect.anything(),
        },
        input: url,
      });
    });
  });

  describe('request contexts', () => {
    const keyUser = new ActionContextKey<string>('user');
    const pattern = AF.createPattern(DF.variable('s'), iriP, DF.variable('p'), DF.defaultGraph());
    let contexts: IActionContext[];
    let mediatorHttpUser: any;
    let respond: (action: any, requestIndex: number) => any;

    // Creates a source that is created with the given context, and answers with the user of each request's context.
    function createSource(context: IActionContext, urlBackup = url): QuerySourceSparql {
      return new QuerySourceSparql(
        url,
        urlBackup,
        context,
        mediatorHttpUser,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10000,
        false,
        false,
        0,
        false,
        {},
      );
    }

    // Answers a request with the user of its context
    function respondWithUser(action: any): any {
      const user = action.context.get(keyUser) ?? 'anonymous';
      const results = action.init.body.toString().includes('ASK') ?
        `{ "head": {}, "boolean": ${user !== 'anonymous'} }` :
        `{ "head": { "vars": [ "p" ] }, "results": { "bindings": [ { "p": { "type": "literal", "value": "${user}" } } ] } }`;
      return {
        headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
        body: Readable.from([ results ]),
        ok: true,
        status: 200,
      };
    }

    beforeEach(() => {
      contexts = [];
      respond = respondWithUser;
      mediatorHttpUser = {
        mediate: jest.fn(async(action: any) => {
          const requestIndex = contexts.push(action.context);
          // Let other requests start before this one ends
          await new Promise(resolve => setImmediate(resolve));
          return respond(action, requestIndex);
        }),
      };
    });

    it('should send bindings requests with the context of the call, not of the source creation', async() => {
      source = createSource(ctx.set(keyUser, 'first'));
      await expect(source.queryBindings(pattern, ctx)).toEqualBindingsStream([
        BF.fromRecord({ p: DF.literal('anonymous') }),
      ]);
      expect(contexts).toEqual([ contextWithAbortSignal(ctx) ]);
    });

    it('should send quads requests with the context of the call, not of the source creation', async() => {
      respond = () => ({
        headers: new Headers({ 'Content-Type': 'text/turtle' }),
        body: Readable.from([ '<ex:s> <ex:p> <ex:o>.' ]),
        ok: true,
        status: 200,
      });
      source = createSource(ctx.set(keyUser, 'first'));
      await expect(source.queryQuads(AF.createConstruct(pattern, [ pattern ]), ctx).toArray())
        .resolves.toHaveLength(1);
      expect(contexts).toEqual([ ctx ]);
    });

    it('should send boolean requests with the context of the call, not of the source creation', async() => {
      source = createSource(ctx.set(keyUser, 'first'));
      await expect(source.queryBoolean(AF.createAsk(pattern), ctx)).resolves.toBe(false);
      expect(contexts).toEqual([ ctx ]);
    });

    it('should send void requests with the context of the call, not of the source creation', async() => {
      respond = () => ({ headers: new Headers(), body: Readable.from([ '' ]), ok: true, status: 200 });
      source = createSource(ctx.set(keyUser, 'first'));
      await source.queryVoid(AF.createDeleteInsert(undefined, [ pattern ]), ctx);
      expect(contexts).toEqual([ ctx ]);
    });

    it('should send the requests of concurrent calls with their own context', async() => {
      source = createSource(ctx);
      const ctxA = ctx.set(keyUser, 'A');
      const ctxB = ctx.set(keyUser, 'B');
      await Promise.all([
        expect(source.queryBindings(pattern, ctxA)).toEqualBindingsStream([ BF.fromRecord({ p: DF.literal('A') }) ]),
        expect(source.queryBindings(pattern, ctxB)).toEqualBindingsStream([ BF.fromRecord({ p: DF.literal('B') }) ]),
        expect(source.queryBoolean(AF.createAsk(pattern), ctxA)).resolves.toBe(true),
        expect(source.queryBoolean(AF.createAsk(pattern), ctx)).resolves.toBe(false),
      ]);
      expect(contexts).toHaveLength(4);
    });

    it('should retry concurrent calls on the backup URL with their own context', async() => {
      source = createSource(ctx, `${url}backup`);
      const ctxA = ctx.set(keyUser, 'A');
      const ctxB = ctx.set(keyUser, 'B');
      // Let the first request fail, while the second one is still pending
      respond = (action: any, requestIndex: number) => requestIndex === 1 ?
          { headers: new Headers(), body: Readable.from([ 'not found' ]), ok: false, status: 404 } :
        respondWithUser(action);
      await Promise.all([
        expect(source.queryBindings(pattern, ctxA)).toEqualBindingsStream([ BF.fromRecord({ p: DF.literal('A') }) ]),
        expect(source.queryBindings(pattern, ctxB)).toEqualBindingsStream([ BF.fromRecord({ p: DF.literal('B') }) ]),
      ]);
      expect(contexts).toEqual([
        contextWithAbortSignal(ctxA),
        contextWithAbortSignal(ctxB),
        contextWithAbortSignal(ctxA),
      ]);
      expect(mediatorHttpUser.mediate.mock.calls.map((call: any) => call[0].input))
        .toEqual([ url, url, `${url}backup` ]);
    });
  });

  describe('result paging', () => {
    const pattern = AF.createPattern(DF.variable('s'), iriP, iriO);
    let queries: string[];
    let total: number;
    let cap: number;

    // An endpoint with `total` results for any query, of which it returns at most `cap` per query
    const pagingMediator: any = {
      mediate: jest.fn(async(action: any) => {
        const query = new URLSearchParams(action.init.body.toString()).get('query')!;
        if (isCountQuery(query)) {
          return {
            headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
            body: Readable.from([ `{ "head": { "vars": [ "count" ] }, "results": { "bindings": [
              { "count": { "type": "literal", "value": "${total}" } }
            ] } }` ]),
            ok: true,
          };
        }
        queries.push(query);
        const offset = Number(/OFFSET (\d+)/u.exec(query)?.[1] ?? 0);
        const limit = Number(/LIMIT (\d+)/u.exec(query)?.[1] ?? Number.POSITIVE_INFINITY);
        const count = Math.max(0, Math.min(total - offset, limit, cap));
        const bindings = Array.from({ length: count }, (_, i) =>
          `{ "s": { "type": "uri", "value": "ex:s${offset + i}" } }`);
        return {
          headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
          body: Readable.from([ `{ "head": { "vars": [ "s" ] }, "results": { "bindings": [ ${bindings.join(',')} ] } }` ]),
          ok: true,
        };
      }),
    };

    function createSource(resultPageMultiple?: number): QuerySourceSparql {
      return new QuerySourceSparql(
        url,
        url,
        ctx,
        pagingMediator,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,
        {},
        undefined,
        resultPageMultiple,
      );
    }

    beforeEach(() => {
      queries = [];
      total = 2_500;
      cap = 1_000;
    });

    it('should emit errors of page requests', async() => {
      const source = createSource(1_000);
      const failingMediator: any = {
        mediate: async(action: any) => /OFFSET/u.test(new URLSearchParams(action.init.body.toString()).get('query')!) ?
            {
              headers: new Headers({ 'Content-Type': 'application/sparql-results+json' }),
              body: Readable.from([ 'error' ]),
              ok: false,
              status: 500,
              statusText: 'Error!',
            } :
          pagingMediator.mediate(action),
      };
      (<any> source).mediatorHttp = failingMediator;
      await expect(source.queryBindings(pattern, ctx).toArray()).rejects.toThrow('HTTP status 500');
    });

    it('should continue results with a multiple of resultPageMultiple results with pages', async() => {
      const bindings = await createSource(1_000).queryBindings(pattern, ctx).toArray();
      expect(bindings).toHaveLength(2_500);
      expect(new Set(bindings.map(binding => binding.get('s')!.value)).size).toBe(2_500);
      expect(queries).toEqual([
        `SELECT ?s WHERE { ?s <${testUrl('p')}> <${testUrl('o')}> . }`,
        `SELECT ?s WHERE { ?s <${testUrl('p')}> <${testUrl('o')}> . } LIMIT 1000 OFFSET 1000`,
        `SELECT ?s WHERE { ?s <${testUrl('p')}> <${testUrl('o')}> . } LIMIT 1000 OFFSET 2000`,
      ]);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(`The endpoint ${url} may have capped its results at 1000. Requesting further results in pages using OFFSET.`);
    });

    it('should send one request without results if the results were not capped', async() => {
      total = 2_000;
      cap = 10_000;
      await expect(createSource(1_000).queryBindings(pattern, ctx).toArray()).resolves.toHaveLength(2_000);
      expect(queries).toHaveLength(2);
      expect(queries[1]).toContain('LIMIT 2000 OFFSET 2000');
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('should not page results that are not a multiple of resultPageMultiple', async() => {
      total = 1_500;
      cap = 10_000;
      await expect(createSource(1_000).queryBindings(pattern, ctx).toArray()).resolves.toHaveLength(1_500);
      expect(queries).toHaveLength(1);
    });

    it('should not page empty results', async() => {
      total = 0;
      await expect(createSource(1_000).queryBindings(pattern, ctx).toArray()).resolves.toHaveLength(0);
      expect(queries).toHaveLength(1);
    });

    it('should not page by default', async() => {
      await expect(createSource().queryBindings(pattern, ctx).toArray()).resolves.toHaveLength(1_000);
      expect(queries).toHaveLength(1);
    });

    it('should not page operations with their own slice', async() => {
      const slice = AF.createSlice(AF.createProject(AF.createBgp([ pattern ]), [ DF.variable('s') ]), 0, 5_000);
      await expect(createSource(1_000).queryBindings(slice, ctx).toArray()).resolves.toHaveLength(1_000);
      expect(queries).toHaveLength(1);
    });

    it('should not page original query strings', async() => {
      const operation = assignOperationEquivalentQueryString(pattern, 'SELECT * WHERE { ?s ?p ?o }');
      await expect(createSource(1_000).queryBindings(operation, ctx).toArray()).resolves.toHaveLength(1_000);
      expect(queries).toEqual([ 'SELECT * WHERE { ?s ?p ?o }' ]);
    });
  });

  describe('addBindingsToOperation', () => {
    it('should handle an empty stream for values', async() => {
      await expect(QuerySourceSparql.addBindingsToOperation(AF, 'values', AF.createNop(), {
        bindings: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
        metadata: <any> { variables: []},
      })).resolves.toEqual(AF.createJoin([
        AF.createValues([], []),
        AF.createNop(),
      ]));
    });

    it('should handle a non-empty stream for values', async() => {
      await expect(QuerySourceSparql.addBindingsToOperation(AF, 'values', AF.createNop(), {
        bindings: new ArrayIterator<RDF.Bindings>([
          BF.fromRecord({ a: DF.namedNode('a1') }),
          BF.fromRecord({ a: DF.namedNode('a2') }),
        ], { autoStart: false }),
        metadata: <any> { variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]},
      })).resolves.toEqual(AF.createJoin([
        AF.createValues([ DF.variable('a') ], [
          { a: DF.namedNode('a1') },
          { a: DF.namedNode('a2') },
        ]),
        AF.createNop(),
      ]));
    });

    it('should leave out bindings with blank nodes for values', async() => {
      await expect(QuerySourceSparql.addBindingsToOperation(AF, 'values', AF.createNop(), {
        bindings: new ArrayIterator<RDF.Bindings>([
          BF.fromRecord({ a: DF.namedNode('a1') }),
          BF.fromRecord({ a: DF.blankNode('b0') }),
        ], { autoStart: false }),
        metadata: <any> { variables: [
          { variable: DF.variable('a'), canBeUndef: false },
        ]},
      })).resolves.toEqual(AF.createJoin([
        AF.createValues([ DF.variable('a') ], [
          { a: DF.namedNode('a1') },
        ]),
        AF.createNop(),
      ]));
    });

    it('should join values inside filters that do not use variables of the values', async() => {
      const pattern = AF.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b'));
      const expressionB = AF.createOperatorExpression('>', [
        AF.createTermExpression(DF.variable('b')),
        AF.createTermExpression(DF.literal('1')),
      ]);
      const expressionA = AF.createOperatorExpression('bound', [ AF.createTermExpression(DF.variable('a')) ]);
      const values = AF.createValues([ DF.variable('a') ], [{ a: DF.namedNode('a1') }]);
      await expect(QuerySourceSparql.addBindingsToOperation(
        AF,
        'values',
        AF.createFilter(AF.createFilter(pattern, expressionA), expressionB),
        {
          bindings: new ArrayIterator<RDF.Bindings>([ BF.fromRecord({ a: DF.namedNode('a1') }) ], { autoStart: false }),
          metadata: <any> { variables: [{ variable: DF.variable('a'), canBeUndef: false }]},
        },
      )).resolves.toEqual(AF.createFilter(
        AF.createJoin([ values, AF.createFilter(pattern, expressionA) ], false),
        expressionB,
      ));
    });

    it('should not join values inside filters with EXISTS expressions that use variables of the values', async() => {
      const pattern = AF.createPattern(DF.variable('b'), DF.namedNode('p'), DF.variable('c'));
      const operation = AF.createFilter(
        pattern,
        AF.createExistenceExpression(false, AF.createPattern(DF.variable('a'), DF.namedNode('q'), DF.variable('b'))),
      );
      const values = AF.createValues([ DF.variable('a') ], [{ a: DF.namedNode('a1') }]);
      await expect(QuerySourceSparql.addBindingsToOperation(AF, 'values', operation, {
        bindings: new ArrayIterator<RDF.Bindings>([ BF.fromRecord({ a: DF.namedNode('a1') }) ], { autoStart: false }),
        metadata: <any> { variables: [{ variable: DF.variable('a'), canBeUndef: false }]},
      })).resolves.toEqual(AF.createJoin([ values, operation ], false));
    });

    describe('with joins and BINDs', () => {
      const values = AF.createValues([ DF.variable('a') ], [{ a: DF.namedNode('a1') }]);
      const patternA = AF.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('b'));
      const patternB = AF.createPattern(DF.variable('b'), DF.namedNode('q'), DF.variable('c'));
      const patternC = AF.createPattern(DF.variable('c'), DF.namedNode('r'), DF.variable('d'));

      function greaterThanOne(variable: string): Algebra.Expression {
        return AF.createOperatorExpression('>', [
          AF.createTermExpression(DF.variable(variable)),
          AF.createTermExpression(DF.literal('1')),
        ]);
      }

      function addValues(operation: Algebra.Operation): Promise<Algebra.Operation> {
        return QuerySourceSparql.addBindingsToOperation(AF, 'values', operation, {
          bindings: new ArrayIterator<RDF.Bindings>([ BF.fromRecord({ a: DF.namedNode('a1') }) ], { autoStart: false }),
          metadata: <any> { variables: [{ variable: DF.variable('a'), canBeUndef: false }]},
        });
      }

      it('should move filters out of join entries that bind the variables of the expression', async() => {
        const expressionB = greaterThanOne('b');
        const expressionC = greaterThanOne('c');
        await expect(addValues(AF.createJoin([
          patternA,
          AF.createFilter(AF.createFilter(patternB, expressionB), expressionC),
        ], false))).resolves.toEqual(AF.createFilter(
          AF.createFilter(AF.createJoin([ values, AF.createJoin([ patternA, patternB ], false) ], false), expressionB),
          expressionC,
        ));
      });

      it('should only move the filters of join entries that can be moved', async() => {
        const expressionA = greaterThanOne('a');
        const expressionC = greaterThanOne('c');
        await expect(addValues(AF.createJoin([
          AF.createFilter(patternA, expressionA),
          AF.createFilter(AF.createFilter(patternB, expressionA), expressionC),
        ], false))).resolves.toEqual(AF.createFilter(
          AF.createJoin([
            values,
            AF.createJoin([ AF.createFilter(patternA, expressionA), AF.createFilter(patternB, expressionA) ], false),
          ], false),
          expressionC,
        ));
      });

      it('should not move filters out of join entries that may not bind variables of other entries', async() => {
        const operation = AF.createJoin([
          AF.createPattern(DF.variable('a'), DF.namedNode('p'), DF.variable('d')),
          AF.createFilter(AF.createLeftJoin(patternB, patternC), greaterThanOne('d')),
        ], false);
        await expect(addValues(operation)).resolves.toEqual(AF.createJoin([ values, operation ], false));
      });

      it('should not move filters out of join entries if they use variables of the values', async() => {
        const operation = AF.createJoin([ patternB, AF.createFilter(patternA, greaterThanOne('a')) ], false);
        await expect(addValues(operation)).resolves.toEqual(AF.createJoin([ values, operation ], false));
      });

      it('should join values inside BINDs that do not use variables of the values', async() => {
        const expression = greaterThanOne('b');
        await expect(addValues(AF.createExtend(AF.createFilter(patternA, expression), DF.variable('x'), expression)))
          .resolves.toEqual(AF.createExtend(
            AF.createFilter(AF.createJoin([ values, patternA ], false), expression),
            DF.variable('x'),
            expression,
          ));
      });

      it('should not join values inside BINDs with expressions that use variables of the values', async() => {
        const operation = AF.createExtend(patternA, DF.variable('x'), greaterThanOne('a'));
        await expect(addValues(operation)).resolves.toEqual(AF.createJoin([ values, operation ], false));
      });

      it('should not join values inside BINDs to variables of the values', async() => {
        const operation = AF.createExtend(patternB, DF.variable('a'), greaterThanOne('b'));
        await expect(addValues(operation)).resolves.toEqual(AF.createJoin([ values, operation ], false));
      });
    });

    it('should throw on union', async() => {
      await expect(QuerySourceSparql.addBindingsToOperation(AF, 'union', AF.createNop(), {
        bindings: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
        metadata: <any> { variables: []},
      })).rejects.toThrow(`Not implemented yet: "union" case`);
    });

    it('should throw on filter', async() => {
      await expect(QuerySourceSparql.addBindingsToOperation(AF, 'filter', AF.createNop(), {
        bindings: new ArrayIterator<RDF.Bindings>([], { autoStart: false }),
        metadata: <any> { variables: []},
      })).rejects.toThrow(`Not implemented yet: "filter" case`);
    });
  });

  describe('hasBlankNodeTerms', () => {
    it('should be false for operations without blank nodes', () => {
      expect(QuerySourceSparql.hasBlankNodeTerms(AF.createFilter(
        AF.createJoin([
          AF.createPattern(DF.variable('s'), iriP, iriO),
          AF.createPath(DF.variable('s'), AF.createLink(iriP), DF.variable('o')),
        ]),
        AF.createOperatorExpression('=', [
          AF.createTermExpression(DF.variable('o')),
          AF.createTermExpression(DF.literal('1')),
        ]),
      ))).toBe(false);
    });

    it('should be true for patterns with blank nodes', () => {
      expect(QuerySourceSparql.hasBlankNodeTerms(AF.createJoin([
        AF.createPattern(DF.variable('s'), iriP, iriO),
        AF.createPattern(DF.variable('s'), iriP, DF.blankNode('b0')),
      ]))).toBe(true);
    });

    it('should be true for paths with blank nodes', () => {
      expect(QuerySourceSparql.hasBlankNodeTerms(
        AF.createPath(DF.blankNode('b0'), AF.createLink(iriP), DF.variable('o')),
      )).toBe(true);
    });

    it('should be true for expressions with blank nodes', () => {
      expect(QuerySourceSparql.hasBlankNodeTerms(AF.createFilter(
        AF.createPattern(DF.variable('s'), iriP, DF.variable('o')),
        AF.createOperatorExpression('=', [
          AF.createTermExpression(DF.variable('o')),
          AF.createTermExpression(DF.blankNode('b0')),
        ]),
      ))).toBe(true);
    });
  });

  describe('isUnboundPattern', () => {
    it.each([
      [ 'only variables in the default graph', AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')) ],
      [ 'only variables', AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), DF.variable('g')) ],
    ])('should be true for a pattern of %s', (_, operation) => {
      expect(QuerySourceSparql.isUnboundPattern(operation)).toBe(true);
    });

    it.each([
      [ 'a bound subject', AF.createPattern(iriS, DF.variable('p'), DF.variable('o')) ],
      [ 'a bound predicate', AF.createPattern(DF.variable('s'), iriP, DF.variable('o')) ],
      [ 'a bound object', AF.createPattern(DF.variable('s'), DF.variable('p'), iriO) ],
      [ 'a bound graph', AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'), iriS) ],
    ])('should be false for a pattern with %s', (_, operation) => {
      expect(QuerySourceSparql.isUnboundPattern(operation)).toBe(false);
    });

    it('should be false for other operations', () => {
      expect(QuerySourceSparql.isUnboundPattern(AF.createBgp([
        AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o')),
      ]))).toBe(false);
    });
  });

  describe('operationToNormalizedCountQuery', () => {
    it.each([
      [
        'the default graph',
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('c')),
        'SELECT ( COUNT( * ) AS ?count ) WHERE { ?s <ex:p> ?o . }',
      ],
      [
        'a named graph',
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('c'), DF.namedNode('ex:g')),
        'SELECT ( COUNT( * ) AS ?count ) WHERE { GRAPH <ex:g> { ?s <ex:p> ?o . } }',
      ],
      [
        'a variable graph',
        AF.createPattern(DF.variable('a'), DF.namedNode('ex:p'), DF.variable('c'), DF.variable('h')),
        'SELECT ( COUNT( * ) AS ?count ) WHERE { GRAPH ?g { ?s <ex:p> ?o . } }',
      ],
    ])('should count a pattern in %s', async(_, pattern, expected) => {
      await expect(source.operationToNormalizedCountQuery(pattern)).resolves.toBe(expected);
    });
  });

  describe('getOperationUndefs', () => {
    it('should be empty for a triple pattern', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createPattern(iriS, DF.variable('p'), iriO),
      )).toEqual([]);
    });

    it('should handle a left join', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createLeftJoin(
          AF.createPattern(iriS, DF.variable('p'), iriO),
          AF.createPattern(iriS, DF.variable('p'), iriO),
        ),
      )).toEqual([]);
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createLeftJoin(
          AF.createPattern(iriS, DF.variable('p1'), iriO),
          AF.createPattern(iriS, DF.variable('p2'), iriO),
        ),
      )).toEqual([ DF.variable('p2') ]);
    });

    it('should handle a nested left join', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createProject(
          AF.createLeftJoin(
            AF.createPattern(iriS, DF.variable('p1'), iriO),
            AF.createPattern(iriS, DF.variable('p2'), iriO),
          ),
          [],
        ),
      )).toEqual([ DF.variable('p2') ]);
    });

    it('should handle a project of variables that its input does not bind', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createProject(
          AF.createPattern(iriS, DF.variable('p'), iriO),
          [ DF.variable('p'), DF.variable('unbound') ],
        ),
      )).toEqual([ DF.variable('unbound') ]);
    });

    it('should handle a project of variables that its input does not bind inside a left join', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createLeftJoin(
          AF.createProject(
            AF.createPattern(iriS, DF.variable('p1'), iriO),
            [ DF.variable('p1'), DF.variable('unbound') ],
          ),
          AF.createPattern(iriS, DF.variable('p2'), iriO),
        ),
      )).toEqual([ DF.variable('unbound'), DF.variable('p2') ]);
    });

    it('should handle a filter that requires undefs to be bound', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createFilter(
          AF.createLeftJoin(
            AF.createPattern(iriS, DF.variable('p1'), iriO),
            AF.createJoin([
              AF.createPattern(iriS, DF.variable('p2'), iriO),
              AF.createPattern(iriS, DF.variable('p3'), iriO),
            ]),
          ),
          AF.createOperatorExpression('bound', [ AF.createTermExpression(DF.variable('p2')) ]),
        ),
      )).toEqual([ DF.variable('p3') ]);
    });

    it('should handle values with undefs', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createValues(
          [ DF.variable('v'), DF.variable('w') ],
          [
            { v: DF.namedNode('v1') },
            { v: DF.namedNode('v2'), w: DF.namedNode('w2') },
          ],
        ),
      )).toEqual([ DF.variable('w') ]);
    });

    it('should handle values without undefs', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createValues(
          [ DF.variable('v'), DF.variable('w') ],
          [
            { v: DF.namedNode('v1'), w: DF.namedNode('w1') },
            { v: DF.namedNode('v2'), w: DF.namedNode('w2') },
          ],
        ),
      )).toEqual([]);
    });

    it('should handle union without equal variables', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createUnion(
          [
            AF.createPattern(DF.variable('s'), DF.variable('p1'), iriO),
            AF.createPattern(DF.variable('s'), DF.variable('p2'), iriO),
          ],
        ),
      )).toEqual([ DF.variable('p1'), DF.variable('p2') ]);
    });

    it('should handle union with equal variables', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createUnion(
          [
            AF.createPattern(DF.variable('s'), DF.variable('p'), iriO),
            AF.createPattern(DF.variable('s'), DF.variable('p'), iriO),
          ],
        ),
      )).toEqual([]);
    });

    it('should handle union with equal variables but an inner with undefs', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createUnion(
          [
            AF.createPattern(DF.variable('p'), DF.variable('p1'), iriO),
            AF.createLeftJoin(
              AF.createPattern(iriS, DF.variable('p'), iriO),
              AF.createPattern(iriS, DF.variable('p1'), iriO),
            ),
          ],
        ),
      )).toEqual([ DF.variable('p1') ]);
    });

    it('should handle extend with a constant expression', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createExtend(
          AF.createPattern(iriS, DF.variable('p'), iriO),
          DF.variable('x'),
          AF.createTermExpression(DF.literal('constant')),
        ),
      )).toEqual([]);
    });

    it('should handle extend with an always bound input variable', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createExtend(
          AF.createPattern(iriS, DF.variable('p'), iriO),
          DF.variable('x'),
          AF.createTermExpression(DF.variable('p')),
        ),
      )).toEqual([]);
    });

    it('should handle extend with an expression that may error', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createExtend(
          AF.createPattern(iriS, DF.variable('p'), iriO),
          DF.variable('x'),
          AF.createOperatorExpression('str', [ AF.createTermExpression(DF.variable('p')) ]),
        ),
      )).toEqual([ DF.variable('x') ]);
    });

    it('should handle extend with a possibly undefined input variable', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createExtend(
          AF.createLeftJoin(
            AF.createPattern(iriS, DF.variable('p1'), iriO),
            AF.createPattern(iriS, DF.variable('p2'), iriO),
          ),
          DF.variable('x'),
          AF.createTermExpression(DF.variable('p2')),
        ),
      )).toEqual([ DF.variable('x'), DF.variable('p2') ]);
    });

    it('should handle extend in the left input of a left join', () => {
      expect(QuerySourceSparql.getOperationUndefs(
        AF.createLeftJoin(
          AF.createExtend(
            AF.createPattern(iriS, DF.variable('p1'), iriO),
            DF.variable('x'),
            AF.createOperatorExpression('str', [ AF.createTermExpression(DF.variable('p1')) ]),
          ),
          AF.createPattern(iriS, DF.variable('p2'), iriO),
        ),
      )).toEqual([ DF.variable('x'), DF.variable('p2') ]);
    });
  });

  describe('estimateOperationCardinality', () => {
    const operation = AF.createPattern(DF.variable('s'), DF.variable('p'), DF.variable('o'));

    it('should return existing estimate from cache when available', async() => {
      const key = await source.operationToNormalizedCountQuery(operation);
      const cardinality: QueryResultCardinality = {
        type: 'estimate',
        value: 987654,
        dataset: url,
      };
      (<Map<string, QueryResultCardinality>>(<any>source).cache).set(key, cardinality);
      await expect(source.estimateOperationCardinality(operation)).resolves.toEqual(cardinality);
    });

    it('should return infinity without dataset metadata available', async() => {
      await expect(source.estimateOperationCardinality(operation)).resolves.toEqual({
        type: 'estimate',
        value: Number.POSITIVE_INFINITY,
        dataset: url,
      });
    });

    it('should return cardinality from default graph dataset if available', async() => {
      const defaultGraphUri = 'ex:defaultDataset';
      const defaultGraphCardinality: QueryResultCardinality = {
        type: 'estimate',
        value: 123,
        dataset: defaultGraphUri,
      };
      const defaultGraph: IDataset = {
        uri: defaultGraphUri,
        source: url,
        getCardinality: jest.fn().mockReturnValue(defaultGraphCardinality),
      };
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        { defaultGraph: defaultGraphUri, datasets: [ defaultGraph ]},
      );
      expect(defaultGraph.getCardinality).not.toHaveBeenCalled();
      await expect(source.estimateOperationCardinality(operation)).resolves.toEqual({
        type: 'estimate',
        value: 123,
        dataset: url,
      });
      expect(defaultGraph.getCardinality).toHaveBeenCalledTimes(1);
    });

    it('should return exact 0 with default graph defined but not available', async() => {
      const defaultGraphUri = 'ex:defaultDataset';
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        { defaultGraph: defaultGraphUri, datasets: []},
      );
      await expect(source.estimateOperationCardinality(operation)).resolves.toEqual({
        type: 'exact',
        value: 0,
        dataset: url,
      });
    });

    it('should return exact sum for union default graph over exact cardinalities', async() => {
      const graphs: IDataset[] = [
        {
          uri: 'ex:g1',
          source: url,
          getCardinality: jest.fn().mockReturnValue({ type: 'exact', value: 1, dataset: 'ex:g1' }),
        },
        {
          uri: 'ex:g2',
          source: url,
          getCardinality: jest.fn().mockReturnValue({ type: 'exact', value: 2, dataset: 'ex:g2' }),
        },
      ];
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        { unionDefaultGraph: true, datasets: graphs },
      );
      expect(graphs[0].getCardinality).not.toHaveBeenCalled();
      expect(graphs[1].getCardinality).not.toHaveBeenCalled();
      await expect(source.estimateOperationCardinality(operation)).resolves.toEqual({
        type: 'exact',
        value: 3,
        dataset: url,
      });
      expect(graphs[0].getCardinality).toHaveBeenCalledTimes(1);
      expect(graphs[1].getCardinality).toHaveBeenCalledTimes(1);
    });

    it('should return estimate sum for union default graph over mixed cardinality estimates', async() => {
      const graphs: IDataset[] = [
        {
          uri: 'ex:g1',
          source: url,
          getCardinality: jest.fn().mockReturnValue({ type: 'exact', value: 2, dataset: 'ex:g1' }),
        },
        {
          uri: 'ex:g2',
          source: url,
          getCardinality: jest.fn().mockReturnValue({ type: 'estimate', value: 3, dataset: 'ex:g2' }),
        },
      ];
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10,
        true,
        true,
        0,
        false,

        { unionDefaultGraph: true, datasets: graphs },
      );
      expect(graphs[0].getCardinality).not.toHaveBeenCalled();
      expect(graphs[1].getCardinality).not.toHaveBeenCalled();
      await expect(source.estimateOperationCardinality(operation)).resolves.toEqual({
        type: 'estimate',
        value: 5,
        dataset: url,
      });
      expect(graphs[0].getCardinality).toHaveBeenCalledTimes(1);
      expect(graphs[1].getCardinality).toHaveBeenCalledTimes(1);
    });

    it('should shortcut to estimate 1 when operation uses property features', async() => {
      jest.spyOn(source, 'operationUsesPropertyFeatures').mockReturnValue(true);
      jest.spyOn(source, 'operationToNormalizedCountQuery');
      await expect(source.estimateOperationCardinality(AF.createNop())).resolves.toEqual({
        type: 'estimate',
        value: 1,
        dataset: url,
      });
      expect(source.operationToNormalizedCountQuery).not.toHaveBeenCalled();
      expect(source.operationUsesPropertyFeatures).toHaveBeenCalledTimes(1);
    });
  });

  describe('operationUsesPropertyFeatures', () => {
    const propertyFeature = DF.namedNode('ex:propertyFeature');

    it('should shortcut to false if source has no property features defined', () => {
      expect(source.operationUsesPropertyFeatures(AF.createNop())).toBeFalsy();
    });

    it('should return false if source and query do not share property features', () => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10000,
        true,
        true,
        0,
        false,

        { propertyFeatures: [ propertyFeature.value ]},
      );
      const operation = AF.createPattern(DF.variable('s'), DF.namedNode('ex:p'), DF.variable('o'));
      expect(source.operationUsesPropertyFeatures(operation)).toBeFalsy();
    });

    it('should return true if source and query share property features', () => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10000,
        true,
        true,
        0,
        false,

        { propertyFeatures: [ propertyFeature.value ]},
      );
      const operation = AF.createPattern(DF.variable('s'), propertyFeature, DF.variable('o'));
      expect(source.operationUsesPropertyFeatures(operation)).toBeTruthy();
    });

    it('should return true if source and query share property features in property path links', () => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10000,
        true,
        true,
        0,
        false,

        { propertyFeatures: [ propertyFeature.value ]},
      );
      const operation = AF.createPath(DF.variable('s'), AF.createLink(propertyFeature), DF.variable('params'));
      expect(source.operationUsesPropertyFeatures(operation)).toBeTruthy();
    });

    it('should return false if source and query do not share property features in property path links', () => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10000,
        true,
        true,
        0,
        false,

        { propertyFeatures: [ propertyFeature.value ]},
      );
      const operation = AF.createPath(DF.variable('s'), AF.createLink(DF.namedNode('.ex:p')), DF.variable('params'));
      expect(source.operationUsesPropertyFeatures(operation)).toBeFalsy();
    });

    it('should return true if source and query share property features in property path nps', () => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10000,
        true,
        true,
        0,
        false,

        { propertyFeatures: [ propertyFeature.value ]},
      );
      const operation = AF.createPath(DF.variable('s'), AF.createNps([ propertyFeature ]), DF.variable('params'));
      expect(source.operationUsesPropertyFeatures(operation)).toBeTruthy();
    });

    it('should return false if source and query do not share property features in property path nps', () => {
      source = new QuerySourceSparql(
        url,
        url,
        ctx,
        mediatorHttp,
        mediatorQuerySerialize,
        'values',
        DF,
        AF,
        BF,
        false,
        64,
        10000,
        true,
        true,
        0,
        false,

        { propertyFeatures: [ propertyFeature.value ]},
      );
      const operation = AF.createPath(DF.variable('s'), AF.createNps([ DF.namedNode('ex:p') ]), DF.variable('params'));
      expect(source.operationUsesPropertyFeatures(operation)).toBeFalsy();
    });
  });
});
