// v1.2 play-through check: real 1x clock, bot summons/merges like a casual player, screenshots + stats.
// usage: node scripts/playtest_v12.mjs [outDir] [seconds] [W] [H]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const OUT = process.argv[2] || 'screens/play12';
const SECS = Number(process.argv[3] || 60);
const W = Number(process.argv[4] || 1249), H = Number(process.argv[5] || 667);
mkdirSync(OUT, { recursive: true });
const srv = await serve('dist', 4502);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
await ctx.addInitScript(() => localStorage.clear());
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::|Failed to load resource/.test(m.text())) errors.push(m.text()); });
await page.goto('http://localhost:4502/index.html?nosdk=1&test=1');
await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
// a casual player: merge what can be merged, otherwise summon when affordable
await page.evaluate(() => {
  window.__bot = setInterval(() => {
    const cf = window.__cf, g = cf.game;
    if (cf.S.mode !== 'play' || g.pendingSkill || g.over) return;
    const m = g.hasMergeAvailable(); if (m) { g.drop(m[0], m[1]); return; }
    if (g.gold >= g.summonCost()) g.summon();
  }, 420);
});
const t0 = Date.now();
const points = [5, 10, 20, 30, 45, 60, 90, 120].filter(s => s <= SECS);
for (const s of points) {
  const wait = t0 + s * 1000 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  const st = await page.evaluate(() => {
    const cf = window.__cf, g = cf.game;
    return {
      t: Math.round(g.time), wave: g.wave, phase: g.phase, hp: g.coreHp, gold: g.gold, units: g.grid.filter(Boolean).length,
      enemies: g.enemies.filter(e => e.alive).length, texts: cf.R.txts.length, mode: cf.S.mode, tut: cf.S.tut,
      kills: g.stats.kills, fusions: g.stats.fusions,
    };
  });
  await page.screenshot({ path: `${OUT}/t${String(s).padStart(3, '0')}.png` });
  console.log(s + 's', JSON.stringify(st));
  // pick skills automatically so the run keeps going
  if (await page.locator('.card').count()) { await page.locator('.card').first().click().catch(() => { }); console.log('  picked a card'); }
  if (st.mode === 'over') { console.log('  run over'); break; }
}
console.log('errors', errors.length, errors.slice(0, 3).join(' | '));
await browser.close(); srv.close();
