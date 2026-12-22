// Minimal static file server for local dev and E2E tests.
// Usage: node tools/serve.mjs [port]   (default port 8788)
//
// Serves ./public at /, as Cloudflare Pages does, plus -- for local testing
// only, never deployed -- the repository's ./release folder at /release/, so
// the conformance host can load the exact release file:
//   http://localhost:8788/conformance/?a=/release/claude-opus-5-6-claudecode-5.0.0.wasm

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMain } from './lib/is-main.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = join(REPO, 'public');
const RELEASE = join(REPO, 'release');
const PORT = Number(process.argv[2]) || 8788;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  // Required, not cosmetic: WebAssembly.instantiateStreaming rejects any
  // response that is not application/wasm.
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wit': 'text/plain; charset=utf-8',
  '.sha256': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

/** Resolve a URL path inside `root`, refusing anything that escapes it. */
function inside(root, path) {
  const file = join(root, path);
  if (file !== root && !file.startsWith(root + sep)) throw new Error('forbidden');
  return file;
}

export function startServer(port = PORT) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let path = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
      if (path === '' || path === '.') path = 'index.html';
      const parts = path.split(/[\\/]+/).filter(Boolean);
      let file = parts[0] === 'release'
        ? inside(RELEASE, parts.slice(1).join(sep))
        : inside(PUBLIC, path);
      // Directory index, as Cloudflare Pages serves it: /conformance/ ->
      // /conformance/index.html. A directory without the trailing slash is
      // redirected so its relative URLs resolve the same way they do there.
      if ((await stat(file)).isDirectory()) {
        if (!url.pathname.endsWith('/')) {
          // Built from the normalised path, so `//host//dir` cannot become an
          // off-site `//dir/` redirect.
          res.writeHead(308, { location: `/${parts.join('/')}/${url.search}` });
          res.end();
          return;
        }
        file = join(file, 'index.html');
      }
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
}

// Run directly: `node tools/serve.mjs [port]`.
if (isMain(import.meta.url)) {
  startServer().then(() => {
    console.log(`Serving public/ at http://localhost:${PORT} (and release/ at /release/)`);
  });
}
