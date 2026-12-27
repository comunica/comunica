import type * as RDF from '@rdfjs/types';
import { ArrayIterator } from 'asynciterator';
import { DataFactory } from 'rdf-data-factory';
import {
  cachifyMetadata,
  dropOrder,
  getMetadataBindings,
  getMetadataQuads,
  MetadataValidationState,
  onFirstMetadataRequest,
  projectIdOrder,
  projectTermOrder,
  setCardinalityType,
} from '../lib';

const DF = new DataFactory();

describe('Utils', () => {
  describe('getMetadataQuads', () => {
    it('resolves for valid metadata', async() => {
      const it = new ArrayIterator<RDF.Quad>([], { autoStart: false });
      it.setProperty('metadata', { cardinality: { value: 10 }});
      await expect(getMetadataQuads(it)()).resolves
        .toEqual({ cardinality: { value: 10 }});
    });

    it('resolves multiple times for valid metadata', async() => {
      const it = new ArrayIterator<RDF.Quad>([], { autoStart: false });
      it.setProperty('metadata', { cardinality: { value: 10 }});
      const cb = getMetadataQuads(it);
      await expect(cb()).resolves
        .toEqual({ cardinality: { value: 10 }});
      await expect(cb()).resolves
        .toEqual({ cardinality: { value: 10 }});
      await expect(cb()).resolves
        .toEqual({ cardinality: { value: 10 }});
    });

    it('handles metadata invalidation', async() => {
      const it = new ArrayIterator<RDF.Quad>([], { autoStart: false });
      const metadata1 = { cardinality: { value: 10 }, state: new MetadataValidationState() };
      it.setProperty('metadata', metadata1);
      const cb = getMetadataQuads(it);
      await expect(cb()).resolves
        .toEqual({ cardinality: { value: 10 }, state: expect.anything() });
      await expect(cb()).resolves
        .toEqual({ cardinality: { value: 10 }, state: expect.anything() });
      const metadata2 = { cardinality: { value: 20 }, state: new MetadataValidationState() };
      it.setProperty('metadata', metadata2);
      metadata1.state.invalidate();
      await expect(cb()).resolves
        .toEqual({ cardinality: { value: 20 }, state: expect.anything() });
      await expect(cb()).resolves
        .toEqual({ cardinality: { value: 20 }, state: expect.anything() });
    });

    it('resolves for slow metadata', async() => {
      const it = new ArrayIterator<RDF.Quad>([], { autoStart: false });
      setImmediate(() => it.setProperty('metadata', { cardinality: { value: 10 }}));
      await expect(getMetadataQuads(it)()).resolves
        .toEqual({ cardinality: { value: 10 }});
    });

    it('rejects for an erroring stream', async() => {
      const it = new ArrayIterator<RDF.Quad>([], { autoStart: false });
      setImmediate(() => it.emit('error', new Error('getMetadataQuads error')));
      await expect(getMetadataQuads(it)()).rejects.toThrow(`getMetadataQuads error`);
    });

    it('rejects for incomplete metadata', async() => {
      const it = new ArrayIterator<RDF.Quad>([], { autoStart: false });
      setImmediate(() => it.setProperty('metadata', {}));
      await expect(getMetadataQuads(it)()).rejects.toThrow(`Invalid metadata: missing cardinality in {}`);
    });
  });

  describe('getMetadataBindings', () => {
    it('resolves for valid metadata', async() => {
      const it = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      it.setProperty('metadata', { cardinality: { value: 10 }, variables: []});
      await expect(getMetadataBindings(it)()).resolves
        .toEqual({ cardinality: { value: 10 }, variables: []});
    });

    it('resolves for slow metadata', async() => {
      const it = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      setImmediate(() => it.setProperty('metadata', { cardinality: { value: 10 }, variables: []}));
      await expect(getMetadataBindings(it)()).resolves
        .toEqual({ cardinality: { value: 10 }, variables: []});
    });

    it('rejects for an erroring stream', async() => {
      const it = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      setImmediate(() => it.emit('error', new Error('getMetadataBindings error')));
      await expect(getMetadataBindings(it)()).rejects.toThrow(`getMetadataBindings error`);
    });

    it('rejects for incomplete metadata', async() => {
      const it = new ArrayIterator<RDF.Bindings>([], { autoStart: false });
      setImmediate(() => it.setProperty('metadata', {}));
      await expect(getMetadataBindings(it)()).rejects.toThrow(`Invalid metadata: missing cardinality in {}`);
    });
  });

  describe('#cachifyMetadata', () => {
    it('should remember an instance', async() => {
      let counter = 0;
      const cb = jest.fn(async() => ({ state: new MetadataValidationState(), value: counter++ }));
      const cached = cachifyMetadata(<any> cb);
      expect((await cached()).value).toBe(0);
      expect((await cached()).value).toBe(0);
      expect(cb).toHaveBeenCalledTimes(1);
    });

    it('should handle invalidation', async() => {
      let counter = 0;
      const state = new MetadataValidationState();
      const cb = jest.fn(async() => ({ state, value: counter++ }));
      const cached = cachifyMetadata(<any> cb);
      expect((await cached()).value).toBe(0);
      expect((await cached()).value).toBe(0);
      expect(cb).toHaveBeenCalledTimes(1);

      state.invalidate();
      expect((await cached()).value).toBe(1);
      expect((await cached()).value).toBe(1);
      expect(cb).toHaveBeenCalledTimes(2);
    });
  });

  describe('onFirstMetadataRequest', () => {
    it('calls the function once, when metadata is first requested', async() => {
      const it = new ArrayIterator<any>([], { autoStart: false });
      const onRequest = jest.fn(() => it.setProperty('metadata', { a: 'b' }));
      onFirstMetadataRequest(it, onRequest);
      expect(onRequest).not.toHaveBeenCalled();

      it.getProperty('other');
      expect(onRequest).not.toHaveBeenCalled();

      const metadata = new Promise(resolve => it.getProperty('metadata', resolve));
      expect(onRequest).toHaveBeenCalledTimes(1);
      await expect(metadata).resolves.toEqual({ a: 'b' });

      expect(it.getProperty('metadata')).toEqual({ a: 'b' });
      expect(onRequest).toHaveBeenCalledTimes(1);
    });
  });

  describe('setCardinalityType', () => {
    it('marks an exact cardinality as an estimate', () => {
      const metadata = { cardinality: { type: 'exact', value: 3 }, other: true };
      expect(setCardinalityType(<any> metadata, 'estimate'))
        .toEqual({ cardinality: { type: 'estimate', value: 3 }, other: true });
      expect(metadata.cardinality.type).toBe('exact');
    });

    it('keeps an exact cardinality of zero when marking it as an estimate', () => {
      const metadata = { cardinality: { type: 'exact', value: 0 }};
      expect(setCardinalityType(<any> metadata, 'estimate')).toBe(metadata);
    });

    it('marks an estimated cardinality as exact', () => {
      const metadata = { cardinality: { type: 'estimate', value: 0 }};
      expect(setCardinalityType(<any> metadata, 'exact')).toEqual({ cardinality: { type: 'exact', value: 0 }});
    });

    it('keeps a cardinality of the given type', () => {
      const estimate = { cardinality: { type: 'estimate', value: 3 }};
      expect(setCardinalityType(<any> estimate, 'estimate')).toBe(estimate);
      const exact = { cardinality: { type: 'exact', value: 3 }};
      expect(setCardinalityType(<any> exact, 'exact')).toBe(exact);
    });
  });

  describe('dropOrder', () => {
    it('removes all order entries without modifying the given metadata', () => {
      const order = [{ term: 'subject', direction: 'asc' }];
      const metadata = {
        cardinality: { type: 'exact', value: 3 },
        order,
        availableOrders: [],
        termOrder: order,
        idOrder: { scope: {}, compare: () => 0, order },
        canSeek: true,
      };
      expect(dropOrder(<any> metadata)).toEqual({ cardinality: { type: 'exact', value: 3 }});
      expect(metadata.termOrder).toBe(order);
    });
  });

  describe('projectTermOrder', () => {
    const a = { term: DF.variable('a'), direction: <const> 'asc' };
    const b = { term: DF.variable('b'), direction: <const> 'desc' };

    it('should keep no term order', () => {
      expect(projectTermOrder(undefined, [ a.term ])).toBeUndefined();
    });

    it('should keep a term order on the given terms', () => {
      expect(projectTermOrder([ a, b ], [ b.term, a.term ])).toEqual([ a, b ]);
    });

    it('should cut a term order at the first other term', () => {
      expect(projectTermOrder([ a, b ], [ a.term ])).toEqual([ a ]);
    });

    it('should drop a term order that starts with another term', () => {
      expect(projectTermOrder([ b, a ], [ a.term ])).toBeUndefined();
    });
  });

  describe('projectIdOrder', () => {
    const a = { term: DF.variable('a'), direction: <const> 'asc' };
    const b = { term: DF.variable('b'), direction: <const> 'asc' };
    const idOrder = { scope: {}, compare: () => 0, order: [ a, b ]};

    it('should keep no id order', () => {
      expect(projectIdOrder(undefined, [ a.term ])).toBeUndefined();
    });

    it('should keep an id order on the given terms', () => {
      expect(projectIdOrder(idOrder, [ b.term, a.term ])).toBe(idOrder);
    });

    it('should cut an id order at the first other term', () => {
      expect(projectIdOrder(idOrder, [ a.term ])).toEqual({ ...idOrder, order: [ a ]});
    });

    it('should drop an id order that starts with another term', () => {
      expect(projectIdOrder(idOrder, [ b.term ])).toBeUndefined();
    });
  });
});
