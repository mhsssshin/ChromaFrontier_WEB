// v1.3.2 HUD screenshots: boss-wave labels in the top bar at phone and desktop sizes.
// Usage: node scripts/shots_hud_v132.mjs   (needs a built dist/)
import { chromium } from 'playwright';
import { mkdirSync, copyFileSync } from 'fs';
import { serve } from '../tests/serve.mjs';

// SINGLE=1 serves release/chroma-frontier-single.html (the file that goes to CrazyGames) instead of dist/
const SINGLE = process.env.SINGLE === '1';
const OUT = process.env.SHOT_DIR || (SINGLE ? 'screens/v132_single' : 'screens/hudfix');
const SRC = SINGLE ? '/workspace/work/tmp-single-v132' : 'dist';
if (SINGLE) { mkdirSync(SRC, { recursive: true }); copyFileSync('release/chroma-frontier-single.html', SRC + '/index.html'); }
mkdirSync(OUT, { recursive: true });
const srv = await serve(SRC, 4613);
const browser = await chromium.launch();
const URL = 'http://localhost:4613/index.html?nosdk=1&test=1';
const SAVE = JSON.stringify({ v: 3, best: 9, runs: 4, shards: 30, tutorialDone: true, settings: {}, upg: {} });

async function shot({ name, viewport, locale, wave, wait = 2600 }) {
  const ctx = await browser.newContext({ viewport, locale, hasTouch: viewport.width < 800, isMobile: viewport.width < 800, deviceScaleFactor: 2 });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::|Failed to load/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(s => { localStorage.clear(); localStorage.setItem('chromaFrontier.save.v1', s); }, SAVE);
  await page.goto(URL);
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
  await page.evaluate(() => window.__cf.closeIntro && window.__cf.closeIntro());
  await page.evaluate(w => { window.__cf.setWave(w); window.__cf.leak(10); window.__cf.gold(76); }, wave);
  await page.waitForTimeout(wait);
  const st = await page.evaluate(() => {
    const hud = document.getElementById('hud');
    const kids = [...hud.children].filter(e => !e.classList.contains('spacer') && getComputedStyle(e).display !== 'none');
    const boxes = kids.map(e => { const r = e.getBoundingClientRect(); return { cls: e.className || e.id, l: Math.round(r.left), r: Math.round(r.right), over: e.scrollWidth - e.clientWidth }; });
    return { wave: window.__cf.game.wave, phase: window.__cf.game.phase, bar: document.getElementById('waveBar').style.width, label: document.getElementById('waveTxt').textContent, vw: innerWidth, boxes, slack: innerWidth - boxes[boxes.length - 1].r };
  });
  console.log(name, JSON.stringify(st), 'errors', JSON.stringify(errors));
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await ctx.close();
}

await shot({ name: '390x844_ko_w5_boss', viewport: { width: 390, height: 844 }, locale: 'ko-KR', wave: 5 });
await shot({ name: '390x844_en_w15_boss', viewport: { width: 390, height: 844 }, locale: 'en-US', wave: 15 });
await shot({ name: '360x640_en_w100_boss', viewport: { width: 360, height: 640 }, locale: 'en-US', wave: 100 });
await shot({ name: '360x640_ko_w100_boss', viewport: { width: 360, height: 640 }, locale: 'ko-KR', wave: 100 });
await shot({ name: '412x915_ko_w15_boss', viewport: { width: 412, height: 915 }, locale: 'ko-KR', wave: 15 });
await shot({ name: '1280x720_en_w15_boss', viewport: { width: 1280, height: 720 }, locale: 'en-US', wave: 15, wait: 2600 });
await shot({ name: '1280x720_ko_w5_boss', viewport: { width: 1280, height: 720 }, locale: 'ko-KR', wave: 5 });
await browser.close();
await srv.close();
