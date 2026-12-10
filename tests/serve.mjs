// Tiny static server for dist/ used by the e2e tests.
import http from 'http';
import { readFile } from 'fs/promises';
import { extname, join, normalize } from 'path';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
export function serve(root = 'dist', port = 4321) {
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let p = normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, '');
    if (!p || p.endsWith('/')) p += 'index.html';
    try { const b = await readFile(join(root, p)); res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); res.end(b); }
    catch { res.writeHead(404); res.end('nf'); }
  });
  return new Promise(r => srv.listen(port, () => r(srv)));
}
