import { Readable } from 'node:stream';
import { ActorDereference } from '@comunica/bus-dereference';
import { KeysCore, KeysInitQuery } from '@comunica/context-entries';
import { ActionContext, Bus } from '@comunica/core';
import { LoggerVoid } from '@comunica/logger-void';
import { MediatorRace } from '@comunica/mediator-race';
import type { IActionContext, ICachePolicy } from '@comunica/types';
import arrayifyStream from 'arrayify-stream';
import { ActorDereferenceHttp } from '../lib/ActorDereferenceHttp';
import { DereferenceCachePolicyHttpWrapper } from '../lib/DereferenceCachePolicyHttpWrapper';
import '@comunica/utils-jest';

describe('ActorDereferenceHttp', () => {
  let bus: any;
  let mediatorHttp: any;
  let mediaMappings: any;
  let context: IActionContext;

  beforeEach(() => {
    bus = new Bus({ name: 'bus' });
    mediatorHttp = new MediatorRace({ name: 'mediator-http', bus: new Bus({ name: 'bus-http' }) });
    mediaMappings = {
      x: 'y',
    };
    context = new ActionContext();
  });

  describe('The ActorDereferenceHttp module', () => {
    it('should be a function', () => {
      expect(ActorDereferenceHttp).toBeInstanceOf(Function);
    });

    it('should be a ActorDereferenceHttp constructor', () => {
      expect(new ActorDereferenceHttp(<any> { name: 'actor', bus, mediatorHttp }))
        .toBeInstanceOf(ActorDereferenceHttp);
      expect(new ActorDereferenceHttp(<any> { name: 'actor', bus, mediatorHttp }))
        .toBeInstanceOf(ActorDereference);
    });

    it('should be a ActorDereferenceHttp when media mappings are provided', () => {
      expect(new ActorDereferenceHttp(<any> { name: 'actor', bus, mediatorHttp, mediaMappings }))
        .toBeInstanceOf(ActorDereferenceHttp);
      expect(new ActorDereferenceHttp(<any> { name: 'actor', bus, mediatorHttp, mediaMappings }))
        .toBeInstanceOf(ActorDereference);
    });

    it('should not be able to create new ActorDereferenceHttp objects without \'new\'', () => {
      expect(() => {
        (<any> ActorDereferenceHttp)();
      }).toThrow(`Class constructor ActorDereferenceHttp cannot be invoked without 'new'`);
    });
  });

  describe('An ActorDereferenceHttp instance', () => {
    let actor: ActorDereferenceHttp;

    beforeEach(() => {
      mediatorHttp.mediate = (action: any) => {
        if (action.context.hasRaw('httpReject')) {
          return Promise.reject(new Error('Http reject error'));
        }
        if (action.input.includes('error')) {
          const body = new Readable();
          body._read = () => {
            body.emit('error', new Error('Body stream error'));
          };
          return {
            body,
            headers: new Headers(),
            status: 200,
            url: action.input,
          };
        }
        if (action.input.includes('aborted')) {
          const abortError = new Error('Aborted');
          abortError.name = 'AbortError';
          return Promise.reject(abortError);
        }

        const status: number = action.input.startsWith('https://www.google.com/') ? 200 : 400;
        const extension = action.input.lastIndexOf('.') > action.input.lastIndexOf('/');
        let url = 'https://www.google.com/index.html';
        if (extension) {
          url = action.input === 'https://www.google.com/rel.txt' ? 'relative' : action.input;
        }
        if (action.init.method) {
          url = `https://www.google.com/${action.init.method}.html`;
        }
        if (action.init.headers.has('SomeKey')) {
          url = `https://www.google.com/${action.init.headers.get('SomeKey')}.html`;
        }
        const headers = new Headers();
        if (!extension) {
          headers.set('content-type', 'a; charset=utf-8');
        }
        if (action.input.includes('emptycontenttype')) {
          headers.set('content-type', '');
        }
        if (action.input.includes('plaincontenttype')) {
          headers.set('content-type', 'text/plain');
        }
        if (action.input.includes('octetcontenttype')) {
          headers.set('content-type', 'application/octet-stream');
        }
        if (action.input.includes('missingcontenttype')) {
          headers.delete('content-type');
        }
        const dummyBodyStream = Readable.from([ 'DUMMY BODY' ]);
        let body = action.input === 'https://www.google.com/noweb' ?
          require('readable-stream-node-to-web')(dummyBodyStream) :
          dummyBodyStream;
        // eslint-disable-next-line jest/prefer-spy-on
        body.cancel = jest.fn();
        if (action.input.includes('nobody')) {
          body = undefined;
        }
        let cachePolicy: ICachePolicy<Request> | undefined;
        if (action.input.includes('cachepolicy')) {
          cachePolicy = <any> 'http-cache-policy';
        }
        return {
          body,
          headers,
          status,
          url,
          cachePolicy,
        };
      };
      actor = new ActorDereferenceHttp({
        bus,
        maxAcceptHeaderLength: 127,
        maxAcceptHeaderLengthBrowser: 127,
        mediatorHttp,
        name: 'actor',
      });
    });

    it('should test on https', async() => {
      await expect(actor.test({ url: 'https://www.google.com/', context })).resolves.toPassTestVoid();
    });

    it('should test on http', async() => {
      await expect(actor.test({ url: 'http://www.google.com/', context })).resolves.toPassTestVoid();
    });

    it('should not test on ftp', async() => {
      await expect(actor.test({ url: 'ftp://www.google.com/', context })).resolves
        .toFailTest(`Cannot retrieve ftp://www.google.com/ because it is not an HTTP(S) URL.`);
    });

    it('should run with a web stream', async() => {
      const headers = new Headers({
        'content-type': 'a; charset=utf-8',
      });
      const output = await actor.run({ url: 'https://www.google.com/', context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.exists).toBe(true);
      expect(output.headers).toEqual(headers);
      // Expect(await arrayifyStream(output.quads)).toEqual([]);
    });

    it('should run with a web stream with a known extension', async() => {
      const headers = new Headers({});
      const output = await actor.run({ url: 'https://www.google.com/abc.x', context });
      expect(output.url).toBe('https://www.google.com/abc.x');
      expect(output.headers).toEqual(headers);
      // Expect(await arrayifyStream(output.quads)).toEqual([]);
    });

    it('should run with an empty content type', async() => {
      const headers = new Headers({
        'content-type': '',
      });
      const output = await actor.run({ url: 'https://www.google.com/emptycontenttype', context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.headers).toEqual(headers);
      expect(output.mediaType).toBe('');
    });

    it('should run with an text/plain content type', async() => {
      const output = await actor.run({ url: 'https://www.google.com/plaincontenttype', context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.headers).toEqual(new Headers({ 'content-type': 'text/plain' }));
      expect(output.mediaType).toBeUndefined();
    });

    it('should run with an application/octet-stream content type', async() => {
      const output = await actor.run({ url: 'https://www.google.com/octetcontenttype', context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.headers).toEqual(new Headers({ 'content-type': 'application/octet-stream' }));
      expect(output.mediaType).toBeUndefined();
    });

    it('should run with an empty content type and default to given content type', async() => {
      const headers = new Headers({
        'content-type': '',
      });
      const output = await actor.run({ url: 'https://www.google.com/emptycontenttype', context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.headers).toEqual(headers);
    });

    it('should run with a missing content type', async() => {
      const headers = new Headers({});
      const output = await actor.run({ url: 'https://www.google.com/missingcontenttype', context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.headers).toEqual(headers);
    });

    it('should run with a web stream with another known extension', async() => {
      const headers = new Headers({});
      const output = await actor.run({ url: 'https://www.google.com/abc.y', context });
      expect(output.url).toBe('https://www.google.com/abc.y');
      expect(output.headers).toEqual(headers);
    });

    it('should run with a web stream with a relative response URL', async() => {
      const headers = new Headers({});
      const output = await actor.run({ url: 'https://www.google.com/rel.txt', context });
      expect(output.url).toBe('https://www.google.com/relative');
      expect(output.headers).toEqual(headers);
    });

    it('should run with a Node.JS stream', async() => {
      const headers = new Headers({
        'content-type': 'a; charset=utf-8',
      });
      const output = await actor.run({ url: 'https://www.google.com/noweb', context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.headers).toEqual(headers);
    });

    it('should destroy a Node.JS response body when its data is closed', async() => {
      const output = await actor.run({ url: 'https://www.google.com/', context });
      await output.data.close!();
      expect((<Readable> output.data).destroyed).toBe(true);
    });

    it('should not fail closing a Node.JS response body without destroy', async() => {
      const body: any = Readable.from([ 'DUMMY BODY' ]);
      body.destroy = undefined;
      mediatorHttp.mediate = async() => ({ body, headers: new Headers(), status: 200, url: 'https://www.google.com/' });
      const output = await actor.run({ url: 'https://www.google.com/', context });
      expect(() => output.data.close!()).not.toThrow();
    });

    it('should cancel a web response body when its data is closed', async() => {
      const cancel = jest.fn();
      const body = new ReadableStream({ cancel });
      mediatorHttp.mediate = async() => ({ body, headers: new Headers(), status: 200, url: 'https://www.google.com/' });
      const output = await actor.run({ url: 'https://www.google.com/', context });
      await output.data.close!();
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    it('should return empty data for a response without a body', async() => {
      const output = await actor.run({ url: 'https://www.google.com/nobody', context });
      expect(output.exists).toBe(true);
      await expect(arrayifyStream(output.data)).resolves.toEqual([]);
    });

    it('should not run on a 404', async() => {
      await expect(actor.run({ url: 'https://www.nogoogle.com/notfound', context })).rejects
        .toThrow(new Error('Could not retrieve https://www.nogoogle.com/notfound (HTTP status 400):\nDUMMY BODY'));
    });

    it('should not run on a 404 without a body', async() => {
      await expect(actor.run({ url: 'https://www.nogoogle.com/nobody', context })).rejects
        .toThrow(new Error('Could not retrieve https://www.nogoogle.com/nobody (HTTP status 400):\nempty response'));
    });

    it('should run on a 404 when acceptErrors is true', async() => {
      const output = await actor.run({ url: 'https://www.nogoogle.com/notfound', acceptErrors: true, context });
      expect(output.url).toBe('https://www.google.com/index.html');
      expect(output.exists).toBe(false);
    });

    it('should run on a 404 in lenient mode', async() => {
      context = new ActionContext({ [KeysInitQuery.lenient.name]: true });
      const spy = jest.spyOn(actor, <any> 'logWarn');
      const output = await actor.run({ url: 'https://www.nogoogle.com/notfound', context });
      expect(output.url).toBe('https://www.nogoogle.com/notfound');
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should run and not log on an abort error', async() => {
      context = new ActionContext({ [KeysInitQuery.lenient.name]: true });
      const spy = jest.spyOn(actor, <any> 'logWarn');
      const output = await actor.run({ url: 'https://www.nogoogle.com/aborted', context });
      expect(output.url).toBe('https://www.nogoogle.com/aborted');
      expect(spy).not.toHaveBeenCalledWith();
    });

    it('should run with another method', async() => {
      const headers = new Headers({
        'content-type': 'a; charset=utf-8',
      });
      const output = await actor.run({ url: 'https://www.google.com/', method: 'PUT', context });
      expect(output.url).toBe('https://www.google.com/PUT.html');
      expect(output.headers).toEqual(headers);
    });

    it('should run with custom headers', async() => {
      const headers = new Headers({
        'content-type': 'a; charset=utf-8',
      });
      const output = await actor.run({
        url: 'https://www.google.com/',
        headers: new Headers({ SomeKey: 'V' }),
        context,
      });
      expect(output.url).toBe('https://www.google.com/V.html');
      expect(output.headers).toEqual(headers);
    });

    it('should run and receive stream errors', async() => {
      const output = await actor.run({ url: 'https://www.google.com/error', context });
      expect(output.url).toBe('https://www.google.com/error');
    });

    it('should not run on http rejects', async() => {
      context = new ActionContext({ httpReject: true });
      await expect(actor.run({ url: 'https://www.google.com/', context }))
        .rejects.toThrow(new Error('Http reject error'));
    });

    it('should run and ignore http rejects in lenient mode', async() => {
      context = new ActionContext({ httpReject: true, [KeysInitQuery.lenient.name]: true });
      const spy = jest.spyOn(actor, <any> 'logWarn');
      const output = await actor.run({ url: 'https://www.google.com/', context });
      expect(output.url).toBe('https://www.google.com/');
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should run and ignore http rejects in lenient mode and log them', async() => {
      const logger = new LoggerVoid();
      const spy = jest.spyOn(logger, 'warn');
      jest.spyOn(logger, 'isLevelEnabled').mockReturnValue(true);
      const url = 'https://www.google.com/';
      context = new ActionContext({
        httpReject: true,
        [KeysInitQuery.lenient.name]: true,
        [KeysCore.log.name]: logger,
      });
      await actor.run({ url, context });
      expect(spy).toHaveBeenCalledWith('Http reject error', {
        actor: 'actor',
        url,
      });
    });

    it('should run and return and wrap a cache policy', async() => {
      const output = await actor.run({ url: 'https://www.google.com/cachepolicy', context });
      expect(output.cachePolicy).toBeInstanceOf(DereferenceCachePolicyHttpWrapper);
      expect((<any> output.cachePolicy).cachePolicy).toBe('http-cache-policy');
      expect((<any> output.cachePolicy).maxAcceptHeaderLength).toBe(127);
    });
  });
});
