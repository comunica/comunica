// eslint-disable-next-line import/no-nodejs-modules
import { createReadStream, statSync } from 'node:fs';

// eslint-disable-next-line import/no-nodejs-modules
import type { IncomingMessage, OutgoingHttpHeaders, Server, ServerResponse } from 'node:http';

// eslint-disable-next-line import/no-nodejs-modules
import { createServer } from 'node:http';

// eslint-disable-next-line import/no-nodejs-modules
import { join, resolve, sep } from 'node:path';

/**
 * Determine the bytes of a file that a Range header with a single range asks for.
 * @param header The value of a Range header.
 * @param size The size of the file in bytes.
 * @return The first and last byte, or undefined if the range is invalid or can not be satisfied.
 */
export function parseRange(header: string, size: number): [ number, number ] | undefined {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim());
  if (!match || (!match[1] && !match[2])) {
    return undefined;
  }
  if (!match[1]) {
    // A suffix range asks for the last bytes
    const suffix = Number(match[2]);
    return suffix > 0 && size > 0 ? [ Math.max(size - suffix, 0), size - 1 ] : undefined;
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? [ start, end ] : undefined;
}

/**
 * Respond with a file in a directory, or with the requested range of it.
 * @param root The absolute path of the directory.
 * @param request The request.
 * @param response The response.
 */
export function serveFile(root: string, request: IncomingMessage, response: ServerResponse): void {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  const path = join(root, decodeURIComponent(new URL(request.url!, 'http://localhost/').pathname));
  const stats = path.startsWith(`${root}${sep}`) ? statSync(path, { throwIfNoEntry: false }) : undefined;
  if (!stats?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  const headers: OutgoingHttpHeaders = { 'accept-ranges': 'bytes', 'content-type': 'application/octet-stream' };
  let start = 0;
  let end = stats.size - 1;
  if (request.headers.range !== undefined) {
    const range = parseRange(request.headers.range, stats.size);
    if (!range) {
      response.writeHead(416, { ...headers, 'content-range': `bytes */${stats.size}` }).end();
      return;
    }
    [ start, end ] = range;
    headers['content-range'] = `bytes ${start}-${end}/${stats.size}`;
  }
  const status = request.headers.range === undefined ? 200 : 206;
  response.writeHead(status, { ...headers, 'content-length': end - start + 1 });
  if (request.method === 'HEAD' || end < start) {
    response.end();
    return;
  }
  createReadStream(path, { start, end }).pipe(response);
}

/**
 * Create an HTTP server for the files in a directory, which supports range requests,
 * and delays every response, as for a server that is further away.
 * @param directory The directory.
 * @param delay The delay of every response in ms.
 */
export function createFileServer(directory: string, delay: number): Server {
  const root = resolve(directory);
  return createServer((request, response) => {
    setTimeout(() => {
      try {
        serveFile(root, request, response);
      } catch (error: unknown) {
        response.writeHead(500).end((<Error> error).message);
      }
    }, delay);
  });
}
