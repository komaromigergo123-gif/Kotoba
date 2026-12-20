import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// The learner's origin is fixed. KOTOBA_TEST_PORT only lets isolated test checkouts run side by side.
const port = Number(process.env.KOTOBA_TEST_PORT || 4173);
const origin = `http://127.0.0.1:${port}`;
const root = path.resolve(fileURLToPath(new URL('../dist/', import.meta.url)));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
};
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', origin);
    let filename = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (filename !== root && !filename.startsWith(root + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (!(await stat(filename)).isFile()) filename = path.join(root, 'index.html');
    } catch {
      if (path.extname(filename)) {
        res.writeHead(404).end('Not found');
        return;
      }
      filename = path.join(root, 'index.html');
    }
    const content = await readFile(filename);
    res.writeHead(200, {
      'Content-Type': types[path.extname(filename)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self' https://*.supabase.co; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(500).end('Unable to serve application. Run npm run build first.');
  }
});
server.on('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `Port ${port} is occupied. Close the existing server before launching Kotoba; the port will not change.`
      : error.message,
  );
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Kotoba is ready: ${origin}`);
  if (process.argv.includes('--open')) {
    import('node:child_process').then(({ spawn }) => {
      if (process.platform === 'win32')
        spawn('rundll32.exe', ['url.dll,FileProtocolHandler', origin], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        }).unref();
    });
  }
});
