import type { IActionHttpInvalidate } from '@comunica/bus-http-invalidate';
import { ActorQuerySourceIdentifyHypermedia } from '@comunica/bus-query-source-identify-hypermedia';
import { KeysInitQuery, KeysQueryOperation } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import type { IActionContext } from '@comunica/types';
import { DataFactory } from 'rdf-data-factory';
import { ActorQuerySourceIdentifyHypermediaSparql } from '../lib/ActorQuerySourceIdentifyHypermediaSparql';
import { QuerySourceSparql } from '../lib/QuerySourceSparql';
import '@comunica/utils-jest';

const mediatorMergeBindingsContext: any = {
  mediate: () => ({}),
};
const mediatorQuerySerialize: any = {
  mediate: () => ({}),
};

const DF = new DataFactory();

const invalidateListeners: ((action: IActionHttpInvalidate) => void)[] = [];
const httpInvalidator: any = {
  addInvalidateListener: (listener: (action: IActionHttpInvalidate) => void) => invalidateListeners.push(listener),
};

describe('ActorQuerySourceIdentifyHypermediaSparql', () => {
  let bus: any;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    context = new ActionContext({ [KeysInitQuery.dataFactory.name]: DF });
  });

  describe('The ActorQuerySourceIdentifyHypermediaSparql module', () => {
    it('should be a function', () => {
      expect(ActorQuerySourceIdentifyHypermediaSparql).toBeInstanceOf(Function);
    });

    it('should be a ActorQuerySourceIdentifyHypermediaSparql constructor', () => {
      expect(new (<any> ActorQuerySourceIdentifyHypermediaSparql)({ name: 'actor', bus, httpInvalidator }))
        .toBeInstanceOf(ActorQuerySourceIdentifyHypermediaSparql);
      expect(new (<any> ActorQuerySourceIdentifyHypermediaSparql)({ name: 'actor', bus, httpInvalidator }))
        .toBeInstanceOf(ActorQuerySourceIdentifyHypermedia);
    });

    it('should not be able to create new ActorQuerySourceIdentifyHypermediaSparql objects without \'new\'', () => {
      expect(() => {
        (<any> ActorQuerySourceIdentifyHypermediaSparql)();
      }).toThrow(TypeError);
    });

    it('should be constructable with the arguments of engines that were compiled before 5.6.0', async() => {
      const actor = new ActorQuerySourceIdentifyHypermediaSparql({
        name: 'actor',
        bus,
        mediatorHttp: <any> 'mediator',
        checkUrlSuffix: true,
        forceHttpGet: false,
        cacheSize: 1_024,
        mediatorMergeBindingsContext,
        mediatorQuerySerialize,
        bindMethod: 'values',
        countTimeout: 3_000,
        cardinalityCountQueries: true,
        cardinalityEstimateConstruction: false,
        forceGetIfUrlLengthBelow: 600,
        sparqlServerSoftwarePatterns: [ 'Virtuoso', 'Fuseki' ],
      });
      expect(actor.httpInvalidator).toBeUndefined();
      expect(actor.countAvoidDuration).toBe(3_600_000);
      expect(actor.resultPageMultiple).toBe(1000);

      jest.spyOn(<any> actor, 'logWarn').mockImplementation(() => {
        // Do nothing
      });
      const output = await actor.run({ url: 'URL', metadata: {}, quads: <any> null, context });
      (<any> output.source).countAvoidance.activate(true);
      expect((<any> output.source).countAvoidance.isActive(true)).toBe(true);
      expect((<any> output.source).resultPageMultiple).toBe(1000);
      jest.restoreAllMocks();
    });
  });

  describe('An ActorQuerySourceIdentifyHypermediaSparql instance', () => {
    let actor: ActorQuerySourceIdentifyHypermediaSparql;

    beforeEach(() => {
      actor = new ActorQuerySourceIdentifyHypermediaSparql({
        name: 'actor',
        bus,
        httpInvalidator,
        mediatorHttp: <any> 'mediator',
        checkUrlSuffix: true,
        forceHttpGet: false,
        cacheSize: 1_024,
        mediatorMergeBindingsContext,
        mediatorQuerySerialize,
        bindMethod: 'values',
        countTimeout: 3_000,
        cardinalityCountQueries: true,
        cardinalityEstimateConstruction: false,
        forceGetIfUrlLengthBelow: 600,
        countAvoidDuration: 1_000,
        resultPageMultiple: 1000,
        sparqlServerSoftwarePatterns: [ 'Virtuoso', 'Fuseki' ],
      });
    });

    describe('#test', () => {
      it('should test with a forced sparql source type', async() => {
        await expect(actor.test({
          url: 'URL',
          metadata: {},
          quads: <any> null,
          forceSourceType: 'sparql',
          context,
        })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should not test with a forced unknown source type', async() => {
        await expect(actor.test({
          url: 'URL',
          metadata: {},
          quads: <any> null,
          forceSourceType: 'unknown',
          context,
        }))
          .resolves.toFailTest('Actor actor is not able to handle source type unknown.');
      });

      it('should test with a sparql service metadata', async() => {
        await expect(actor.test({
          url: 'URL',
          metadata: { sparqlService: 'SERVICE' },
          quads: <any> null,
          context,
        })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should not test without a sparql service metadata', async() => {
        await expect(actor.test({ url: 'URL', metadata: {}, quads: <any> null, context })).resolves
          .toFailTest('Actor actor could not detect a SPARQL service description or URL ending on /sparql.');
      });

      it('should test with an URL ending with /sparql', async() => {
        await expect(actor.test({ url: 'URL/sparql', metadata: {}, quads: <any> null, context })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should test with an URL ending with /sparql/', async() => {
        await expect(actor.test({ url: 'URL/sparql/', metadata: {}, quads: <any> null, context })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should not test with an URL ending with /sparql if checkUrlSuffix is false', async() => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({
          name: 'actor',
          bus,
          httpInvalidator,
          mediatorHttp: <any>'mediator',
          checkUrlSuffix: false,
          forceHttpGet: false,
          bindMethod: 'values',
          countTimeout: 3_000,
          mediatorMergeBindingsContext,
          mediatorQuerySerialize,
          cardinalityCountQueries: true,
          cardinalityEstimateConstruction: false,
          cacheSize: 0,
          forceGetIfUrlLengthBelow: 0,
          countAvoidDuration: 1_000,
          resultPageMultiple: 1000,
        });
        await expect(actor.test({ url: 'URL/sparql', metadata: {}, quads: <any> null, context })).resolves
          .toFailTest('Actor actor could not detect a SPARQL service description or URL ending on /sparql.');
      });

      it('should not test with an URL ending with /sparql if the type is forced to something else', async() => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({
          name: 'actor',
          bus,
          httpInvalidator,
          mediatorHttp: <any>'mediator',
          checkUrlSuffix: false,
          forceHttpGet: false,
          bindMethod: 'values',
          countTimeout: 3_000,
          mediatorMergeBindingsContext,
          mediatorQuerySerialize,
          cardinalityCountQueries: true,
          cardinalityEstimateConstruction: false,
          cacheSize: 0,
          forceGetIfUrlLengthBelow: 0,
          countAvoidDuration: 1_000,
          resultPageMultiple: 1000,
        });
        await expect(actor
          .test({ url: 'URL/sparql', metadata: {}, quads: <any> null, forceSourceType: 'file', context }))
          .resolves.toFailTest('Actor actor is not able to handle source type file.');
      });
      it('should test with a forced sparql source type via actor parameter', async() => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({
          name: 'actor',
          bus,
          httpInvalidator,
          mediatorHttp: <any>'mediator',
          checkUrlSuffix: false,
          forceHttpGet: false,
          forceSourceType: true,
          bindMethod: 'values',
          countTimeout: 3_000,
          mediatorMergeBindingsContext,
          mediatorQuerySerialize,
          cardinalityCountQueries: true,
          cardinalityEstimateConstruction: false,
          cacheSize: 0,
          forceGetIfUrlLengthBelow: 0,
          countAvoidDuration: 1_000,
          resultPageMultiple: 1000,
        });
        await expect(actor.test({
          url: 'URL',
          metadata: {},
          quads: <any> null,
          context,
        })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should not test without a forced sparql source type via actor parameter', async() => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({
          name: 'actor',
          bus,
          httpInvalidator,
          mediatorHttp: <any>'mediator',
          checkUrlSuffix: false,
          forceHttpGet: false,
          bindMethod: 'values',
          countTimeout: 3_000,
          mediatorMergeBindingsContext,
          mediatorQuerySerialize,
          cardinalityCountQueries: true,
          cardinalityEstimateConstruction: false,
          cacheSize: 0,
          forceGetIfUrlLengthBelow: 0,
          countAvoidDuration: 1_000,
          resultPageMultiple: 1000,
        });
        await expect(actor.test({
          url: 'URL',
          metadata: {},
          quads: <any> null,
          context,
        })).resolves
          .toFailTest('Actor actor could not detect a SPARQL service description or URL ending on /sparql.');
      });

      it('should test with a valid server software header via configured patterns', async() => {
        await expect(actor.test({
          url: 'URL',
          metadata: { serverSoftware: 'Virtuoso/08.03.3332' },
          quads: <any> null,
          context,
        })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should test with a valid server software header at end of string via configured patterns', async() => {
        await expect(actor.test({
          url: 'URL',
          metadata: { serverSoftware: 'Caddy, Fuseki' },
          quads: <any> null,
          context,
        })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should not test with an invalid server software header via configured patterns', async() => {
        await expect(actor.test({
          url: 'URL',
          metadata: { serverSoftware: 'Apache' },
          quads: <any> null,
          context,
        })).resolves
          .toFailTest('Actor actor could not detect a SPARQL service description or URL ending on /sparql.');
      });

      it('should test with a valid server software header via custom patterns', async() => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({
          name: 'actor',
          bus,
          httpInvalidator,
          mediatorHttp: <any>'mediator',
          checkUrlSuffix: false,
          forceHttpGet: false,
          bindMethod: 'values',
          countTimeout: 3_000,
          mediatorMergeBindingsContext,
          mediatorQuerySerialize,
          cardinalityCountQueries: true,
          cardinalityEstimateConstruction: false,
          cacheSize: 0,
          forceGetIfUrlLengthBelow: 0,
          countAvoidDuration: 1_000,
          resultPageMultiple: 1000,
          sparqlServerSoftwarePatterns: [ 'Custom' ],
        });
        await expect(actor.test({
          url: 'URL',
          metadata: { serverSoftware: 'Custom/1.0.0' },
          quads: <any> null,
          context,
        })).resolves
          .toPassTest({ filterFactor: 1 });
      });

      it('should not test with a server software header if no patterns are provided', async() => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({
          name: 'actor',
          bus,
          httpInvalidator,
          mediatorHttp: <any>'mediator',
          checkUrlSuffix: false,
          forceHttpGet: false,
          bindMethod: 'values',
          countTimeout: 3_000,
          mediatorMergeBindingsContext,
          mediatorQuerySerialize,
          cardinalityCountQueries: true,
          cardinalityEstimateConstruction: false,
          cacheSize: 0,
          forceGetIfUrlLengthBelow: 0,
          countAvoidDuration: 1_000,
          resultPageMultiple: 1000,
        });
        await expect(actor.test({
          url: 'URL',
          metadata: { serverSoftware: 'Virtuoso/08.03.3332' },
          quads: <any> null,
          context,
        })).resolves
          .toFailTest('Actor actor could not detect a SPARQL service description or URL ending on /sparql.');
      });
    });

    describe('createCountAvoidance', () => {
      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('should be undefined if disabled', () => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({ ...(<any> actor), countAvoidDuration: 0 });
        expect(actor.createCountAvoidance('URL', context)).toBeUndefined();
      });

      it('should be active for the duration after its activation for patterns', () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(10_000);
        const countAvoidance = actor.createCountAvoidance('URL', context)!;
        expect(countAvoidance.isActive(true)).toBe(false);
        expect(countAvoidance.isActive(false)).toBe(false);
        countAvoidance.activate(true);
        expect(countAvoidance.isActive(true)).toBe(true);
        expect(countAvoidance.isActive(false)).toBe(true);
        now.mockReturnValue(10_999);
        expect(countAvoidance.isActive(true)).toBe(true);
        expect(countAvoidance.isActive(false)).toBe(true);
        now.mockReturnValue(11_000);
        expect(countAvoidance.isActive(true)).toBe(false);
        expect(countAvoidance.isActive(false)).toBe(false);
      });

      it('should only be active for other operations after its activation for other operations', () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(10_000);
        const countAvoidance = actor.createCountAvoidance('URL', context)!;
        countAvoidance.activate(false);
        expect(countAvoidance.isActive(true)).toBe(false);
        expect(countAvoidance.isActive(false)).toBe(true);
        now.mockReturnValue(10_500);
        countAvoidance.activate(true);
        now.mockReturnValue(11_200);
        expect(countAvoidance.isActive(true)).toBe(true);
        expect(countAvoidance.isActive(false)).toBe(true);
        now.mockReturnValue(11_500);
        expect(countAvoidance.isActive(true)).toBe(false);
        expect(countAvoidance.isActive(false)).toBe(false);
      });

      it('should be shared by the sources of an endpoint', () => {
        actor.createCountAvoidance('URL', context)!.activate(true);
        expect(actor.createCountAvoidance('URL', context)!.isActive(true)).toBe(true);
        expect(actor.createCountAvoidance('OTHER', context)!.isActive(true)).toBe(false);
      });

      it('should be reset for an endpoint when its HTTP cache is invalidated', () => {
        actor.createCountAvoidance('URL', context)!.activate(true);
        actor.createCountAvoidance('OTHER', context)!.activate(false);
        invalidateListeners.at(-1)!({ url: 'URL', context });
        expect(actor.createCountAvoidance('URL', context)!.isActive(true)).toBe(false);
        expect(actor.createCountAvoidance('OTHER', context)!.isActive(false)).toBe(true);
      });

      it('should be reset for all endpoints when the whole HTTP cache is invalidated', () => {
        actor.createCountAvoidance('URL', context)!.activate(true);
        actor.createCountAvoidance('OTHER', context)!.activate(false);
        invalidateListeners.at(-1)!({ context });
        expect(actor.createCountAvoidance('URL', context)!.isActive(true)).toBe(false);
        expect(actor.createCountAvoidance('OTHER', context)!.isActive(false)).toBe(false);
      });

      it('should log a warning when it becomes active', () => {
        const logWarn = jest.spyOn(<any> actor, 'logWarn').mockImplementation(() => {
          // Do nothing
        });
        const countAvoidance = actor.createCountAvoidance('URL', context)!;
        countAvoidance.activate(false);
        countAvoidance.activate(false);
        countAvoidance.activate(true);
        countAvoidance.activate(true);
        expect(logWarn).toHaveBeenCalledTimes(2);
        expect(logWarn).toHaveBeenNthCalledWith(1, context, 'Not sending COUNT queries over operations other than ' +
          'patterns to URL for 1000 ms, as one failed or took longer than 3000 ms');
        expect(logWarn).toHaveBeenNthCalledWith(2, context, 'Not sending COUNT queries over patterns to URL ' +
          'for 1000 ms, as one failed or took longer than 3000 ms');
      });
    });

    describe('#run', () => {
      it('should return sources that share the COUNT avoidance of their endpoint', async() => {
        const output1 = await actor.run({ url: 'URL', metadata: {}, quads: <any> null, context });
        const output2 = await actor.run({ url: 'URL', metadata: {}, quads: <any> null, context });
        (<any> output1.source).countAvoidance.activate(true);
        expect((<any> output2.source).countAvoidance.isActive(true)).toBe(true);
      });

      it('should return a source', async() => {
        const output = await actor
          .run({ url: 'URL', metadata: { sparqlService: 'SERVICE' }, quads: <any> null, context });
        expect(output.source).toBeInstanceOf(QuerySourceSparql);
        expect((<any> output.source).url).toBe('SERVICE');
        expect((<any> output.source).endpointFetcher.sparqlJsonParser.parseUnsupportedVersions).toBe(false);
        expect((<any> output.source).endpointFetcher.sparqlXmlParser.parseUnsupportedVersions).toBe(false);
        expect((<any> output.source).resultPageMultiple).toBe(1000);
      });

      it('should not disable COUNT queries when identified in a query with a single source', async() => {
        const output = await actor.run({
          url: 'URL',
          metadata: { sparqlService: 'SERVICE' },
          quads: <any> null,
          context: context.set(KeysQueryOperation.querySources, [ <any> {} ]),
        });
        expect((<any> output.source).cardinalityCountQueries).toBe(true);
      });

      it('should pass parseUnsupportedVersions to the parsers', async() => {
        const output = await actor.run({
          url: 'URL',
          metadata: { sparqlService: 'SERVICE' },
          quads: <any> null,
          context: context.set(KeysInitQuery.parseUnsupportedVersions, true),
        });
        expect(output.source).toBeInstanceOf(QuerySourceSparql);
        expect((<any> output.source).endpointFetcher.sparqlJsonParser.parseUnsupportedVersions).toBe(true);
        expect((<any> output.source).endpointFetcher.sparqlXmlParser.parseUnsupportedVersions).toBe(true);
      });

      it('should return a source when no sparqlService was defined in metadata', async() => {
        const output = await actor
          .run({ url: 'URL', metadata: {}, quads: <any> null, forceSourceType: 'sparql', context });
        expect(output.source).toBeInstanceOf(QuerySourceSparql);
        expect((<any> output.source).url).toBe('URL');
      });

      it('should return a source when no sparqlService was defined in metadata without forcing', async() => {
        const output = await actor
          .run({ url: 'URL', metadata: {}, quads: <any> null, context });
        expect(output.source).toBeInstanceOf(QuerySourceSparql);
        expect((<any> output.source).url).toBe('URL');
      });

      it('should keep the original URL of a forced source after a redirect', async() => {
        const output = await actor.run({
          url: 'REDIRECTED_URL',
          originalUrl: 'ORIGINAL_URL',
          metadata: {},
          quads: <any> null,
          forceSourceType: 'sparql',
          context,
        });
        expect((<any> output.source).url).toBe('ORIGINAL_URL');
        expect((<any> output.source).urlBackup).toBe('REDIRECTED_URL');
      });

      it('should keep the original URL of a forced source after a redirect, even with a sparqlService', async() => {
        const output = await actor.run({
          url: 'REDIRECTED_URL',
          originalUrl: 'ORIGINAL_URL',
          metadata: { sparqlService: 'SERVICE' },
          quads: <any> null,
          forceSourceType: 'sparql',
          context,
        });
        expect((<any> output.source).url).toBe('ORIGINAL_URL');
      });

      it('should keep the original URL of a source forced via actor parameter after a redirect', async() => {
        actor = new ActorQuerySourceIdentifyHypermediaSparql({
          name: 'actor',
          bus,
          httpInvalidator,
          mediatorHttp: <any> 'mediator',
          checkUrlSuffix: true,
          forceHttpGet: false,
          forceSourceType: true,
          bindMethod: 'values',
          countTimeout: 3_000,
          mediatorMergeBindingsContext,
          mediatorQuerySerialize,
          cardinalityCountQueries: true,
          cardinalityEstimateConstruction: false,
          cacheSize: 1_024,
          forceGetIfUrlLengthBelow: 0,
          countAvoidDuration: 1_000,
          resultPageMultiple: 1000,
        });
        const output = await actor.run({
          url: 'REDIRECTED_URL',
          originalUrl: 'ORIGINAL_URL',
          metadata: {},
          quads: <any> null,
          context,
        });
        expect((<any> output.source).url).toBe('ORIGINAL_URL');
      });

      it('should use the service description and dereferenced URL of a non-forced source after a redirect', async() => {
        const outputService = await actor.run({
          url: 'REDIRECTED_URL',
          originalUrl: 'ORIGINAL_URL',
          metadata: { sparqlService: 'SERVICE' },
          quads: <any> null,
          context,
        });
        expect((<any> outputService.source).url).toBe('SERVICE');
        const outputNoService = await actor.run({
          url: 'REDIRECTED_URL',
          originalUrl: 'ORIGINAL_URL',
          metadata: {},
          quads: <any> null,
          context,
        });
        expect((<any> outputNoService.source).url).toBe('REDIRECTED_URL');
      });

      it('should return a source with the correct cache size', async() => {
        const output = await actor
          .run({ url: 'URL', metadata: { sparqlService: 'SERVICE' }, quads: <any> null, context });
        expect((<any> output.source).cache.max).toBe(1_024);
      });
    });
  });
});
