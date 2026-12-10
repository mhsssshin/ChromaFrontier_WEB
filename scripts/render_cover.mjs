// Renders the store cover at an arbitrary size: node scripts/render_cover.mjs <w> <h> <out.png>
// (used as the opening frame of the preview videos, as CrazyGames asks).
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'fs';
import { serve } from '../tests/serve.mjs';
const [w, h, out] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
mkdirSync('art/.cover', { recursive: true });
await build({ entryPoints: ['scripts/cover_entry.ts'], bundle: true, format: 'iife', outfile: 'art/.cover/cover.js', logLevel: 'error' });
writeFileSync('art/.cover/index.html', '<html><body style="margin:0;background:#000"><canvas id="c"></canvas><script src="cover.js"></script></body></html>');
const srv = await serve('art', 4398);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: w, height: h } });
await p.goto(`http://localhost:4398/.cover/index.html?w=${w}&h=${h}`);
await p.waitForFunction(() => window.done === true, null, { timeout: 20000 });
await p.locator('#c').screenshot({ path: out });
await b.close(); srv.close();
console.log('cover', out);
