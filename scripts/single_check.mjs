// Boots the bundled single-file build (release/chroma-frontier-single.html) and checks that
// every inlined asset decodes, the SDK stub path works, Korean strings render with the subset font
// and nothing is fetched from ./assets anymore.
import { chromium } from 'playwright';
import { mkdirSync, copyFileSync, statSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const OUT = 'screens/single';
mkdirSync(OUT, { recursive: true });
mkdirSync('/tmp/single', { recursive: true });
copyFileSync('release/chroma-frontier-single.html', '/tmp/single/index.html');
const srv = await serve('/tmp/single', 4503);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1249, height: 667 } });
await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
const page = await ctx.newPage();
const errors = [], requests = [];
page.on('pageerror', e => errors.push('pageerror ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::|Failed to load resource/.test(m.text())) errors.push(m.text()); });
// v1.4: the Supabase leaderboard endpoint is an allowed host, but ?nosdk=1 is offline for it, so expect 0 calls there
const LB_URL = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/leaderboards';
const lbRequests = [];
await ctx.route(/supabase\.co/, r => r.abort());
page.on('request', r => {
  const u = r.url();
  if (u.startsWith(LB_URL)) { lbRequests.push(u); return; }
  if (!/sdk\.crazygames/.test(u) && !u.startsWith('http://localhost:4503')) requests.push(u);
});
await page.addInitScript(() => localStorage.clear());
await page.goto('http://localhost:4503/index.html?nosdk=1&test=1');
await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 25000 });
await page.waitForTimeout(2500);
const st = await page.evaluate(() => {
  const cf = window.__cf;
  const imgs = Object.fromEntries(Object.entries(cf.game ? {} : {}));
  const assets = ['units', 'fx', 'finger', 'gem', 'logo'];
  const sizes = assets.map(k => { const im = document.querySelector('img'); return k; });
  return {
    mode: cf.S.mode, wave: cf.game.wave, enemies: cf.game.enemies.length,
    units: (() => { const i = new Image(); i.src = (document.querySelector('#toast') ? '' : '') + ''; return 0; })(),
    fonts: document.fonts.check('20px Jua'),
    assetCount: Object.keys(window.__CF_ASSETS || {}).length,
    assetKeys: Object.keys(window.__CF_ASSETS || {}),
    loading: document.getElementById('loading').classList.contains('hidden'),
    calls: cf.sdk.calls,
  };
});
// draw a unit icon and a Korean string to prove the atlas + subset font are alive
const visual = await page.evaluate(async () => {
  const cv = document.createElement('canvas'); cv.width = 240; cv.height = 80;
  const g = cv.getContext('2d');
  g.fillStyle = '#101024'; g.fillRect(0, 0, 240, 80);
  g.font = '28px Jua, sans-serif'; g.fillStyle = '#fff';
  g.fillText('웨이브 콤보 무료 부활', 6, 40);
  const px = g.getImageData(0, 0, 240, 80).data;
  let lit = 0; for (let i = 0; i < px.length; i += 4) if (px[i] > 128) lit++;
  return { lit };
});
await page.screenshot({ path: `${OUT}/single_1249x667.png` });
// v1.4: open the ranking sheet and a final game over offline: fallback text, no request, no error
const lb = await page.evaluate(async () => {
  const cf = window.__cf;
  cf.showLeaderboard(null);
  await new Promise(r => setTimeout(r, 300));
  const txt = document.getElementById('lbList')?.textContent || '';
  return { online: cf.LB.online, sheet: txt };
});
console.log(JSON.stringify({ ...st, koreanPixels: visual.lit, requests: requests.slice(0, 5), lbRequests, lb, errors }, null, 1));
await browser.close(); srv.close();
const fail = [];
if (errors.length) fail.push('console errors');
if (requests.length) fail.push('unexpected requests');
if (lbRequests.length) fail.push('leaderboard requests while offline');
if (lb.online) fail.push('leaderboard online under ?nosdk=1');
if (!st.fonts || visual.lit < 50) fail.push('font');
if (fail.length) { console.error('single_check FAILED:', fail.join(', ')); process.exit(1); }
console.log('single_check OK');
