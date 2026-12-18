// v1.4 screenshots: desktop key hints / hover preview / intel, goal badge, ranking sheet + post form
// (Supabase mocked), on 1280x720, 390x844 and 844x390. Usage: npx vite build && node scripts/shots_v14.mjs [lang]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const LANG = process.argv[2] || 'en';
const OUT = 'docs/screens/v14';
mkdirSync(OUT, { recursive: true });
const srv = await serve('dist', 4331);
const browser = await chromium.launch();
const ROWS = Array.from({ length: 14 }, (_, i) => ({ nickname: ['Prism', 'Nova', '하늘', 'Kite', 'Mira', 'Ash', 'Juno', '별빛', 'Orbit', 'Zed', 'Lumi', 'Pax', 'Rho', 'Vex'][i], score: 42 - i * 2, wave: 42 - i * 2, created_at: '2026-12-1' + (i % 9) + 'T00:00:00Z', mode: ['map:ring', 'map:cross', 'daily', 'map:twin'][i % 4] }));

async function open(viewport, touch) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1, locale: LANG === 'ko' ? 'ko-KR' : 'en-US' });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  await ctx.route(/supabase\.co/, r => r.request().method() === 'POST' ? r.fulfill({ status: 201, body: '' }) : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ROWS) }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/net::|Failed to load/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => { localStorage.clear(); localStorage.setItem('chromaFrontier.save.v1', JSON.stringify({ v: 3, shards: 37, best: 14, runs: 6, tutorialDone: true, maps: { ring: { best: 14 } }, settings: { music: false, sfx: false, lang: '', autoWave: true } })); sessionStorage.setItem('cf.intro', '1'); });
  await page.goto('http://localhost:4331/index.html?nosdk=1&test=1&lb=on');
  await page.waitForFunction(() => window.__cf && window.__cf.game);
  return { ctx, page, errors };
}
for (const [vw, touch, tag] of [[{ width: 1280, height: 720 }, false, 'desktop'], [{ width: 390, height: 844 }, true, 'port'], [{ width: 844, height: 390 }, true, 'land']]) {
  const { ctx, page, errors } = await open(vw, touch);
  await page.evaluate(() => { const g = window.__cf.game; g.gold = 400; for (let i = 0; i < 6; i++) g.summon(); });
  await page.waitForTimeout(600);
  if (!touch) {
    // select a tower and hover a fusion partner
    const pair = await page.evaluate(() => { const g = window.__cf.game; const idx = g.grid.map((u, i) => u ? i : -1).filter(i => i >= 0); for (const a of idx) for (const b of idx) if (a !== b && g.previewMerge(a, b)) return [a, b]; return [idx[0], idx[1]]; });
    const [ax, ay] = await page.evaluate(i => window.__cf.cellScreen(i), pair[0]);
    const [bx, by] = await page.evaluate(i => window.__cf.cellScreen(i), pair[1]);
    await page.mouse.click(ax, ay); await page.mouse.move(bx, by); await page.waitForTimeout(300);
  }
  await page.screenshot({ path: `${OUT}/${tag}_${LANG}_play.png` });
  await page.evaluate(() => window.__cf.setWave(4));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${tag}_${LANG}_break.png` });
  await page.evaluate(() => document.getElementById('btnPause').click());
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${tag}_${LANG}_pause.png` });
  await page.evaluate(() => window.__cf.showLeaderboard(null));
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${tag}_${LANG}_ranking.png` });
  // final game over (no revive left) -> post form
  await page.evaluate(() => { const cf = window.__cf; cf.S.mode = 'play'; cf.game.revived = true; cf.game.wave = 12; cf.game.coreHp = 0; cf.game.over = true; cf.game.events.push({ t: 'over' }); });
  await page.waitForSelector('#lbNick', { timeout: 4000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${tag}_${LANG}_over.png` });
  console.log(tag, JSON.stringify(errors));
  await ctx.close();
}
await browser.close(); srv.close();
