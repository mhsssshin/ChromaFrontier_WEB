// v1.2 visual check: screenshots + layout numbers at the portal QA sizes and on phones.
// usage: node scripts/shots_v12.mjs [outDir]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const OUT = process.argv[2] || 'screens/v12';
mkdirSync(OUT, { recursive: true });
const srv = await serve('dist', 4501);
const browser = await chromium.launch();

async function shot(name, W, H, dpr, prep) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: dpr });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  await ctx.addInitScript(() => localStorage.clear());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://localhost:4501/index.html?nosdk=1&test=1');
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
  await page.evaluate(prep || (() => { }));
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const m = await page.evaluate(() => {
    const hud = document.getElementById('hud');
    const kids = [...hud.children].filter(e => !e.classList.contains('spacer') && getComputedStyle(e).display !== 'none');
    const right = Math.max(...kids.map(e => e.getBoundingClientRect().right));
    const intel = document.getElementById('intel').getBoundingClientRect();
    const ctl = document.getElementById('controls').getBoundingClientRect();
    const rec = document.getElementById('recipes').getBoundingClientRect();
    const cv = document.getElementById('cv').getBoundingClientRect();
    return {
      W: innerWidth, H: innerHeight, hudRight: Math.round(right), hudOverflow: right > innerWidth + 0.5,
      intel: { top: Math.round(intel.top), bottom: Math.round(intel.bottom), h: Math.round(intel.height) },
      ctl: { top: Math.round(ctl.top), bottom: Math.round(ctl.bottom), right: Math.round(ctl.right) },
      rec: { left: Math.round(rec.left), top: Math.round(rec.top), bottom: Math.round(rec.bottom) },
      board: (() => { const L = window.__cf.layoutInfo(); return { bx: Math.round(L.bx), by: Math.round(L.by), cs: Math.round(L.cs), bottom: Math.round(L.by + L.cs * 7.35) }; })(),
      enemies: window.__cf.game.enemies.length, waveLeft: window.__cf.game.waveLeft(),
      numTexts: window.__cf.R.txts.length,
    };
  });
  console.log(name, JSON.stringify(m), errors.length ? 'ERR ' + errors.join('|') : '');
  await ctx.close();
}

// a mid-game board that looks like the 30-second mark: several towers, a wave in progress, a boss
const MID = () => {
  const cf = window.__cf, g = cf.game;
  cf.S.tut = 0; cf.save.tutorialDone = true; cf.vs.finger = null;
  g.grid.fill(null);
  const P = (i, c, t) => g.place(i, c, t);
  P(0, 'R', 3); P(1, 'R', 3); P(2, 'Y', 3); P(4, 'B', 2); P(6, 'O', 3); P(7, 'O', 2);
  P(9, 'G', 2); P(10, 'G', 3); P(12, 'P', 2); P(15, 'Y', 2); P(17, 'W', 2); P(20, 'B', 2);
  P(21, 'R', 2); P(23, 'O', 2); P(24, 'Y', 2);
  g.recalcAura(); g.gold = 640;
  g.wave = 9; g.phase = 'break'; g.phaseT = 0.02;
};
await shot('desktop_1249x667', 1249, 667, 1, MID);
await shot('desktop_1216x684', 1216, 684, 1, MID);
await shot('portal_907x510', 907, 510, 1, MID);
await shot('mobile_800x450', 800, 450, 1, MID);
await shot('phone_360x780', 360, 780, 2, MID);
await shot('phone_439x950', 439, 950, 2, MID);
await shot('first_30s_1249x667', 1249, 667, 1, () => { window.__cf.S.tut = 0; window.__cf.save.tutorialDone = true; });
await browser.close(); srv.close();
