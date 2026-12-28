import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileServer, parseRange, serveFile } from '../lib/performanceFileServer';

describe('parseRange', () => {
  it('parses a closed range', () => {
    expect(parseRange('bytes=2-5', 10)).toEqual([ 2, 5 ]);
  });

  it('clips a range that ends after the file', () => {
    expect(parseRange('bytes=2-50', 10)).toEqual([ 2, 9 ]);
  });

  it('parses an open range', () => {
    expect(parseRange(' bytes=7- ', 10)).toEqual([ 7, 9 ]);
  });

  it('parses a suffix range', () => {
    expect(parseRange('bytes=-3', 10)).toEqual([ 7, 9 ]);
    expect(parseRange('bytes=-30', 10)).toEqual([ 0, 9 ]);
  });

  it('rejects suffix ranges without bytes', () => {
    expect(parseRange('bytes=-0', 10)).toBeUndefined();
    expect(parseRange('bytes=-3', 0)).toBeUndefined();
  });

  it('rejects ranges that start after the file', () => {
    expect(parseRange('bytes=10-12', 10)).toBeUndefined();
  });

  it('rejects other values', () => {
    expect(parseRange('bytes=-', 10)).toBeUndefined();
    expect(parseRange('bytes=1-2,4-5', 10)).toBeUndefined();
    expect(parseRange('items=1-2', 10)).toBeUndefined();
  });
});

describe('serveFile', () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'comunica-file-server-'));
    writeFileSync(join(root, 'a b.txt'), '0123456789');
    writeFileSync(join(root, 'empty.txt'), '');
    mkdirSync(join(root, 'dir'));
  });

  afterAll(() => {
    rmSync(root, { recursive: true });
  });

  function request(url: string, method = 'GET', range?: string): IncomingMessage {
    return <any> { url, method, headers: range === undefined ? {} : { range }};
  }

  function response(): ServerResponse & { end: jest.Mock; writeHead: jest.Mock } {
    const res: any = { end: jest.fn(), writeHead: jest.fn() };
    res.writeHead.mockReturnValue(res);
    return res;
  }

  it('rejects other methods', () => {
    const res = response();
    serveFile(root, request('/a%20b.txt', 'POST'), res);
    expect(res.writeHead).toHaveBeenCalledWith(405, { allow: 'GET, HEAD' });
    expect(res.end).toHaveBeenCalledWith();
  });

  it.each([
    '/missing.txt',
    '/dir',
    '/..%2F..%2Fetc%2Fhostname',
  ])('responds 404 to %s', (url) => {
    const res = response();
    serveFile(root, request(url), res);
    expect(res.writeHead).toHaveBeenCalledWith(404);
  });

  it('responds 416 to unsatisfiable ranges', () => {
    const res = response();
    serveFile(root, request('/a%20b.txt', 'GET', 'bytes=20-30'), res);
    expect(res.writeHead).toHaveBeenCalledWith(416, expect.objectContaining({ 'content-range': 'bytes */10' }));
  });

  it('responds to HEAD without a body', () => {
    const res = response();
    serveFile(root, request('/a%20b.txt', 'HEAD'), res);
    expect(res.writeHead).toHaveBeenCalledWith(200, {
      'accept-ranges': 'bytes',
      'content-type': 'application/octet-stream',
      'content-length': 10,
    });
    expect(res.end).toHaveBeenCalledWith();
  });

  it('responds to empty files without a body', () => {
    const res = response();
    serveFile(root, request('/empty.txt'), res);
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'content-length': 0 }));
    expect(res.end).toHaveBeenCalledWith();
  });
});

describe('createFileServer', () => {
  let root: string;
  let server: Server;
  let url: string;

  beforeAll(async() => {
    root = mkdtempSync(join(tmpdir(), 'comunica-file-server-'));
    writeFileSync(join(root, 'file.bin'), '0123456789');
    server = createFileServer(root, 1);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(<AddressInfo> server.address()).port}`;
  });

  afterAll(async() => {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true });
  });

  it('serves whole files', async() => {
    const res = await fetch(`${url}/file.bin`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('10');
    await expect(res.text()).resolves.toBe('0123456789');
  });

  it('serves ranges of files', async() => {
    const res = await fetch(`${url}/file.bin`, { headers: { range: 'bytes=3-5' }});
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 3-5/10');
    await expect(res.text()).resolves.toBe('345');
  });

  it('responds 500 on errors', async() => {
    // The message differs across JavaScript engines
    let message: string | undefined;
    try {
      decodeURIComponent('/%E0%A4%A');
    } catch (error: unknown) {
      message = (<Error> error).message;
    }
    const res = await fetch(`${url}/%E0%A4%A`);
    expect(res.status).toBe(500);
    await expect(res.text()).resolves.toBe(message);
  });
});
