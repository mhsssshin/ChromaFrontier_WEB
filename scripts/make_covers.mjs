// Renders the CrazyGames store covers into store_assets/ (node scripts/make_covers.mjs).
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, copyFileSync } from 'fs';
import { serve } from '../tests/serve.mjs';

mkdirSync('store_assets', { recursive: true });
mkdirSync('art/.cover', { recursive: true });
await build({ entryPoints: ['scripts/cover_entry.ts'], bundle: true, format: 'iife', outfile: 'art/.cover/cover.js', logLevel: 'error' });
writeFileSync('art/.cover/index.html', '<html><body style="margin:0;background:#000"><canvas id="c"></canvas><script src="cover.js"></script></body></html>');
// serve art/ so the page can read art/source/hires
const srv = await serve('art', 4399);
const b = await chromium.launch();
const sizes = [
  ['cover_landscape_1920x1080.png', 1920, 1080],
  ['cover_portrait_800x1200.png', 800, 1200],
  ['cover_square_800x800.png', 800, 800],
  ['thumbnail_800x470.png', 800, 470],
];
for (const [name, w, h] of sizes) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', e => console.log('ERR', e.message));
  await p.goto(`http://localhost:4399/.cover/index.html?w=${w}&h=${h}`.replace('/.cover/', '/.cover/'));
  await p.waitForFunction(() => window.done === true, null, { timeout: 20000 });
  await p.locator('#c').screenshot({ path: `store_assets/${name}` });
  console.log('cover', name);
  await p.close();
}
await b.close(); srv.close();
copyFileSync('art/source/hires/logo_title@2x.png', 'store_assets/logo_title_2048.png');
