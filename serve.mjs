/* Minimal static file server, used by `npm start` and by the test suite.
 *
 * The app itself has no dependencies and no build step; serving it needed one
 * only because browsers refuse getUserMedia, service workers, and module loading
 * from file:// URLs. Twenty lines of node:http avoids that dependency, and lets
 * the test suite start and stop its own server in-process rather than relying on
 * shell job control, which is not portable across CI runners.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function startServer(root = process.cwd(), port = 0) {
  const server = createServer(async (req, res) => {
    /* Normalize before joining so "../" can't escape the served directory. */
    const rel = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    const path = join(root, rel.endsWith('/') ? `${rel}index.html` : rel);
    try {
      const body = await readFile(path);
      res.writeHead(200, {
        'Content-Type': TYPES[extname(path)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    }
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

/* Run directly: node serve.mjs [port] */
if (process.argv[1] && process.argv[1].endsWith('serve.mjs')) {
  const port = Number(process.argv[2]) || 8080;
  const { port: actual } = await startServer(process.cwd(), port);
  console.log(`Serving on http://127.0.0.1:${actual}`);
}
