// One-time helper: renders the author's original Chroma Frontier SVG art (sibling repo
// ../ChromaFrontier/art) at high resolution for crisp in-game sprites and store covers.
// Usage: node scripts/render_hires_art.mjs [path-to-ChromaFrontier/art]
import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
import { join, resolve } from 'path';
const artDir = resolve(process.argv[2] || '../ChromaFrontier/art');
const { units } = await import(join(artDir, 'units.mjs'));
const { logo } = await import(join(artDir, 'logo.mjs'));
const want = ['red', 'blue', 'yellow', 'orange', 'green', 'purple', 'white', 'black', 'grey'];
const list = units().filter(u => want.includes(u.name.replace('Units/unit_', '')));
const b = await chromium.launch();
const p = await b.newPage({ deviceScaleFactor: 1 });
async function shot(svg, w, h, scale, out) {
  const s = svg.replace(/^<svg([^>]*?)width="[\d.]+" height="[\d.]+"/, `<svg$1width="${w * scale}" height="${h * scale}"`);
  await p.setViewportSize({ width: w * scale, height: h * scale });
  await p.setContent(`<html><body style="margin:0;background:transparent">${s}</body></html>`);
  await p.waitForTimeout(300);
  await p.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: w * scale, height: h * scale } });
}
for (const u of list) {
  const n = u.name.replace('Units/unit_', '');
  writeFileSync(`art/source/svg/unit_${n}.svg`, u.svg);
  await shot(u.svg, u.w, u.h, 2, `art/source/hires/unit_${n}@2x.png`);
  await shot(u.svg, u.w, u.h, 6, `art/source/hires/unit_${n}@6x.png`);
}
const L = logo();
await shot(L.svg, L.w, L.h, 2, 'art/source/hires/logo_title@2x.png');
await b.close();
console.log('rendered', list.length, 'units + logo');
