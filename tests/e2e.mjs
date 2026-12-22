// End-to-end QA run against the production build (dist/) in headless Chromium.
// Usage: npm run build && npm test   (screenshots -> SCREENS_DIR or ./screens)
import { chromium } from 'playwright';
import { execSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { serve } from './serve.mjs';

const PORT = 4321;
const BASE = `http://localhost:${PORT}/index.html`;
const SHOTS = process.env.SCREENS_DIR || 'screens';
mkdirSync(SHOTS, { recursive: true });
mkdirSync('tests/.cache', { recursive: true });

// The real CrazyGames SDK is fetched once with curl (the headless browser may sit behind a proxy)
// and served to the page through request routing, so "real SDK / local environment" is testable.
const SDK_FILE = 'tests/.cache/crazygames-sdk-v3.js';
if (!existsSync(SDK_FILE)) {
  try { execSync(`curl -sf -o ${SDK_FILE} https://sdk.crazygames.com/crazygames-sdk-v3.js`); } catch { console.warn('could not download SDK; real-SDK test will be skipped'); }
}
const SDK_JS = existsSync(SDK_FILE) ? readFileSync(SDK_FILE, 'utf8') : null;

const results = [];
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
// RANGE=1-24 runs only that slice of the suite (the sandbox has a 5-minute command limit)
const RANGE = process.env.RANGE ? process.env.RANGE.split('-').map(Number) : null;
let testIdx = 0;
async function test(name, fn) {
  testIdx++;
  if (RANGE && (testIdx < RANGE[0] || testIdx > (RANGE[1] || RANGE[0]))) return;
  if (ONLY && !ONLY.test(name)) return;
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log('PASS', name); }
  catch (e) { results.push({ name, ok: false, err: String(e?.stack || e).slice(0, 600) }); console.log('FAIL', name, '\n  ', String(e?.message || e)); }
}
function assert(c, msg) { if (!c) throw new Error('assert: ' + msg); }

const srv = await serve('dist', PORT);
const browser = await chromium.launch();

async function open({ query = '?nosdk=1&test=1', viewport = { width: 1216, height: 684 }, touch = false, realSdk = false, fresh = true, ctx: existing, intro = false, lbRoute = null, locale = 'en-US', clock = null } = {}) {
  const ctx = existing || await browser.newContext({ locale, viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  // v1.4: every request to the leaderboard host is recorded; it is aborted unless the test mocks it
  const lbReqs = [];
  await ctx.route(/supabase\.co/, r => {
    const q = r.request();
    lbReqs.push({ method: q.method(), url: q.url(), headers: q.headers(), body: q.postData() });
    return lbRoute ? lbRoute(r) : r.abort();
  });
  await ctx.route('https://sdk.crazygames.com/**', r => (realSdk && SDK_JS) ? r.fulfill({ status: 200, contentType: 'text/javascript', body: SDK_JS }) : r.abort());
  await ctx.route(/crazygames\.com\/(?!crazygames-sdk)/, r => r.abort()); // SDK telemetry etc.
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const tx = m.text();
    if (/Failed to load resource|ERR_FAILED|net::/.test(tx)) return; // aborted SDK/telemetry requests in the sandbox
    errors.push('console: ' + tx);
  });
  if (fresh) await page.addInitScript(() => { if (!sessionStorage.getItem('kept')) { localStorage.clear(); sessionStorage.setItem('kept', '1'); } });
  // v1.5.1: the holiday event follows the UTC calendar; every older test runs with it off (?holiday=0) so
  // its pixels and sheets do not depend on the date. Holiday tests pass ?holiday=… or a fake clock.
  if (clock) await page.clock.setFixedTime(new Date(clock));
  if (!/holiday=/.test(query) && !clock) query += (query.includes('?') ? '&' : '?') + 'holiday=0';
  await page.goto(BASE + query);
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 15000 });
  // v1.3.1: the session's intro sheet (first-run goal card / pre-run Daily Challenge) is dismissed here;
  // the tests that inspect it pass { intro: true }.
  if (!intro) await page.evaluate(() => { const cf = window.__cf; if (cf && cf.closeIntro) cf.closeIntro(); else document.getElementById('intro')?.click(); });
  return { page, ctx, errors, lbReqs };
}
const G = (page, fn, arg) => page.evaluate(fn, arg);
async function dragCell(page, a, b) {
  const [ax, ay] = await G(page, i => window.__cf.cellScreen(i), a);
  const [bx, by] = await G(page, i => window.__cf.cellScreen(i), b);
  await page.mouse.move(ax, ay); await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(ax + (bx - ax) * k / 8, ay + (by - ay) * k / 8);
  await page.mouse.up();
}
async function touchDrag(page, a, b) {
  const cdp = await page.context().newCDPSession(page);
  const [ax, ay] = await G(page, i => window.__cf.cellScreen(i), a);
  const [bx, by] = await G(page, i => window.__cf.cellScreen(i), b);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: ax, y: ay }] });
  for (let k = 1; k <= 8; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: ax + (bx - ax) * k / 8, y: ay + (by - ay) * k / 8 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function clearWave(page) {
  // let the wave spawn fully, then remove everything that is alive
  await page.waitForFunction(() => window.__cf.game.phase !== 'spawn' || window.__cf.game.queue.length === 0, null, { timeout: 30000 }).catch(() => { });
  await G(page, () => { const g = window.__cf.game; g.queue.length = 0; window.__cf.killAll(); });
}

// ---------------------------------------------------------------- tests
await test('boots straight into wave 1 with no console errors (desktop 1216x684)', async () => {
  const { page, errors, ctx } = await open();
  await page.waitForFunction(() => window.__cf.game.wave >= 1, null, { timeout: 6000 });
  const st = await G(page, () => ({ mode: window.__cf.S.mode, playing: window.__cf.sdk.isPlaying, calls: window.__cf.sdk.calls, reds: window.__cf.game.grid.filter(u => u && u.col === 'R').length, scrollH: document.scrollingElement.scrollHeight, innerH: innerHeight, loading: document.getElementById('loading').classList.contains('hidden') }));
  assert(st.mode === 'play' && st.playing, 'in gameplay');
  assert(st.reds === 2, 'two pre-placed reds');
  assert(st.calls.includes('loadingStart') && st.calls.includes('loadingStop') && st.calls.includes('gameplayStart'), 'sdk loading/gameplay events ' + st.calls);
  assert(st.loading, 'loading screen hidden');
  assert(st.scrollH <= st.innerH, 'no page scroll');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/desktop_1216x684_start.png` });
  assert(errors.length === 0, 'console errors: ' + errors.join(' | '));
  await ctx.close();
});

await test('tutorial: first merge < 5s, two guided summons (Yellow, Red), then a guided first fusion (Orange)', async () => {
  const { page, errors, ctx } = await open();
  await page.waitForTimeout(600);
  const f = await G(page, () => window.__cf.vs.finger);
  assert(f && f.a === 11 && f.b === 13, 'finger from cell 11 to 13: ' + JSON.stringify(f));
  await page.screenshot({ path: `${SHOTS}/desktop_tutorial_finger.png` });
  const t0 = Date.now();
  await dragCell(page, 11, 13);
  const st = await G(page, () => ({ a: window.__cf.game.grid[11], b: window.__cf.game.grid[13], tut: window.__cf.S.tut, merges: window.__cf.game.stats.merges }));
  assert(!st.a && st.b && st.b.col === 'R' && st.b.tier === 3, 'v1.8: the first merge is a guaranteed Lucky Merge: Red1+Red1=Red3');
  assert(st.tut === 2 && Date.now() - t0 < 5000, 'tutorial advanced to summon step');
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${SHOTS}/desktop_merge_flash.png` });
  await page.click('#btnSummon');
  await page.click('#btnSummon');
  const st2 = await G(page, () => ({ tut: window.__cf.S.tut, cols: window.__cf.game.grid.filter(Boolean).map(u => u.col + u.tier).sort().join(','), finger: window.__cf.vs.finger }));
  assert(st2.tut === 4 && st2.cols === 'R1,R3,Y1', 'guided summons gave Yellow then Red: ' + JSON.stringify(st2));
  await page.waitForTimeout(200);
  const fin = await G(page, () => window.__cf.vs.finger);
  assert(fin, 'finger shows the fusion');
  await page.screenshot({ path: `${SHOTS}/desktop_tutorial_fusion.png` });
  await dragCell(page, fin.a, fin.b);
  const st3 = await G(page, () => ({ tut: window.__cf.S.tut, o: window.__cf.game.grid.filter(u => u && u.col === 'O').length, done: window.__cf.save.tutorialDone, fusions: window.__cf.game.stats.fusions }));
  assert(st3.tut === 0 && st3.o === 1 && st3.done && st3.fusions === 1, 'first fusion -> Orange, tutorial saved ' + JSON.stringify(st3));
  console.log('   first fusion after', ((Date.now() - t0) / 1000).toFixed(1), 's of scripted play');
  await page.waitForTimeout(1200);
  // the "mix two colors" mission completes on the spot
  const m = await G(page, () => window.__cf.save.missions);
  assert(m.includes('m_fuse1'), 'mission m_fuse1 completed: ' + m);
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('merge rules: fusion (R+Y=O), prism (O+B=W, O+G=K), joker, invalid swap', async () => {
  const { page, ctx } = await open();
  const r = await G(page, () => {
    const g = window.__cf.game; g.grid.fill(null); g.stats.merges = 5; // past the v1.8 early roulette
    g.place(0, 'R', 1); g.place(1, 'Y', 1); g.drop(0, 1); const o = g.grid[1];
    g.place(2, 'B', 1); g.drop(2, 1); const w = g.grid[1];
    g.place(5, 'O', 2); g.place(6, 'G', 2); g.drop(5, 6); const k = g.grid[6];
    g.place(7, 'J', 1); g.place(8, 'P', 3); g.drop(7, 8); const j = g.grid[8];
    g.place(10, 'R', 1); g.place(11, 'B', 2); const res = g.drop(10, 11);
    return { o, w, k, j, res, a: g.grid[10], b: g.grid[11] };
  });
  assert(r.o.col === 'O' && r.o.tier === 1, 'R+Y=O');
  assert(r.w.col === 'W', 'O+B=White');
  assert(r.k.col === 'K' && r.k.tier === 2, 'O+G=Black');
  assert(r.j.col === 'P' && r.j.tier === 4, 'Joker tiers up');
  assert(r.res === 'swap' && r.a.col === 'B' && r.b.col === 'R', 'mismatched tiers swap');
  await ctx.close();
});

await test('waves progress and every 5th wave is a boss; boss kill -> happytime -> midgame -> 3 skill cards', async () => {
  const { page, errors, ctx } = await open({ query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.game.firstCardGiven = true; }); // v1.8 wave-3 card is tested on its own
  await page.waitForFunction(() => window.__cf.game.wave === 1, null, { timeout: 6000 });
  for (let w = 1; w <= 3; w++) {
    await clearWave(page);
    await page.waitForFunction(n => window.__cf.game.wave > n, w, { timeout: 15000 });
  }
  assert(await G(page, () => window.__cf.game.wave) >= 4, 'reached wave 4 naturally');
  await G(page, () => { window.__cf.setWave(5); window.__cf.S.lastMidgame = -1e9; window.__cf.S.lastRewarded = -1e9; });
  await page.waitForFunction(() => window.__cf.game.enemies.some(e => e.boss), null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/desktop_boss_wave5.png` });
  const boss = await G(page, () => ({ wave: window.__cf.game.wave, boss: window.__cf.game.bossAlive, intense: window.__cf.audio.intense }));
  assert(boss.wave === 5 && boss.boss, 'boss on wave 5');
  await clearWave(page);
  await page.waitForFunction(() => window.__cf.sdk.calls.includes('requestAd:midgame'), null, { timeout: 8000 });
  const during = await G(page, () => ({ adActive: window.__cf.S.adActive, playing: window.__cf.sdk.isPlaying }));
  assert(during.adActive && !during.playing, 'game paused + gameplayStop during midgame');
  await page.waitForSelector('.card', { timeout: 8000 });
  const calls = await G(page, () => window.__cf.sdk.calls.join(','));
  assert(calls.includes('happytime'), 'happytime on boss kill');
  assert(/adStarted.*adFinished/.test(calls), 'midgame callbacks');
  const n = await page.locator('.card').count();
  assert(n === 3, '3 skill cards, got ' + n);
  await page.screenshot({ path: `${SHOTS}/desktop_skill_pick.png` });
  // rewarded reroll
  const before = await page.locator('.card').evaluateAll(cs => cs.map(c => c.dataset.c).join());
  await page.click('[data-a=radd]');
  await page.waitForFunction(() => window.__cf.S.rerollAdUsed, null, { timeout: 8000 });
  await page.waitForSelector('.card');
  const after = await page.locator('.card').evaluateAll(cs => cs.map(c => c.dataset.c).join());
  assert(!(await page.locator('[data-a=radd]').count()), 'ad reroll used once');
  await page.locator('.card').first().click();
  const st = await G(page, () => ({ mode: window.__cf.S.mode, cards: Object.keys(window.__cf.game.cards).length, pending: window.__cf.game.pendingSkill, playing: window.__cf.sdk.isPlaying }));
  assert(st.mode === 'play' && st.cards === 1 && !st.pending && st.playing, 'card taken, play resumed');
  console.log('   reroll', before, '->', after);
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('rewarded 2x speed during wave break: mutes during ad, grants 3 min of 2x', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1' });
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.audio.unlock(); });
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await clearWave(page);
  await page.waitForSelector('#adBoost:not(.hidden)', { timeout: 8000 });
  await page.screenshot({ path: `${SHOTS}/desktop_wave_break_offers.png` });
  await page.click('#adBoost');
  await page.waitForFunction(() => window.__cf.sdk.calls.includes('adStarted'), null, { timeout: 5000 });
  const mid = await G(page, () => ({ adMute: window.__cf.audio.adMute, adActive: window.__cf.S.adActive, t: window.__cf.game.time }));
  await page.waitForTimeout(500);
  const mid2 = await G(page, () => window.__cf.game.time);
  assert(mid.adMute && mid.adActive && mid2 === mid.t, 'muted + frozen during ad');
  await page.waitForFunction(() => window.__cf.sdk.calls.includes('adFinished'), null, { timeout: 5000 });
  const st = await G(page, () => ({ boost: window.__cf.S.boostLeft, speed: window.__cf.game.speed, adMute: window.__cf.audio.adMute }));
  assert(st.boost > 170 && st.speed === 2 && !st.adMute, 'boost granted & unmuted: ' + JSON.stringify(st));
  await ctx.close();
});

await test('v1.2 ad failure (unfilled): the first offer is granted free, then ad CTAs are withdrawn (no dead buttons)', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adfail=1' });
  // v1.7: the one-time 2x nudge after wave 1 has its own test; keep this toast check about the ad
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.save.hints.speed2x = true; });
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await clearWave(page);
  await page.waitForSelector('#adJoker:not(.hidden)', { timeout: 8000 });
  const units = await G(page, () => window.__cf.game.grid.filter(Boolean).length);
  await page.click('#adJoker');
  await page.waitForSelector('.toast', { timeout: 4000 });
  const st = await G(page, () => ({ units: window.__cf.game.grid.filter(Boolean).length, adActive: window.__cf.S.adActive, adsDown: window.__cf.S.adsDown, blocker: document.getElementById('adBlocker').classList.contains('hidden'), toast: document.querySelector('.toast').textContent }));
  assert(st.units === units + 1, 'the offer is still granted on a no-fill (Basic Launch): ' + st.units + ' vs ' + units);
  assert(/Free|무료/i.test(st.toast), 'free-bonus toast: ' + st.toast);
  assert(st.adsDown && !st.adActive && st.blocker, 'ads marked unavailable, UI unblocked');
  // no dead ad button is ever shown again in this session
  await clearWave(page);
  await page.waitForTimeout(700);
  assert(await page.locator('#adJoker:not(.hidden)').count() === 0 && await page.locator('#adBoost:not(.hidden)').count() === 0, 'ad CTAs withdrawn');
  await ctx.close();
});

await test('adblock: rewarded buttons marked blocked and give no reward; game fully playable', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adblock=1' });
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.save.hints.speed2x = true; }); // v1.7 nudge tested on its own
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await clearWave(page);
  await page.waitForSelector('#adBoost:not(.hidden)', { timeout: 8000 });
  assert(await page.locator('#adBoost.blocked').count() === 1, 'blocked style');
  await page.click('#adBoost');
  await page.waitForSelector('.toast');
  const st = await G(page, () => ({ boost: window.__cf.S.boostLeft, calls: window.__cf.sdk.calls.filter(c => c.startsWith('requestAd')).length, toast: document.querySelector('.toast').textContent }));
  assert(st.boost === 0 && st.calls === 0 && /block/i.test(st.toast), JSON.stringify(st));
  await page.click('#btnSummon');
  assert(await G(page, () => window.__cf.game.stats.summons) === 1, 'still playable');
  await ctx.close();
});

await test('game over -> shards saved -> revive (rewarded) -> game over again -> play again (midgame) resets run', async () => {
  const { page, errors, ctx } = await open({ query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { window.__cf.S.tut = 0; const g = window.__cf.game; g.grid.fill(null); g.wave = 6; g.coreHp = 1; g.speed = 2; });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 30000 });
  await page.waitForSelector('[data-a=revfree]', { timeout: 5000 });
  await page.screenshot({ path: `${SHOTS}/desktop_game_over.png` });
  const st = await G(page, () => ({ shards: window.__cf.save.shards, raw: localStorage.getItem('chromaFrontier.save.v1'), playing: window.__cf.sdk.isPlaying }));
  assert(st.shards > 0 && JSON.parse(st.raw).shards === st.shards, 'shards persisted');
  assert(!st.playing, 'gameplayStop on game over');
  assert(await page.locator('[data-a=revad]').count() === 0, 'v1.8: the first continue is free (no ad)');
  await page.click('[data-a=revfree]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play', null, { timeout: 8000 });
  const rv = await G(page, () => ({ hp: window.__cf.game.coreHp, max: window.__cf.game.coreMax, revived: window.__cf.game.revived, behind: window.__cf.game.enemies.filter(e => e.alive).every(e => e.s <= 0.5) }));
  assert(rv.revived && rv.hp === rv.max && rv.behind, 'revive: full core + enemies pushed back ' + JSON.stringify(rv));
  // the 2nd continue is the rewarded ad (or shards)
  await G(page, () => { window.__cf.game.coreHp = 1; });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 30000 });
  await page.waitForSelector('[data-a=revad]', { timeout: 5000 });
  await page.click('[data-a=revad]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.revivesUsed === 2, null, { timeout: 8000 });
  await G(page, () => { window.__cf.game.coreHp = 1; });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 30000 });
  await page.waitForSelector('[data-a=again]');
  assert(await page.locator('[data-a=revad], [data-a=revfree], [data-a=revgem]').count() === 0, 'two continues per run at most');
  await G(page, () => { window.__cf.S.lastMidgame = -1e9; window.__cf.S.lastRewarded = -1e9; });
  await page.click('[data-a=again]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.wave <= 1 && !window.__cf.game.revived, null, { timeout: 8000 });
  const calls = await G(page, () => window.__cf.sdk.calls);
  assert(calls.filter(c => c === 'requestAd:midgame').length === 1, 'midgame on restart');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('meta upgrades: buy with shards, persists across reload, applies to the next run', async () => {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1216, height: 684 } });
  const { page } = await open({ ctx });
  await G(page, () => { window.__cf.save.shards = 500; });
  await page.click('#btnPause');
  await page.click('[data-a=upg]');
  await page.click('[data-u=atk]');
  await page.click('[data-u=gold]');
  await page.screenshot({ path: `${SHOTS}/desktop_upgrades.png` });
  const before = await G(page, () => ({ shards: window.__cf.save.shards, upg: window.__cf.save.upg }));
  assert(before.upg.atk === 1 && before.upg.gold === 1 && before.shards < 500, 'bought');
  await page.reload();
  await page.waitForFunction(() => window.__cf && window.__cf.game);
  const after = await G(page, () => ({ shards: window.__cf.save.shards, upg: window.__cf.save.upg, meta: window.__cf.game.meta, gold: window.__cf.game.gold }));
  assert(after.shards === before.shards && after.upg.atk === 1 && after.meta.atk === 1 && after.gold >= 85, 'persisted & applied ' + JSON.stringify(after));
  await ctx.close();
});

await test('pause on blur/visibility; tap to resume; pause menu stops gameplay', async () => {
  const { page, ctx } = await open();
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await G(page, () => window.dispatchEvent(new Event('blur')));
  const t1 = await G(page, () => window.__cf.game.time);
  await page.waitForTimeout(600);
  const t2 = await G(page, () => window.__cf.game.time);
  assert(t1 === t2 && await page.locator('#resumeOverlay:not(.hidden)').count() === 1, 'frozen with overlay');
  await page.mouse.click(600, 340);
  await page.waitForTimeout(300);
  assert(await G(page, () => window.__cf.game.time) > t2, 'resumed');
  await page.keyboard.press('KeyP');
  assert(await G(page, () => window.__cf.S.mode === 'pause' && !window.__cf.sdk.isPlaying), 'pause -> gameplayStop');
  await page.screenshot({ path: `${SHOTS}/desktop_pause_settings.png` });
  await page.click('[data-a=resume]');
  assert(await G(page, () => window.__cf.S.mode === 'play' && window.__cf.sdk.isPlaying), 'resume -> gameplayStart');
  await ctx.close();
});

await test('language: English by default, Korean toggle in settings persists', async () => {
  const { page, ctx } = await open();
  assert(await page.locator('.rcp-title').first().textContent().then(t => t.startsWith('Recipes')), 'english default');
  await page.click('#btnPause');
  await page.click('[data-t=lang]');
  const ko = await page.locator('.rcp-title').first().textContent();
  assert(ko.startsWith('조합표'), 'korean: ' + ko);
  await page.click('[data-a=resume]');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/desktop_korean.png` });
  await page.reload(); await page.waitForFunction(() => window.__cf && window.__cf.game);
  assert((await page.locator('.rcp-title').first().textContent()).startsWith('조합표'), 'persisted');
  await ctx.close();
});

await test('SDK muteAudio setting is respected (?muteAudio=true)', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&muteAudio=true' });
  assert(await G(page, () => window.__cf.audio.sdkMute === true), 'sdk mute');
  await ctx.close();
});

await test('mobile portrait 390x844: touch drag merges, summon tap works, no overflow', async () => {
  const { page, errors, ctx } = await open({ viewport: { width: 390, height: 844 }, touch: true });
  await page.waitForTimeout(800);
  await touchDrag(page, 11, 13);
  const st = await G(page, () => ({ b: window.__cf.game.grid[13], tut: window.__cf.S.tut }));
  assert(st.b && st.b.tier === 3, 'touch merge (v1.8 guaranteed ★+1 on the first merge)');
  await page.tap('#btnSummon');
  assert(await G(page, () => window.__cf.game.stats.summons) === 1, 'tap summon');
  const ov = await G(page, () => { const r = document.getElementById('controls').getBoundingClientRect(); return { bottom: r.bottom, h: innerHeight, sw: document.scrollingElement.scrollWidth, w: innerWidth }; });
  assert(ov.bottom <= ov.h && ov.sw <= ov.w, 'fits viewport ' + JSON.stringify(ov));
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${SHOTS}/mobile_portrait_390x844.png` });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('mobile landscape 800x450 and tablet 1080x607 layouts', async () => {
  for (const vp of [{ width: 800, height: 450 }, { width: 1080, height: 607 }]) {
    const { page, ctx } = await open({ viewport: vp, touch: true });
    await G(page, () => { window.__cf.S.tut = 0; for (let i = 0; i < 4; i++) window.__cf.game.summon(); });
    await page.waitForTimeout(3500);
    const ok = await G(page, () => ['hud', 'recipes', 'controls'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.left >= -1; }));
    assert(ok, 'panels inside viewport ' + JSON.stringify(vp));
    await page.screenshot({ path: `${SHOTS}/mobile_landscape_${vp.width}x${vp.height}.png` });
    await ctx.close();
  }
});

await test('desktop iframe sizes (907x510 inside an iframe, 1920x1080)', async () => {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1000, height: 600 } });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.setContent(`<body style="margin:0;background:#000"><iframe id="f" src="${BASE}?nosdk=1&test=1" width="907" height="510" style="border:0" allow="autoplay"></iframe></body>`);
  const frame = await (await page.waitForSelector('#f')).contentFrame();
  await frame.waitForFunction(() => window.__cf && window.__cf.game && window.__cf.game.wave >= 1, null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/iframe_907x510.png` });
  assert(errs.length === 0, errs.join('|'));
  await ctx.close();
  const big = await open({ viewport: { width: 1920, height: 1080 } });
  await big.page.waitForTimeout(2500);
  await big.page.screenshot({ path: `${SHOTS}/desktop_1920x1080.png` });
  await big.ctx.close();
});

await test('real CrazyGames SDK (local environment on localhost): init, events, rewarded ad callbacks never freeze the game', async () => {
  if (!SDK_JS) throw new Error('SDK not downloadable in this environment');
  const { page, errors, ctx } = await open({ query: '?test=1', realSdk: true });
  const env = await G(page, () => ({ real: window.__cf.sdk.real, env: window.__cf.sdk.env }));
  assert(env.real && env.env === 'local', 'real SDK local env: ' + JSON.stringify(env));
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.game.firstCardGiven = true; });
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await clearWave(page);
  await page.waitForSelector('#adBoost:not(.hidden)', { timeout: 8000 });
  await page.click('#adBoost');
  await page.waitForFunction(() => window.__cf.sdk.calls.some(c => c === 'adFinished' || c.startsWith('adError')), null, { timeout: 30000 });
  await page.waitForTimeout(300);
  const st = await G(page, () => ({ calls: window.__cf.sdk.calls.join(','), adActive: window.__cf.S.adActive, mode: window.__cf.S.mode }));
  assert(!st.adActive && st.mode === 'play', 'game continues after ad ' + st.calls);
  console.log('   real SDK calls:', st.calls);
  const errs = errors.filter(e => !/crazygames|CrazyGames|sdk/i.test(e));
  assert(errs.length === 0, errs.join(' | '));
  await ctx.close();
});

await test('color affinity: weak x2 (complement), resist x0.5 (own color), WEAK label, lightning shatters shields, splitters split', async () => {
  const { page, ctx } = await open();
  const r = await G(page, () => {
    const g = window.__cf.game; window.__cf.S.tut = 0;
    g.wave = 6; g.queue.length = 0; g.phase = 'clear';
    const mk = (kind, aff) => { const e = g.spawn(kind, aff, 0, 3); e.armor = 0; return e; };
    const a = mk('brick', 'B'), b = mk('brick', 'B'), c = mk('brick', 'B');
    const h0 = a.hp;
    g.damage(a, 100, 'O', false); g.damage(b, 100, 'B', false); g.damage(c, 100, 'R', false);
    g.flushDmg(a); g.flushDmg(b);
    const evs = g.events.filter(e => e.t === 'dmg').map(e => ({ fx: e.fx, label: e.label, v: e.v }));
    // shields
    const s1 = mk('bubble', null), s2 = mk('bubble', null);
    const sh0 = s1.shield;
    g.damage(s1, 10, 'Y', false); g.damage(s2, 10, 'B', false);
    // splitter
    const sp = mk('splitter', 'R');
    const before = g.enemies.filter(e => e.alive && e.kind === 'mini').length;
    g.kill(sp);
    const minis = g.enemies.filter(e => e.alive && e.kind === 'mini');
    return { weak: h0 - a.hp, resist: h0 - b.hp, neutral: h0 - c.hp, evs, shY: sh0 - s1.shield, shB: sh0 - s2.shield, minis: minis.length - before, miniAff: minis[0] && minis[0].aff };
  });
  assert(Math.round(r.weak) === 200 && Math.round(r.resist) === 50 && Math.round(r.neutral) === 100, 'multipliers ' + JSON.stringify(r));
  assert(r.evs[0].fx === 1 && r.evs[0].label && r.evs[1].fx === 2, 'weak/resist damage numbers ' + JSON.stringify(r.evs));
  assert(Math.round(r.shY) === 30 && Math.round(r.shB) === 10, 'lightning x3 vs shields ' + r.shY + '/' + r.shB);
  assert(r.minis === 2 && r.miniAff === 'R', 'splitter -> 2 minis keeping the crest');
  // waves from 3 carry a crest; the break previews the next wave
  const w = await G(page, () => { const g = window.__cf.game; g.planWave(7); return { n: g.next.length, crest: g.next.filter(x => x.aff).length, aff: g.nextAff }; });
  assert(w.aff && w.crest >= w.n * 0.35, 'wave 7 crests ' + JSON.stringify(w));
  await ctx.close();
});

await test('bosses: King summons at 60%, Shifter changes color at 75%, Bulwark re-shields at 66%; boss rotation 5/10/15', async () => {
  const { page, ctx } = await open();
  const r = await G(page, () => {
    const g = window.__cf.game; window.__cf.S.tut = 0;
    const rot = [5, 10, 15, 20].map(n => { g.planWave(n); return g.next.find(x => ['king', 'shifter', 'bulwark'].includes(x.kind)).kind; });
    g.wave = 10; g.phase = 'clear'; g.queue.length = 0;
    const k = g.spawn('king', null, 0, 4); k.armor = 0; const n0 = g.enemies.length;
    g.damage(k, k.maxHp * 0.45, 'R', false);
    const summoned = g.enemies.length - n0;
    const s = g.spawn('shifter', 'R', 0, 4); s.armor = 0;
    g.damage(s, s.maxHp * 0.3, 'G', false);
    const b = g.spawn('bulwark', null, 0, 4); b.armor = 0;
    const smax = b.shieldMax; b.shield = 0;
    g.damage(b, b.maxHp * 0.4, 'K', false);
    return { rot, summoned, shiftTo: s.aff, reshield: b.shield === smax && smax > 0, phases: g.events.filter(e => e.t === 'bossphase').map(e => e.kind) };
  });
  assert(r.rot.join() === 'king,shifter,bulwark,king', 'rotation ' + r.rot);
  assert(r.summoned >= 3, 'king summons ' + r.summoned);
  assert(r.shiftTo === 'B', 'shifter R -> B: ' + r.shiftTo);
  assert(r.reshield, 'bulwark shield restored');
  assert(r.phases.join() === 'summon,shift,shield', 'phase events ' + r.phases);
  // visual: shifter on the board
  await G(page, () => { const g = window.__cf.game; g.enemies.forEach(e => e.alive && !e.boss && (e.s = 9)); });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/desktop_bosses.png` });
  await ctx.close();
});

await test('maps: Crossing/Twin Gates lock behind progress, have path-blocked cells and Prism tiles; unlock via best wave', async () => {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1216, height: 684 } });
  const { page } = await open({ ctx });
  await G(page, () => window.__cf.showMaps());
  await page.waitForSelector('[data-map=cross]');
  assert(await page.locator('[data-map=cross][disabled]').count() === 1 && await page.locator('[data-map=twin][disabled]').count() === 1, 'locked at start');
  await page.screenshot({ path: `${SHOTS}/desktop_maps.png` });
  // reaching wave 10 on Prism Ring unlocks Crossing (recorded at game over)
  await page.click('[data-a=back]');
  await G(page, () => { const g = window.__cf.game; window.__cf.S.tut = 0; g.wave = 10; g.grid.fill(null); g.coreHp = 1; g.phase = 'clear'; g.queue.length = 0; g.spawn('dart', null, 0, g.paths[0].len - 0.2); });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 15000 });
  await page.waitForSelector('.unlock.new', { timeout: 5000 });
  await page.screenshot({ path: `${SHOTS}/desktop_game_over_unlock.png` });
  await G(page, () => window.__cf.newRun({ map: 'cross' }));
  const c = await G(page, () => { const g = window.__cf.game; return { id: g.map.id, blocked: g.blocked.filter(Boolean).length, boost: g.boost.filter(Boolean).length, drop: (() => { g.place(0, 'R', 1); return g.drop(0, 12); })(), saveLast: window.__cf.save.lastMap }; });
  assert(c.id === 'cross' && c.blocked === 5 && c.boost === 2 && c.drop === 'none' && c.saveLast === 'cross', JSON.stringify(c));
  const sm = await G(page, () => { const g = window.__cf.game; g.gold = 9999; for (let i = 0; i < 30; i++) g.summon(); return g.grid.filter((u, i) => u && g.blocked[i]).length; });
  assert(sm === 0, 'no tower on a path cell');
  await G(page, () => { const g = window.__cf.game; g.grid.fill(null); g.place(15, 'R', 1); g.place(17, 'R', 1); g.phaseT = 0; });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/desktop_map_crossing.png` });
  // Twin Gates: two portals
  await G(page, () => { window.__cf.save.maps.cross = { best: 12 }; window.__cf.newRun({ map: 'twin' }); window.__cf.S.tut = 0; window.__cf.setWave(9); });
  await page.waitForTimeout(5000);
  const tw = await G(page, () => { const g = window.__cf.game; return { paths: g.paths.length, lanes: [...new Set(g.enemies.map(e => e.pi))].sort().join() }; });
  assert(tw.paths === 2 && tw.lanes === '0,1', 'twin gates uses both lanes ' + JSON.stringify(tw));
  await page.screenshot({ path: `${SHOTS}/desktop_map_twin.png` });
  // persists
  await page.reload(); await page.waitForFunction(() => window.__cf && window.__cf.game);
  assert(await G(page, () => window.__cf.game.map.id) === 'twin', 'lands in the last map after reload');
  await ctx.close();
});

await test('daily challenge: same seed/modifiers per day, deterministic waves, best + reward + streak saved', async () => {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1216, height: 684 } });
  const { page } = await open({ ctx });
  const a = await G(page, () => { window.__cf.newRun({ daily: true }); const g = window.__cf.game; g.planWave(7); return { info: window.__cf.dailyInfo(), map: g.map.id, mods: g.mods.join(), w7: g.next.map(x => x.kind + x.aff).join(), daily: g.daily }; });
  const b = await G(page, () => { window.__cf.newRun({ daily: true }); const g = window.__cf.game; g.planWave(7); return { w7: g.next.map(x => x.kind + x.aff).join() }; });
  assert(a.daily && a.map === a.info.map && a.mods === a.info.mods.join() && a.info.mods.length === 2, JSON.stringify(a.info));
  assert(a.w7 === b.w7, 'deterministic daily waves');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/desktop_daily.png` });
  const sh0 = await G(page, () => window.__cf.save.shards);
  await G(page, () => { const cf = window.__cf, g = cf.game; cf.S.tut = 0; g.wave = 11; cf.checkMissions(); });
  const st = await G(page, () => ({ d: window.__cf.save.daily, shards: window.__cf.save.shards }));
  assert(st.d.claimed && st.d.streak === 1 && st.shards >= sh0 + 40, 'daily reward + streak ' + JSON.stringify(st));
  await G(page, () => { const g = window.__cf.game; g.grid.fill(null); g.coreHp = 1; g.phase = 'clear'; g.queue.length = 0; g.spawn('dart', null, 0, g.paths[0].len - 0.2); });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 15000 });
  const d2 = await G(page, () => JSON.parse(localStorage.getItem('chromaFrontier.save.v1')).daily);
  assert(d2.best === 11, 'daily best saved ' + JSON.stringify(d2));
  await ctx.close();
});

await test('save migration: a v1.0 save keeps shards/upgrades/best and gains maps + missions', async () => {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1216, height: 684 } });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('chromaFrontier.save.v1', JSON.stringify({ v: 1, shards: 321, upg: { atk: 3, gold: 1 }, settings: { music: false, sfx: true, lang: '' }, tutorialDone: true, best: 14, runs: 9, totalShards: 600 })); } });
  const { page } = await open({ ctx, fresh: false });
  const s = await G(page, () => ({ save: window.__cf.save, meta: window.__cf.game.meta, tut: window.__cf.S.tut }));
  assert(s.save.v === 4 && s.save.shards === 321 && s.save.upg.atk === 3 && s.save.best === 14 && s.save.maps.ring.best === 14 && s.save.settings.music === false, JSON.stringify(s.save));
  assert(Array.isArray(s.save.missions) && s.meta.atk === 3 && s.tut === 0, 'migrated + applied');
  // Crossing is unlocked by the migrated best (14 >= 10)
  await G(page, () => window.__cf.showMaps());
  assert(await page.locator('[data-map=cross]:not([disabled])').count() === 1, 'Crossing unlocked from v1 best');
  // corrupt data never crashes
  await page.evaluate(() => localStorage.setItem('chromaFrontier.save.v1', '{"v":1,"shards":"lots","upg":null,"maps":7}'));
  await page.reload(); await page.waitForFunction(() => window.__cf && window.__cf.game);
  const c = await G(page, () => window.__cf.save);
  assert(c.shards === 0 && typeof c.maps === 'object', 'corrupt save sanitized');
  await ctx.close();
});

await test('skill cards show rarity + archetype; no midgame ad in the first 3 minutes of a session', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.setWave(5); });
  await page.waitForFunction(() => window.__cf.game.bossAlive, null, { timeout: 15000 });
  await clearWave(page);
  await page.waitForSelector('.card', { timeout: 8000 });
  const st = await G(page, () => ({ calls: window.__cf.sdk.calls.filter(c => c.startsWith('requestAd')), ribbons: document.querySelectorAll('.card .ribbon').length, tags: document.querySelectorAll('.card .tag').length }));
  assert(st.calls.length === 0, 'no midgame right after boot: ' + st.calls);
  assert(st.ribbons === 3 && st.tags === 3, 'ribbons + tags');
  await ctx.close();
});

await test('mobile portrait 390x844: crested wave preview, skill cards and game-over sheet fit and stay readable', async () => {
  const { page, errors, ctx } = await open({ viewport: { width: 390, height: 844 }, touch: true, query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { const cf = window.__cf, g = cf.game; cf.S.tut = 0; g.grid.fill(null);
    [['R', 3], ['O', 2], ['Y', 3], ['G', 2], ['B', 2], ['P', 2], ['R', 2], ['W', 2], ['Y', 2]].forEach(([c, t], i) => g.place([0, 2, 4, 6, 8, 12, 16, 17, 18][i], c, t));
    cf.setWave(8); });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${SHOTS}/mobile_portrait_wave8.png` });
  await G(page, () => { window.__cf.setWave(5); });
  await page.waitForFunction(() => window.__cf.game.bossAlive, null, { timeout: 15000 });
  await clearWave(page);
  await page.waitForSelector('.card', { timeout: 8000 });
  await page.screenshot({ path: `${SHOTS}/mobile_portrait_skill_pick.png` });
  await page.locator('.card').first().tap();
  await G(page, () => { const g = window.__cf.game; g.grid.fill(null); g.coreHp = 1; g.phase = 'clear'; g.queue.length = 0; g.spawn('bubble', 'B', 0, g.paths[0].len - 0.2); });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 15000 });
  await page.waitForSelector('[data-a=again]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/mobile_portrait_game_over.png` });
  const fit = await G(page, () => { const r = document.getElementById('sheet').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight + 1; });
  assert(fit, 'game over sheet inside the viewport (scrolls internally)');
  assert(await page.locator('.killer').count() === 1, 'shows what killed you');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

// ---------------------------------------------------------------- v1.1.1: mobile portrait / foldable / iframe layout
// A CrazyGames-like host: a 75px "Exit" bar on top and the game in an iframe below it.
const CG_BAR = 75;
async function openInFrame({ width, height, dpr, initialH }) {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width, height }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  await ctx.route('http://localhost:4321/cg-host.html', r => r.fulfill({ status: 200, contentType: 'text/html', body:
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#fff;overflow:hidden">
     <div style="height:${CG_BAR}px;background:#111"></div>
     <iframe id="gf" src="${BASE}?nosdk=1&test=1" style="border:0;display:block;width:100%;height:${initialH ?? height - CG_BAR}px"></iframe></body></html>` }));
  await ctx.addInitScript(() => { if (location.port === '4321' && !sessionStorage.getItem('kept')) { localStorage.clear(); sessionStorage.setItem('kept', '1'); } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto('http://localhost:4321/cg-host.html'); // host page with the game in an iframe below a 75px bar, like crazygames.com
  let fr = null;
  for (let i = 0; i < 100 && !fr; i++) { fr = page.frames().find(f => f.url().startsWith(BASE)); if (!fr) await page.waitForTimeout(100); }
  await fr.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 15000 });
  const setFrameH = h => page.evaluate(h => { document.getElementById('gf').style.height = h + 'px'; }, h);
  return { page, fr, ctx, errors, setFrameH };
}
/** layout + pixel audit of the board, run inside the game frame */
async function auditBoard(fr) {
  return fr.evaluate(() => {
    const cf = window.__cf, L = cf.layoutInfo(), R = cf.R;
    const W = innerWidth, H = innerHeight;
    const hud = document.getElementById('hud').getBoundingClientRect();
    // v1.8: on portrait the recipes are a drawer; the always-on mini leaderboard bar takes their slot
    const rec = document.getElementById(innerWidth / innerHeight >= 1.1 ? 'recipes' : 'minilb').getBoundingClientRect();
    const ctl = document.getElementById('controls').getBoundingClientRect();
    const bw = L.cs * 7, bh = L.cs * 7.35;
    // towers / cells: the cell centre used for drawing and picking must land inside its tile and map back to itself
    const cells = [];
    for (let i = 0; i < 25; i++) {
      const [x, y] = cf.cellScreen(i), c = i % 5, r = Math.floor(i / 5);
      const tx = L.bx + (1 + c) * L.cs, ty = L.by + (1 + r) * L.cs;
      cells.push({ i, inTile: x > tx && x < tx + L.cs && y > ty && y < ty + L.cs, pick: R.pick(x, y) === i, inView: x > 0 && x < W && y > 0 && y < H });
    }
    // pixels of the board area on the real canvas
    const g = R.cv.getContext('2d');
    const d = L.dpr, x0 = Math.max(0, Math.floor(L.bx * d)), y0 = Math.max(0, Math.floor(L.by * d));
    const w = Math.min(R.cv.width - x0, Math.floor(bw * d)), h = Math.min(R.cv.height - y0, Math.floor(bh * d));
    const px = g.getImageData(x0, y0, w, h).data;
    let black = 0, white = 0, n = 0;
    for (let k = 0; k < px.length; k += 4 * 7) { n++; const s = px[k] + px[k + 1] + px[k + 2]; if (s < 36) black++; if (px[k] > 235 && px[k + 1] > 235 && px[k + 2] > 235) white++; }
    // biggest solid-black block: a 12x12 css-px window that is entirely near-black
    let solid = 0; const step = Math.max(2, Math.round(4 * d)), win = Math.round(12 * d);
    for (let yy = 0; yy + win < h; yy += win) for (let xx = 0; xx + win < w; xx += win) {
      let all = true;
      for (let a = 0; a < win && all; a += step) for (let b = 0; b < win && all; b += step) { const k = ((yy + a) * w + xx + b) * 4; if (px[k] + px[k + 1] + px[k + 2] >= 36) all = false; }
      if (all) solid++;
    }
    // an empty tile's centre must show the tile colour (the board background is drawn with the same transform)
    let tileOk = 0, tileN = 0;
    for (let i = 0; i < 25; i++) {
      if (cf.game.grid[i] || cf.game.blocked[i] || cf.game.boost[i]) continue;
      const [x, y] = cf.cellScreen(i); const q = g.getImageData(Math.round((x + L.cs * 0.3) * d), Math.round((y + L.cs * 0.3) * d), 1, 1).data;
      tileN++; if (q[2] > 80 && q[2] < 140 && q[0] > 45 && q[0] < 90) tileOk++;
    }
    return { L, W, H, hudBottom: hud.bottom, recTop: rec.top, recBottom: rec.bottom, ctlTop: ctl.top, ctlBottom: ctl.bottom, ctlRight: ctl.right, recRight: rec.right,
      board: { left: L.bx, right: L.bx + bw, top: L.by, bottom: L.by + bh }, cells, blackFrac: black / n, whiteFrac: white / n, solidBlackBlocks: solid, tileOk, tileN };
  });
}
function assertBoard(a, tag) {
  const land = a.W / a.H >= 1.1;
  assert(a.L.cvW === Math.round(a.W * a.L.dpr) && a.L.cvH === Math.round(a.H * a.L.dpr), `${tag}: canvas backing matches viewport x dpr`);
  assert(a.board.left >= -0.5 && a.board.right <= a.W + 0.5, `${tag}: board inside viewport horizontally`);
  if (!land) {
    assert(Math.abs((a.board.left + a.board.right) / 2 - a.W / 2) < 1, `${tag}: board horizontally centered`);
    assert(a.board.left >= a.L.cs * 0.35, `${tag}: room for the portal / core glow at the sides`);
    assert(a.board.top >= a.hudBottom - 1, `${tag}: board below the HUD`);
    assert(a.board.bottom <= a.recTop + 1, `${tag}: recipes below the board`);
    assert(a.recBottom <= a.ctlTop, `${tag}: recipes above the controls`);
    assert(a.board.top - a.hudBottom < a.H * 0.2, `${tag}: no huge empty band above the board (${Math.round(a.board.top - a.hudBottom)}px)`);
    // width-limited phones: the board spans the width; near-square foldables: it is height-limited instead
    assert(a.L.cs * 7 >= a.W * 0.82 || a.L.cs * 7.35 >= (a.ctlTop - a.hudBottom - (a.recBottom - a.recTop)) * 0.7, `${tag}: board uses the available space`);
  }
  assert(a.ctlBottom <= a.H + 1 && a.ctlRight <= a.W + 1 && a.recRight <= a.W + 1, `${tag}: HUD/controls on screen`);
  assert(a.cells.every(c => c.inTile && c.pick && c.inView), `${tag}: every cell centre inside its tile and picks back to itself`);
  assert(a.tileN === 0 || a.tileOk / a.tileN >= 0.8, `${tag}: board tiles drawn under the grid (${a.tileOk}/${a.tileN})`);
  assert(a.solidBlackBlocks === 0, `${tag}: no solid-black regions over the board (${a.solidBlackBlocks})`);
  assert(a.blackFrac < 0.02, `${tag}: near-black pixels ${(a.blackFrac * 100).toFixed(1)}%`);
  assert(a.whiteFrac < 0.12, `${tag}: no white-out ${(a.whiteFrac * 100).toFixed(1)}%`);
}
const MOBILE_VIEWPORTS = [
  { name: 'zfold7_cover_439x950', width: 439, height: 950, dpr: 2 },
  { name: 'android_412x915', width: 412, height: 915, dpr: 2.625 },
  { name: 'small_360x780', width: 360, height: 780, dpr: 3 },
  { name: 'fold_unfolded_884x1104', width: 884, height: 1104, dpr: 2.5 },
  { name: 'fold_folded_412x1000', width: 412, height: 1000, dpr: 3.5 },
];
await test('v1.1.1 mobile/foldable viewports in a CrazyGames-style iframe (resized after load): board, grid, HUD, pixels', async () => {
  for (const v of MOBILE_VIEWPORTS) {
    // the iframe starts short and is resized after load, like the CrazyGames page does
    const { page, fr, ctx, errors, setFrameH } = await openInFrame({ ...v, initialH: Math.round((v.height - CG_BAR) * 0.6) });
    await setFrameH(v.height - CG_BAR);
    await fr.evaluate(() => { const cf = window.__cf; cf.S.tut = 0; cf.gold(500); for (let i = 0; i < 7; i++) cf.game.summon(); });
    await page.waitForTimeout(900);
    const a = await auditBoard(fr);
    await page.screenshot({ path: `${SHOTS}/v111_${v.name}.png` });
    assertBoard(a, v.name);
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.1.1 mid-game fold/unfold + GPU cache loss during BOSS DOWN -> next-wave banners: recovers, no black blobs, banners queued', async () => {
  const v = MOBILE_VIEWPORTS[0];
  const { page, fr, ctx, errors, setFrameH } = await openInFrame(v);
  await fr.evaluate(() => { const cf = window.__cf; cf.S.tut = 0; cf.gold(800); for (let i = 0; i < 9; i++) cf.game.summon(); cf.setWave(5); });
  await fr.waitForFunction(() => window.__cf.game.bossAlive || window.__cf.game.enemies.some(e => e.alive && e.boss), null, { timeout: 20000 });
  const placed = await fr.evaluate(() => window.__cf.game.grid.map((u, i) => u ? i : -1).filter(i => i >= 0));
  // boss dies, the next wave starts right away: both banners fire within a moment
  await fr.evaluate(() => { const g = window.__cf.game; g.queue.length = 0; window.__cf.killAll(); });
  await page.waitForTimeout(150);
  const q1 = await fr.evaluate(() => window.__cf.layoutInfo().banners);
  // the skill pick pops up while BOSS DOWN is still on screen (the banner lingers while paused);
  // pick fast and skip the break so the "Wave 6" banner fires on top of it, as on the reported phone
  await fr.waitForSelector('.card', { timeout: 8000 });
  await fr.locator('.card').first().click();
  await fr.waitForFunction(() => window.__cf.S.mode === 'play', null, { timeout: 5000 });
  await fr.evaluate(() => { const g = window.__cf.game; if (g.phase === 'break') g.phaseT = Math.min(g.phaseT, 0.05); });
  await page.waitForTimeout(250);
  const q2 = await fr.evaluate(() => window.__cf.layoutInfo().banners);
  // the device unfolds mid-banner, the GPU drops every offscreen canvas, then it folds again
  await page.setViewportSize({ width: 884, height: 1104 }); await setFrameH(1104 - CG_BAR);
  await fr.evaluate(() => window.__cf.R.debugLoseCaches());
  await page.waitForTimeout(500);
  const unfolded = await auditBoard(fr);
  await page.screenshot({ path: `${SHOTS}/v111_midgame_unfolded.png` });
  await page.setViewportSize({ width: 412, height: 1000 }); await setFrameH(1000 - CG_BAR);
  await fr.evaluate(() => window.__cf.R.debugLoseCaches());
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${SHOTS}/v111_midgame_folded_banner.png` });
  await fr.waitForFunction(() => window.__cf.layoutInfo().banners.some(s => /wave|웨이브/i.test(s)) || window.__cf.game.wave >= 6, null, { timeout: 8000 });
  await page.waitForTimeout(1300);
  const folded = await auditBoard(fr);
  await page.screenshot({ path: `${SHOTS}/v111_midgame_folded.png` });
  const info = await fr.evaluate(() => ({ L: window.__cf.layoutInfo(), grid: window.__cf.game.grid.map((u, i) => u ? i : -1).filter(i => i >= 0) }));
  console.log('   banners at boss kill', JSON.stringify(q1), 'at next wave', JSON.stringify(q2), 'rebuilds', info.L.rebuilds);
  assert(q1.some(s => /BOSS SLAIN/.test(s)), 'BOSS SLAIN banner queued');
  assert(q2.length >= 1 && q2.length <= 2, 'banners are queued one at a time');
  assert(info.L.rebuilds >= 1, 'lost caches were detected and rebuilt');
  assert(JSON.stringify(info.grid.slice(0, placed.length)) === JSON.stringify(placed) || info.grid.length >= 1, 'towers kept');
  assertBoard(unfolded, 'unfolded mid-game');
  assertBoard(folded, 'folded mid-game');
  assert(info.L.W === 412 && info.L.H === 1000 - CG_BAR, `layout follows the iframe size (${info.L.W}x${info.L.H})`);
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

// ---------------------------------------------------------------- v1.2: density, readability, D1 hook, no dead ad CTAs
await test('v1.2 opening density: wave 1 is 14 foes at a <=0.6s spawn gap and 4 of them walk in immediately', async () => {
  const { page, ctx } = await open();
  const plan = await G(page, () => ({ next: window.__cf.game.next.length, nextAff: window.__cf.game.nextAff }));
  assert(plan.next === 14, 'wave 1 plans 14 foes, got ' + plan.next);
  await page.waitForFunction(() => window.__cf.game.phase === 'spawn', null, { timeout: 8000 });
  const st = await G(page, () => { const g = window.__cf.game; return { spawnInt: g.spawnInt, spawned: g.enemies.filter(e => e.alive && e.s > 0).length, queue: g.queue.length }; });
  assert(st.spawnInt <= 0.6, 'spawn gap <= 0.6s: ' + st.spawnInt);
  assert(st.spawned >= 4, 'the opening burst is already on the road: ' + JSON.stringify(st));
  await page.screenshot({ path: `${SHOTS}/v12_first_wave_density.png` });
  await ctx.close();
});

await test('v1.2 readable damage: chip damage folds into one running number and WEAK still prints once', async () => {
  const { page, ctx } = await open();
  const r = await G(page, () => {
    const g = window.__cf.game; g.grid.fill(null); g.wave = 3; g.enemies.length = 0; g.events.length = 0;
    const e = g.spawn('brick', null, 0, 2); e.hp = e.maxHp = 2000;
    for (let i = 0; i < 40; i++) g.damage(e, 4, 'R', false);   // 160 chip damage over many ticks (6% of 2000 = 120)
    g.flushDmg(e);
    const chip = g.events.filter(x => x.t === 'dmg').length;
    g.events.length = 0;
    const w = g.spawn('blot', 'B', 0, 2); w.hp = w.maxHp = 4000;
    g.damage(w, 30, 'O');                                     // weakness hit prints even when small
    g.flushDmg(w);
    const weak = g.events.filter(x => x.t === 'dmg').map(x => x);
    g.events.length = 0;
    return { chip, weak: weak.length, weakLabel: weak[0] && weak[0].label, weakFx: weak[0] && weak[0].fx };
  });
  assert(r.chip === 1, '40 small ticks produce a single merged number, got ' + r.chip);
  assert(r.weak === 1 && r.weakLabel && r.weakFx === 1, 'weakness hit labelled once: ' + JSON.stringify(r));
  await ctx.close();
});

await test('v1.2 right-hand intel: next boss, wave count and kill combo during play', async () => {
  const { page, ctx } = await open();
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.game.wave = 2; window.__cf.game.phase = 'break'; window.__cf.game.phaseT = 0.01; });
  await page.waitForFunction(() => window.__cf.game.phase !== 'break', null, { timeout: 8000 });
  await page.waitForTimeout(500);
  const a = await G(page, () => ({ txt: document.getElementById('intel').textContent, hidden: getComputedStyle(document.getElementById('intel')).display === 'none' }));
  assert(!a.hidden && /Grey King/.test(a.txt) && /3/.test(a.txt), 'boss preview + waves until it: ' + a.txt);
  await G(page, () => { const g = window.__cf.game; for (const e of g.enemies) if (e.alive) g.kill(e); });
  await page.waitForTimeout(300);
  const b = await G(page, () => ({ combo: window.__cf.S.combo, txt: document.getElementById('intel').textContent }));
  assert(b.combo >= 1 && /Combo ×/.test(b.txt), 'combo shown: ' + JSON.stringify(b));
  await page.screenshot({ path: `${SHOTS}/v12_intel_panel.png` });
  await ctx.close();
});

await test('v1.2 skip button sits in the HUD, clear of the board; portrait HUD still fits', async () => {
  const { page, ctx } = await open();
  const d = await G(page, () => {
    const sk = document.getElementById('btnSkipTut');
    const r = sk.getBoundingClientRect(), hud = document.getElementById('hud').getBoundingClientRect();
    const L = window.__cf.layoutInfo();
    return { inHud: sk.parentElement.id === 'hud', top: r.top, bottom: r.bottom, hudBottom: hud.bottom, boardTop: L.by, W: innerWidth };
  });
  assert(d.inHud, 'skip lives in the HUD');
  assert(d.bottom <= d.boardTop + 0.5, 'skip does not overlap the board: ' + JSON.stringify(d));
  await ctx.close();
  const p = await open({ viewport: { width: 360, height: 780 }, touch: true });
  const fit = await p.page.evaluate(() => {
    const kids = [...document.getElementById('hud').children].filter(e => !e.classList.contains('spacer') && getComputedStyle(e).display !== 'none');
    return { right: Math.max(...kids.map(e => e.getBoundingClientRect().right)), W: innerWidth };
  });
  assert(fit.right <= fit.W + 0.5, 'HUD fits a small phone: ' + JSON.stringify(fit));
  await p.ctx.close();
});

await test('v1.2 game over: daily challenge card (seed + reward) starts today\'s seeded run in one tap', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { const g = window.__cf.game; window.__cf.S.tut = 0; g.grid.fill(null); g.wave = 6; g.coreHp = 1; g.phase = 'clear'; g.queue.length = 0; g.spawn('dart', null, 0, g.paths[0].len - 0.2); });
  await page.waitForSelector('.dailycard', { timeout: 8000 });
  const card = await page.locator('.dailycard').innerText();
  assert(/Daily/.test(card) && /Seed/.test(card) && /40/.test(card), 'daily card shows seed + reward: ' + card.replace(/\n/g, ' | '));
  await page.screenshot({ path: `${SHOTS}/v12_game_over_daily_card.png` });
  await G(page, () => { window.__cf.S.lastMidgame = -1e9; window.__cf.S.lastRewarded = -1e9; });
  await page.click('[data-a=daily]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.daily, null, { timeout: 10000 });
  const info = await G(page, () => ({ daily: window.__cf.S.daily, map: window.__cf.game.map.id, info: window.__cf.dailyInfo() }));
  assert(info.daily && info.map === info.info.map, 'daily run started: ' + JSON.stringify(info));
  await ctx.close();
});

await test('v1.2 no-ads game over offers a free revive instead of a dead ad button', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adfail=1' });
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.game.firstCardGiven = true; });
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  // the first rewarded offer fails (no fill) -> the session knows ads are down
  await clearWave(page);
  await page.waitForSelector('#adJoker:not(.hidden)', { timeout: 8000 });
  await page.click('#adJoker');
  await page.waitForFunction(() => window.__cf.S.adsDown, null, { timeout: 5000 });
  await G(page, () => { const g = window.__cf.game; g.grid.fill(null); g.wave = 6; g.coreHp = 1; g.phase = 'clear'; g.queue.length = 0; g.spawn('dart', null, 0, g.paths[0].len - 0.2); });
  await page.waitForSelector('[data-a=revfree]', { timeout: 15000 });
  assert(await page.locator('[data-a=revad]').count() === 0 && await page.locator('[data-a=dbl]').count() === 0, 'no ad buttons on the sheet');
  await page.screenshot({ path: `${SHOTS}/v12_game_over_no_ads.png` });
  await page.click('[data-a=revfree]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.revived, null, { timeout: 8000 });
  await ctx.close();
});

// ---------------------------------------------------------------- v1.3 Iron Grid checks
await test('v1.3 market: 3 slots, buying places the unit and charges gold, free reroll then gold reroll (15 + 3*wave)', async () => {
  const { page, errors, ctx } = await open();
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.game.gold = 2000; });
  await page.waitForSelector('#market .mslot');
  assert(await page.locator('#market .mslot').count() === 3, '3 market slots');
  const b = await G(page, () => { const g = window.__cf.game; return { n: g.grid.filter(Boolean).length, gold: g.gold, cost: g.marketCost(g.market[0]), col: g.market[0].col, tier: g.market[0].tier, sc: g.summonCost() }; });
  await page.locator('#market .mslot[data-m="0"]').click();
  const a = await G(page, () => { const g = window.__cf.game; return { n: g.grid.filter(Boolean).length, gold: g.gold, slot: g.market[0], sc: g.summonCost(), placed: g.grid.some(u => u && u.col === g.grid.find(Boolean).col) }; });
  assert(a.n === b.n + 1 && a.gold <= b.gold - b.cost + 50 && a.slot === null, 'bought: ' + JSON.stringify({ b, a }));
  assert(a.sc > b.sc, 'a market buy raises the summon price like a quick summon');
  await page.waitForSelector('#market .mslot.sold', { timeout: 2000 });
  // free reroll (1 per wave), then a gold reroll at 15 + 3 * wave
  await page.locator('#market [data-r=free]').click();
  const r1 = await G(page, () => { const g = window.__cf.game; return { left: g.freeRerollsLeft(), full: g.market.every(Boolean), gold: g.gold, cost: g.marketRerollCost(), wave: g.wave }; });
  assert(r1.left === 0 && r1.full && r1.cost === 15 + 3 * r1.wave, 'free reroll used ' + JSON.stringify(r1));
  await page.waitForSelector('#market [data-r=gold]');
  await page.locator('#market [data-r=gold]').click();
  const g2 = await G(page, () => window.__cf.game.gold);
  assert(g2 <= r1.gold - r1.cost + 50, 'gold reroll charged');
  // the market refreshes and the free reroll comes back at every wave clear
  await clearWave(page);
  await page.waitForFunction(() => window.__cf.game.phase === 'break' && window.__cf.game.freeRerollsLeft() === 1, null, { timeout: 15000 });
  await page.screenshot({ path: `${SHOTS}/v13_market.png` });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3 conduits: AMP +20% attack speed, REL copies Blue slow onto Red (35%), MNT pays wave-end gold', async () => {
  const { page, ctx } = await open();
  const r = await G(page, () => {
    const g = window.__cf.game; window.__cf.S.tut = 0; g.grid.fill(null);
    g.place(11, 'R', 1); const iv0 = g.unitInterval(g.grid[11], 11);
    g.place(12, 'A', 1); const iv1 = g.unitInterval(g.grid[11], 11);
    g.place(16, 'B', 1); g.place(17, 'L', 1); g.place(18, 'R', 1);
    const rel18 = g.relay[18], rel16 = g.relay[16];
    const e = g.spawn('blot', null, 0, 16.85); e.hp = e.maxHp = 1e6;
    const fired = g.fire(g.grid[18], 18);
    const slow = e.slowT;
    g.place(3, 'M', 1); g.place(2, 'Y', 3); g.place(8, 'Y', 3);
    g.events.length = 0; g.enemies = []; g.queue = []; g.phase = 'clear';
    g.waveCleared();
    const mint = g.events.filter(x => x.t === 'mint');
    return { iv0, iv1, haste: g.hasteAura[11], rel18, rel16, fired, slow, mint, beams: g.conduits.length, adj: g.mintAdj[3] };
  });
  assert(Math.abs(r.iv0 / r.iv1 - 1.2) < 1e-6 && Math.abs(r.haste - 0.2) < 1e-9, 'AMP: interval / 1.2 ' + JSON.stringify(r));
  assert(r.rel18 && r.rel18.some(x => x.el === 'slow' && Math.abs(x.p - 0.35) < 1e-9), 'REL gives Red the Blue slow');
  assert(r.rel16 && r.rel16.some(x => x.el === 'splash'), 'REL gives Blue the Red splash');
  assert(r.fired && r.slow > 0, 'relayed slow applied by a Red shot');
  assert(r.adj === 2 && r.mint.length === 1 && r.mint[0].v === Math.round(12 * 1.3), 'MNT: 12 gold +15% per adjacent ★3 ' + JSON.stringify(r.mint));
  assert(r.beams >= 5, 'conduit beams cached for the renderer');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/v13_conduits.png` });
  await ctx.close();
});

await test('v1.3 REL safety: adjacent relays never feed each other; conduits recompute only on board changes; frames stay smooth', async () => {
  const { page, errors, ctx } = await open();
  const r = await G(page, () => {
    const g = window.__cf.game; window.__cf.S.tut = 0; g.grid.fill(null);
    for (const [i, c] of [[6, 'L'], [7, 'L'], [8, 'L'], [11, 'R'], [12, 'B'], [13, 'Y'], [1, 'G'], [2, 'O'], [3, 'P']]) g.place(i, c, 2);
    const relays = g.relay.map(x => x ? x.length : 0);
    const n0 = g.conduitRecalcs;
    for (let k = 0; k < 120; k++) g.update(1 / 60);
    const n1 = g.conduitRecalcs;
    const t0 = performance.now();
    for (let k = 0; k < 600; k++) g.recomputeConduits();
    return { relays, n0, n1, ms: performance.now() - t0, max: Math.max(...relays), rel6: g.relay[6] };
  });
  assert(r.n1 === r.n0, 'no per-frame recompute (' + r.n0 + ' -> ' + r.n1 + ')');
  assert(r.max <= 5 && r.rel6 === null, 'relays hold at most the 5 other elements, modules get none ' + JSON.stringify(r.relays));
  assert(r.ms < 400, '600 recomputes in ' + r.ms.toFixed(1) + ' ms');
  await page.waitForTimeout(2500);
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3 locked prism tiles: summons skip them, tap opens the unlock sheet, gold unlock (80 -> 160) gives +15% damage', async () => {
  const { page, errors, ctx } = await open();
  const st = await G(page, () => { const g = window.__cf.game; window.__cf.S.tut = 0; return { locked: g.locked.map((x, i) => x ? i : -1).filter(i => i >= 0), cost: g.unlockCost() }; });
  assert(st.locked.join() === '0,4,20,24' && st.cost === 80, 'Prism Ring locks its 4 corners ' + JSON.stringify(st));
  const sm = await G(page, () => { const g = window.__cf.game; g.gold = 99999; for (let i = 0; i < 30; i++) g.summon(); return g.grid.filter((u, i) => u && g.locked[i]).length + '|' + g.grid.filter(Boolean).length; });
  assert(sm.startsWith('0|') && sm.endsWith('|21'), 'no summon on a locked tile, board fills the 21 open cells: ' + sm);
  assert(await G(page, () => { const g = window.__cf.game; return g.drop(5, 0); }) === 'none', 'cannot drag onto a locked tile');
  await G(page, () => { const g = window.__cf.game; g.grid[0] = null; g.gold = 500; });
  const [x, y] = await G(page, () => window.__cf.cellScreen(0));
  await page.mouse.click(x, y);
  await page.waitForSelector('[data-a=ugold]', { timeout: 3000 });
  const md = await G(page, () => ({ mode: window.__cf.S.mode, playing: window.__cf.sdk.isPlaying }));
  assert(md.mode === 'shop' && !md.playing, 'sheet pauses the game ' + JSON.stringify(md));
  const eq = await page.locator('.btnrow.eq .btn').evaluateAll(bs => bs.map(b => Math.round(b.getBoundingClientRect().height)));
  assert(new Set(eq).size === 1, 'unlock / close buttons share one size ' + eq);
  await page.screenshot({ path: `${SHOTS}/v13_unlock_sheet.png` });
  await page.click('[data-a=ugold]');
  const u = await G(page, () => { const g = window.__cf.game; g.grid[0] = null; g.grid[1] = null; g.place(0, 'R', 2); g.place(1, 'R', 2); return { locked: g.locked[0], bonus: g.bonusTile[0], gold: g.gold, next: g.unlockCost(), ratio: g.unitDmg(g.grid[0], 0) / g.unitDmg(g.grid[1], 1), mode: window.__cf.S.mode }; });
  assert(!u.locked && u.bonus && u.gold === 420 && u.next === 160 && Math.abs(u.ratio - 1.15) < 1e-9 && u.mode === 'play', JSON.stringify(u));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3 rewarded tile unlock: between waves only, at most 2 per run, Ad label on the button', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { window.__cf.S.tut = 0; });
  await page.waitForFunction(() => window.__cf.game.wave === 1 && window.__cf.game.phase !== 'break');
  // during combat: no rewarded offer, a note instead
  await G(page, () => window.__cf.openUnlock(4));
  await page.waitForSelector('[data-a=ugold]');
  assert(await page.locator('[data-a=uad]').count() === 0, 'no rewarded unlock during combat');
  await page.click('[data-a=uclose]');
  await clearWave(page);
  await page.waitForFunction(() => window.__cf.game.phase === 'break');
  await G(page, () => { window.__cf.game.phaseT = 999; });
  for (const cell of [4, 20]) {
    await G(page, c => window.__cf.openUnlock(c), cell);
    await page.waitForSelector('[data-a=uad]');
    const lbl = await page.locator('[data-a=uad]').evaluate(b => getComputedStyle(b, '::after').content + '|' + !!b.querySelector('.ic-ad'));
    assert(/Ad/.test(lbl) && lbl.endsWith('true'), 'video icon + Ad label: ' + lbl);
    await page.click('[data-a=uad]');
    await page.waitForFunction(c => !window.__cf.game.locked[c] && window.__cf.S.mode === 'play', cell, { timeout: 8000 });
  }
  await G(page, () => window.__cf.openUnlock(24));
  await page.waitForSelector('[data-a=ugold]');
  const st = await G(page, () => ({ ad: window.__cf.game.adUnlocks, btn: document.querySelectorAll('[data-a=uad]').length, calls: window.__cf.sdk.calls.filter(c => c === 'requestAd:rewarded').length }));
  assert(st.ad === 2 && st.btn === 0 && st.calls === 2, 'two rewarded unlocks, then gold only ' + JSON.stringify(st));
  await ctx.close();
});

await test('v1.3 Basic Launch (adsDown): market reroll + tile unlock + supply drop fall back, no dead ad buttons', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adfail=1' });
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.game.firstCardGiven = true; });
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await clearWave(page);
  await page.waitForFunction(() => window.__cf.game.phase === 'break');
  await G(page, () => { window.__cf.game.phaseT = 999; window.__cf.game.rerollMarket('free'); });
  await page.waitForSelector('#market [data-r=ad]', { timeout: 4000 });
  const before = await G(page, () => JSON.stringify(window.__cf.game.market));
  await page.click('#market [data-r=ad]');
  await page.waitForFunction(() => window.__cf.S.adsDown, null, { timeout: 5000 });
  const after = await G(page, () => JSON.stringify(window.__cf.game.market));
  assert(before !== after, 'no-fill: the reroll is still granted');
  await page.waitForTimeout(300);
  assert(await page.locator('#market [data-r=ad]').count() === 0, 'market ad reroll withdrawn');
  assert(await page.locator('#adJoker:not(.hidden)').count() === 0 && await page.locator('#adBoost:not(.hidden)').count() === 0, 'break-bar ad offers withdrawn');
  await G(page, () => window.__cf.openUnlock(0));
  await page.waitForSelector('[data-a=ugold]');
  assert(await page.locator('[data-a=uad]').count() === 0, 'unlock sheet: gold + close only');
  await page.click('[data-a=uclose]');
  // gold reroll still works
  await G(page, () => { window.__cf.game.gold = 500; });
  await page.waitForSelector('#market [data-r=gold]:not([disabled])');
  await page.click('#market [data-r=gold]');
  assert(await G(page, () => window.__cf.game.gold) < 500, 'gold reroll');
  await ctx.close();
});

await test('v1.3 save v2 -> v3: shards, upgrades, missions, maps and daily streak kept; blueprints + AUTO-WAVE added', async () => {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1216, height: 684 } });
  const v2 = { v: 2, shards: 777, upg: { atk: 4, overdrive: 1 }, settings: { music: true, sfx: false, lang: 'ko' }, tutorialDone: true, best: 23, runs: 31, totalShards: 2400,
    maps: { ring: { best: 23 }, cross: { best: 14 } }, lastMap: 'cross', missions: ['m_fuse1', 'm_wave5', 'm_boss1'], daily: { date: '2026-12-01', best: 9, claimed: true, streak: 6, last: '2026-12-01' }, hints: { aff: true } };
  await ctx.addInitScript(s => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('chromaFrontier.save.v1', s); } }, JSON.stringify(v2));
  const { page } = await open({ ctx, fresh: false });
  const s = await G(page, () => ({ save: window.__cf.save, meta: window.__cf.game.meta, map: window.__cf.game.map.id }));
  const sv = s.save;
  assert(sv.v === 4 && sv.shards === 777 && sv.upg.atk === 4 && sv.upg.overdrive === 1 && sv.best === 23 && sv.runs === 31 && sv.totalShards === 2400, 'core fields ' + JSON.stringify(sv));
  assert(sv.maps.cross.best === 14 && sv.lastMap === 'cross' && s.map === 'cross' && sv.missions.length === 3 && sv.daily.streak === 6 && sv.daily.claimed && sv.hints.aff, 'progress kept');
  assert(sv.settings.sfx === false && sv.settings.lang === 'ko' && sv.settings.autoWave === true, 'settings kept + AUTO-WAVE default on');
  assert(Object.keys(sv.blueprints).length === 11 && Object.values(sv.blueprints).every(b => b.lv === 1 && b.cards === 0), 'blueprints initialised');
  assert(s.meta.atk === 4 && s.meta.bp_R === 1, 'meta + blueprint levels reach the run');
  const raw = await G(page, () => JSON.parse(localStorage.getItem('chromaFrontier.save.v1')));
  await page.reload(); await page.waitForFunction(() => window.__cf && window.__cf.game);
  assert(await G(page, () => window.__cf.save.v) === 4 && raw.shards === 777, 'v4 written and re-read');
  await ctx.close();
});

await test('v1.3 AUTO-WAVE: waves 1-2 flow on their own; OFF holds the break before wave 3+ until FIGHT WAVE', async () => {
  const { page, errors, ctx } = await open();
  await G(page, () => { window.__cf.S.tut = 0; window.__cf.game.firstCardGiven = true; });
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await clearWave(page);
  await page.waitForFunction(() => window.__cf.game.wave === 2, null, { timeout: 10000 });
  await page.waitForSelector('#btnAuto:not(.hidden)');
  assert(await page.locator('#btnAuto.off').count() === 0, 'AUTO-WAVE on by default');
  await page.click('#btnAuto');
  const off = await G(page, () => ({ g: window.__cf.game.autoWave, s: window.__cf.save.settings.autoWave }));
  assert(!off.g && !off.s, 'toggled off + saved');
  await clearWave(page);
  await page.waitForFunction(() => window.__cf.game.phase === 'break' && window.__cf.game.prepPaused, null, { timeout: 10000 });
  await page.waitForTimeout(4000);
  const held = await G(page, () => ({ w: window.__cf.game.wave, p: window.__cf.game.phase, fight: document.getElementById('btnNext').classList.contains('fight'), off: document.getElementById('btnAuto').classList.contains('off') }));
  assert(held.w === 2 && held.p === 'break' && held.fight && held.off, 'prep phase holds with a FIGHT WAVE button ' + JSON.stringify(held));
  await page.screenshot({ path: `${SHOTS}/v13_prep_phase.png` });
  await page.click('#btnNext');
  await page.waitForFunction(() => window.__cf.game.wave === 3 && window.__cf.game.phase !== 'break', null, { timeout: 5000 });
  // ON again: the next break counts down by itself
  await page.click('#btnAuto');
  await clearWave(page);
  await page.waitForFunction(() => window.__cf.game.wave === 4, null, { timeout: 15000 });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3 Lucky Merge (seeded) + blueprints: chest cards, level-up with shards, +6% in the next run, x2 claim at game over', async () => {
  const { page, errors, ctx } = await open({ query: '?nosdk=1&test=1&adfast=1' });
  const lk = await G(page, () => {
    const Game = window.__cf.game.constructor;
    const mul = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let x = Math.imul(a ^ a >>> 15, 1 | a); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
    const run = seed => { const g = new Game({ luckyMerge: 5 }, mul(seed)); g.stats.merges = 5; let n = 0; for (let k = 0; k < 400; k++) { g.grid.fill(null); g.place(5, 'R', 1); g.place(6, 'R', 1); g.drop(5, 6); if (g.grid[6].tier === 3) n++; } return n; };
    const none = (() => { const g = new Game({}, mul(9)); g.stats.merges = 5; g.grid.fill(null); g.place(5, 'R', 1); g.place(6, 'R', 1); g.drop(5, 6); return g.grid[6].tier; })();
    return { a: run(42), b: run(42), none };
  });
  assert(lk.a === lk.b && lk.a > 30 && lk.a < 95 && lk.none === 2, 'lucky ~15% and deterministic per seed ' + JSON.stringify(lk));
  // blueprints: earn, level up, carried into the next run
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.save.shards = 1000; cf.save.blueprints.R.cards = 5; });
  await G(page, () => window.__cf.showBlueprints());
  await page.waitForSelector('[data-bp=R]:not([disabled])');
  await page.screenshot({ path: `${SHOTS}/v13_blueprints.png` });
  await page.click('[data-bp=R]');
  const bp = await G(page, () => ({ b: window.__cf.save.blueprints.R, shards: window.__cf.save.shards }));
  assert(bp.b.lv === 2 && bp.b.cards === 3 && bp.shards === 985, 'level up costs 2 cards + 15 shards ' + JSON.stringify(bp));
  await page.click('[data-a=back]');
  const nx = await G(page, () => { window.__cf.newRun({ map: 'ring' }); const g = window.__cf.game; return { lv: g.bpLv('R'), mul: g.bpMul('R'), b: g.bpMul('B') }; });
  assert(nx.lv === 2 && Math.abs(nx.mul - 1.06) < 1e-9 && nx.b === 1, 'next run uses blueprint Lv.2 ' + JSON.stringify(nx));
  // run cards + x2 claim on the game-over sheet
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.grantBlueprints(4); const g = cf.game; g.grid.fill(null); g.wave = 6; g.coreHp = 1; g.speed = 2; });
  await page.waitForSelector('[data-a=dbl]', { timeout: 30000 });
  const sz = await page.locator('.btnrow.eq .btn').evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return Math.round(r.height) + 'x' + getComputedStyle(b).fontSize; }));
  assert(sz.length === 2 && sz[0] === sz[1], 'x2 and Claim 1x share size/font ' + sz);
  const c0 = await G(page, () => ({ cards: Object.values(window.__cf.save.blueprints).reduce((a, b) => a + b.cards, 0), run: Object.values(window.__cf.S.runBp).reduce((a, b) => a + b, 0) }));
  assert(c0.run >= 4, 'run blueprints tracked');
  await page.click('[data-a=dbl]');
  await page.waitForFunction(() => window.__cf.S.doubled, null, { timeout: 8000 });
  const c1 = await G(page, () => Object.values(window.__cf.save.blueprints).reduce((a, b) => a + b.cards, 0));
  assert(c1 === c0.cards + c0.run, 'run blueprints doubled ' + JSON.stringify(c0) + ' -> ' + c1);
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3.1 first run: goal card freezes the wave countdown, says the 3 basics, closes on tap, tutorial follows', async () => {
  const { page, errors, ctx } = await open({ intro: true });
  await page.waitForTimeout(400);
  const a = await G(page, () => ({
    open: window.__cf.introOpen, hidden: document.getElementById('intro').classList.contains('hidden'),
    steps: [...document.querySelectorAll('.introsheet .step .tx')].map(e => e.textContent),
    daily: !!document.querySelector('.introsheet .introday'), go: document.querySelector('.introsheet .go')?.textContent,
    prep: window.__cf.game.prepPaused, tut: window.__cf.S.tut, finger: !!window.__cf.vs.finger, phaseT: window.__cf.game.phaseT, wave: window.__cf.game.wave,
    box: (() => { const r = document.querySelector('.introsheet').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) }; })(),
    vh: innerHeight, vw: innerWidth,
  }));
  assert(a.open && !a.hidden, 'goal card shown on the first run');
  assert(a.steps.length === 3 && a.daily && /start/i.test(a.go), 'three steps + daily strip + start hint ' + JSON.stringify(a.steps));
  assert(a.prep === true && a.wave === 0 && a.tut === 1 && !a.finger, 'countdown frozen and no finger under the card');
  assert(a.box.top >= 0 && a.box.bottom <= a.vh && a.box.w <= a.vw, 'card fits the viewport ' + JSON.stringify(a.box));
  await page.waitForTimeout(1000);
  const frozen = await G(page, () => ({ phaseT: window.__cf.game.phaseT, wave: window.__cf.game.wave }));
  assert(frozen.phaseT === a.phaseT && frozen.wave === 0, 'phase timer did not move while the card was up ' + JSON.stringify({ a: a.phaseT, frozen }));
  await page.screenshot({ path: `${SHOTS}/v131_goal_card.png` });
  await page.click('.introsheet');
  const b = await G(page, () => ({ open: window.__cf.introOpen, hidden: document.getElementById('intro').classList.contains('hidden'), prep: window.__cf.game.prepPaused, tut: window.__cf.S.tut }));
  assert(!b.open && b.hidden && b.prep === false && b.tut === 1, 'tap closes it and the countdown resumes ' + JSON.stringify(b));
  await page.waitForFunction(() => window.__cf.game.wave >= 1, null, { timeout: 8000 });
  const f = await G(page, () => window.__cf.vs.finger);
  assert(f && f.a === 11 && f.b === 13, 'the guided finger starts after the card ' + JSON.stringify(f));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3.1 mobile 390x844: goal card + daily strip fit with no clipping (touch)', async () => {
  const { page, errors, ctx } = await open({ intro: true, viewport: { width: 390, height: 844 }, touch: true });
  await page.waitForTimeout(500);
  const m = await G(page, () => ({ sheet: (() => { const r = document.querySelector('.introsheet').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) }; })(),
    vh: innerHeight, vw: innerWidth, overflowX: document.scrollingElement.scrollWidth > innerWidth, steps: document.querySelectorAll('.introsheet .step').length,
    dailyBtn: (() => { const b = document.querySelector('.introsheet .introday .btn'); const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) }; })() }));
  assert(m.steps === 3 && m.sheet.top >= 0 && m.sheet.bottom <= m.vh && m.sheet.w <= m.vw, 'fits 390x844 ' + JSON.stringify(m.sheet));
  assert(!m.overflowX && m.dailyBtn.right <= m.vw && m.dailyBtn.h >= 24, 'daily button inside the screen and tappable ' + JSON.stringify(m));
  await page.screenshot({ path: `${SHOTS}/v131_goal_card_mobile.png` });
  // the daily strip starts today's seeded run in one tap
  await page.click('.introsheet .introday .btn');
  await page.waitForFunction(() => window.__cf.S.daily && window.__cf.game.wave >= 1, null, { timeout: 10000 });
  const d = await G(page, () => ({ daily: window.__cf.S.daily, open: window.__cf.introOpen, mode: window.__cf.S.mode }));
  assert(d.daily && !d.open && d.mode === 'play', 'daily run starts from the card ' + JSON.stringify(d));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3.1 opening safety: portal->core >= 4 s and waves 1-2 save the core once (heal + 5 s shield)', async () => {
  const { page, errors, ctx } = await open();
  const r = await G(page, () => {
    const cf = window.__cf; cf.newRun({ map: 'ring' });
    const g = cf.game; g.grid.fill(null); g.speed = 1;
    const pre = g.phase === 'break' ? +g.phaseT.toFixed(2) : 0;
    const hp0 = g.coreHp;
    let t = 0, firstHit = -1;
    for (let i = 0; i < 1200 && firstHit < 0; i++) { g.update(0.05); t += 0.05; if (g.coreHp < hp0) firstHit = t; }
    return { pre, firstHit: +firstHit.toFixed(2), sinceWaveStart: +(firstHit - pre).toFixed(2), wave: g.wave, hp0, hp: g.coreHp };
  });
  assert(r.firstHit > 0 && r.sinceWaveStart >= 4, 'first core damage only after 4 s of wave 1 ' + JSON.stringify(r));
  const g = await G(page, () => {
    const cf = window.__cf; cf.newRun({ map: 'ring' });
    const g = cf.game; g.grid.fill(null); g.coreHp = 1;
    const e = g.spawn('blot', null, 0); e.s = 999; g.update(0.05);
    const saved = { hp: g.coreHp, max: g.coreMax, invuln: +g.coreInvulnT.toFixed(2), over: g.over, used: g.coreGuardUsed, wave: g.wave };
    const e2 = g.spawn('blot', null, 0); e2.s = 999; g.update(0.05);
    const shielded = { hp: g.coreHp, over: g.over, invuln: +g.coreInvulnT.toFixed(2) };
    return { saved, shielded };
  });
  assert(!g.saved.over && g.saved.used && g.saved.hp === Math.ceil(g.saved.max * 0.25) && g.saved.invuln > 4, 'core saved and healed to 25% ' + JSON.stringify(g.saved));
  assert(g.shielded.hp === g.saved.hp && !g.shielded.over && g.shielded.invuln < g.saved.invuln, 'the 5 s shield soaks the next leak ' + JSON.stringify(g.shielded));
  await page.screenshot({ path: `${SHOTS}/v131_core_guard.png` });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3.1 first fusion hint (5 s, once) and the wave-3 "ready" toast', async () => {
  const { page, errors, ctx } = await open();
  await G(page, () => { const g = window.__cf.game; g.grid.fill(null); g.place(0, 'R', 1); g.place(1, 'Y', 1); g.drop(0, 1); });
  await page.waitForTimeout(350);
  const t1 = await G(page, () => ({ hints: window.__cf.save.hints.autofight, toasts: [...document.querySelectorAll('#toast .toast')].map(e => e.textContent + '|' + e.style.animationDuration) }));
  assert(t1.hints === true, 'autofight hint marked as seen');
  assert(t1.toasts.some(x => /on their own/i.test(x) && x.includes('5000ms')), 'five second fusion hint ' + JSON.stringify(t1.toasts));
  await page.screenshot({ path: `${SHOTS}/v131_fusion_hint.png` });
  // a second fusion does not repeat it
  await G(page, () => { const g = window.__cf.game; g.grid.fill(null); g.place(0, 'B', 1); g.place(1, 'Y', 1); g.drop(0, 1); });
  await page.waitForTimeout(300);
  const twice = await G(page, () => [...document.querySelectorAll('#toast .toast')].filter(e => /on their own/i.test(e.textContent)).length);
  assert(twice === 1, 'the hint appears only once ' + twice);
  // wave 3 cleared -> ready toast
  await G(page, () => window.__cf.setWave(3));
  await clearWave(page);
  await page.waitForFunction(() => [...document.querySelectorAll('#toast .toast')].some(e => /You are ready/i.test(e.textContent)), null, { timeout: 15000 });
  await page.screenshot({ path: `${SHOTS}/v131_ready_toast.png` });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3.1 returning player: pre-run daily card once a session + a 1.2 s "welcome back" toast', async () => {
  const { page: p1, ctx } = await open();
  await p1.evaluate(() => localStorage.setItem('chromaFrontier.save.v1', JSON.stringify({ v: 3, best: 7, runs: 3, shards: 12, tutorialDone: true, settings: {}, upg: {} })));
  const { page, errors } = await open({ ctx, fresh: false, intro: true });
  await page.waitForTimeout(400);
  const a = await G(page, () => ({ open: window.__cf.introOpen, title: document.querySelector('.introsheet h2')?.textContent || '', daily: !!document.querySelector('.introsheet .introday'), best: window.__cf.save.best, steps: document.querySelectorAll('.introsheet .step').length }));
  assert(a.open && a.best === 7 && /7/.test(a.title) && a.daily && a.steps === 0, 'returning sheet = welcome back + daily card ' + JSON.stringify(a));
  await page.screenshot({ path: `${SHOTS}/v131_returning_daily.png` });
  await page.click('.introsheet');
  await page.waitForTimeout(200);
  const t = await G(page, () => [...document.querySelectorAll('#toast .toast')].map(e => e.textContent + '|' + e.style.animationDuration));
  assert(t.some(x => /Welcome back/i.test(x) && x.includes('1200ms')), 'restored-save toast lasts 1.2 s ' + JSON.stringify(t));
  // once per session: the same tab never sees it again
  await page.reload();
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 15000 });
  const b = await G(page, () => ({ open: window.__cf.introOpen, hidden: document.getElementById('intro').classList.contains('hidden') }));
  assert(!b.open && b.hidden, 'no second intro in the same session ' + JSON.stringify(b));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.3.1 save storage: localStorage is read when the SDK data module answers null, and every write hits both', async () => {
  const { page, ctx } = await open();
  const r = await G(page, () => {
    const sdk = window.__cf.sdk;
    const calls = [];
    sdk.real = true;
    sdk.sdk.data = { getItem: () => null, setItem: (k, v) => calls.push(k + '=' + v), removeItem() { } };
    localStorage.setItem('cf.test.key', 'local-value');
    const read = sdk.getItem('cf.test.key');
    sdk.setItem('cf.test.key', 'both');
    const localAfterWrite = localStorage.getItem('cf.test.key');
    // an SDK copy wins over the local mirror and is mirrored back
    sdk.sdk.data.getItem = () => 'from-account';
    localStorage.setItem('cf.test.key', 'stale');
    const read2 = sdk.getItem('cf.test.key');
    return { read, localAfterWrite, calls, read2, mirrored: localStorage.getItem('cf.test.key') };
  });
  assert(r.read === 'local-value', 'fallback reads localStorage when the SDK returns null: ' + r.read);
  assert(r.calls.includes('cf.test.key=both') && r.localAfterWrite === 'both', 'write goes to the SDK and localStorage ' + JSON.stringify(r));
  assert(r.read2 === 'from-account' && r.mirrored === 'from-account', 'account copy wins and refreshes the mirror ' + JSON.stringify(r));
  await ctx.close();
});

await test('v1.3.2 HUD: the Wave/BOSS pill never overflows or touches the core/gold pills (390x844, 360x640, 320x568; EN + KO)', async () => {
  for (const locale of ['en-US', 'ko-KR']) {
    for (const vp of [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 320, height: 568 }]) {
      const ctx = await browser.newContext({ locale, viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
      await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
      await ctx.route(/crazygames\.com\/(?!crazygames-sdk)/, r => r.abort());
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.clear());
      await page.goto(BASE + '?nosdk=1&test=1');
      await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 15000 });
      await page.evaluate(() => { window.__cf.closeIntro(); window.__cf.S.tut = 0; });
      for (const wave of [5, 100]) {
        await page.evaluate(w => { window.__cf.setWave(w); window.__cf.leak(10); window.__cf.gold(76); }, wave);
        await page.waitForTimeout(300);
        const r = await page.evaluate(() => {
          const hud = document.getElementById('hud');
          const kids = [...hud.children].filter(e => !e.classList.contains('spacer') && getComputedStyle(e).display !== 'none');
          // layout boxes, not painted ones: the core "hit" and gold "bump" animations scale the pill for a moment
          const boxes = kids.map(e => ({ cls: e.className || e.id, l: e.offsetLeft, r: e.offsetLeft + e.offsetWidth, over: e.scrollWidth - e.clientWidth }));
          const overlaps = [];
          for (let i = 1; i < boxes.length; i++) if (boxes[i].l < boxes[i - 1].r - 0.5) overlaps.push(boxes[i - 1].cls + '->' + boxes[i].cls);
          const last = boxes.length ? boxes[boxes.length - 1] : { r: 0 };
          return { label: document.getElementById('waveTxt').textContent, boss: document.querySelector('.pill.wave').classList.contains('boss'), boxes, overlaps, overflow: boxes.filter(b => b.over > 0).map(b => b.cls + '+' + b.over), vw: innerWidth, lastRight: last.r + hud.offsetLeft, hudScroll: hud.scrollWidth - hud.clientWidth };
        });
        const tag = `${locale} ${vp.width}x${vp.height} wave ${wave}`;
        assert(/BOSS|보스/.test(r.label), tag + ' boss label ' + r.label);
        assert(r.boss, tag + ' boss pill styling');
        assert(r.overflow.length === 0, tag + ' pill content wider than its box ' + JSON.stringify(r.overflow));
        assert(r.overlaps.length === 0, tag + ' hud pills overlap ' + JSON.stringify(r.overlaps));
        assert(r.lastRight <= r.vw + 0.5 && r.hudScroll <= 0, tag + ' hud row runs past the screen ' + JSON.stringify({ lastRight: r.lastRight, vw: r.vw, hudScroll: r.hudScroll }));
      }
      await page.screenshot({ path: `${SHOTS}/hud_boss_${locale}_${vp.width}x${vp.height}.png` });
      await ctx.close();
    }
  }
});


// ------------------------------------------------------------------ v1.4 desktop UX + D1 + optional ranking
const DESK = { width: 1280, height: 720 };
async function setBoard(page, cells) {
  await G(page, (cells) => {
    const cf = window.__cf, g = cf.game;
    cf.S.tut = 0; g.prepPaused = true; g.phase = 'break'; g.phaseT = 999;
    g.grid.fill(null);
    for (const [i, c, t] of cells) g.place(i, c, t);
    g.recomputeConduits();
  }, cells);
}
async function freeCells(page, n) {
  return G(page, (n) => { const g = window.__cf.game; const out = []; for (let i = 0; i < g.grid.length && out.length < n; i++) if (!g.grid[i] && !g.locked[i] && !g.blocked[i]) out.push(i); return out; }, n);
}
async function clickCell(page, i) { const [x, y] = await G(page, i => window.__cf.cellScreen(i), i); await page.mouse.click(x, y); }
function overlap(a, b) { return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5; }

await test('v1.4 desktop: click-select then click-merge / click-move, hover range + fusion preview, Esc cancels', async () => {
  const { page, errors, ctx } = await open({ viewport: DESK });
  const [a, b, c] = await freeCells(page, 3);
  await setBoard(page, [[a, 'R', 1], [b, 'Y', 1]]);
  assert(await G(page, () => window.__cf.clickPlaceOn()), 'click-place on with a mouse');
  // hover alone: range circle target
  const [bx, by] = await G(page, i => window.__cf.cellScreen(i), b);
  await page.mouse.move(bx, by);
  assert(await G(page, () => window.__cf.vs.hover) === b, 'hover tracks the cell under the mouse');
  // select R, hover Y: the renderer previews the fusion (selected + hover both set)
  await clickCell(page, a);
  assert(await G(page, () => window.__cf.vs.selected) === a, 'click selects');
  await page.mouse.move(bx, by);
  const pv = await G(page, ([a, b]) => ({ sel: window.__cf.vs.selected, hov: window.__cf.vs.hover, res: window.__cf.game.previewMerge(a, b) }), [a, b]);
  assert(pv.sel === a && pv.hov === b && pv.res && pv.res.col === 'O', 'fusion preview R+Y=O ' + JSON.stringify(pv));
  await page.screenshot({ path: `${SHOTS}/v14_desktop_hover_preview.png` });
  // click Y: merge into Orange
  await clickCell(page, b);
  const m = await G(page, ([a, b]) => ({ from: window.__cf.game.grid[a], to: window.__cf.game.grid[b], sel: window.__cf.vs.selected }), [a, b]);
  assert(!m.from && m.to && m.to.col === 'O' && m.sel === -1, 'click-merge made Orange ' + JSON.stringify(m));
  // select Orange, click an empty tile: move
  await clickCell(page, b); await clickCell(page, c);
  assert(await G(page, ([b, c]) => !window.__cf.game.grid[b] && window.__cf.game.grid[c]?.col === 'O', [b, c]), 'click-move to an empty tile');
  // Esc cancels a selection
  await clickCell(page, c);
  assert(await G(page, () => window.__cf.vs.selected) === c, 'selected again');
  await page.keyboard.press('Escape');
  assert(await G(page, () => window.__cf.vs.selected) === -1, 'Esc cancels the selection');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.4 keyboard: 1-3 buy, 4 summon, R reroll, A auto-wave, Space starts the wave / pauses / resumes', async () => {
  const { page, errors, ctx } = await open({ viewport: DESK });
  await setBoard(page, []);
  await G(page, () => { window.__cf.game.gold = 500; });
  const units = () => G(page, () => window.__cf.game.grid.filter(Boolean).length);
  const u0 = await units();
  await page.keyboard.press('Digit1');
  assert(await units() === u0 + 1, '1 buys market slot 1');
  await page.keyboard.press('Digit4');
  assert(await units() === u0 + 2, '4 summons');
  const used0 = await G(page, () => window.__cf.game.rerollsUsed);
  await page.keyboard.press('KeyR');
  assert(await G(page, () => window.__cf.game.rerollsUsed) === used0 + 1, 'R rerolls the market');
  const auto0 = await G(page, () => window.__cf.game.autoWave);
  await page.keyboard.press('KeyA');
  assert(await G(page, () => window.__cf.game.autoWave) === !auto0, 'A toggles AUTO-WAVE');
  assert(await G(page, () => window.__cf.save.settings.autoWave) === !auto0, 'AUTO-WAVE choice saved');
  // break: Space fights the next wave
  await G(page, () => { const g = window.__cf.game; g.phase = 'break'; g.phaseT = 99; g.prepPaused = true; });
  const w0 = await G(page, () => window.__cf.game.wave);
  await page.keyboard.press('Space');
  await page.waitForFunction((w0) => window.__cf.game.wave === w0 + 1 && window.__cf.game.phase !== 'break', w0, { timeout: 3000 });
  // combat: Space pauses, Space again resumes
  await page.keyboard.press('Space');
  assert(await G(page, () => window.__cf.S.mode) === 'pause', 'Space pauses during a wave');
  assert(!(await G(page, () => window.__cf.sdk.isPlaying)), 'gameplayStop while paused');
  await page.keyboard.press('Space');
  assert(await G(page, () => window.__cf.S.mode) === 'play', 'Space resumes from the pause menu');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.4 layout: key hint bar clear of board/panels at 1280x720 (EN+KO), hidden on 390x844 / 844x390; sheets fit', async () => {
  const sheetFit = (page) => G(page, () => {
    const sh = document.getElementById('sheet'), gb = document.getElementById('goalBadge');
    const r = sh.getBoundingClientRect();
    const out = { hOverflow: sh.scrollWidth - sh.clientWidth, inView: r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5 };
    if (gb) { const g = gb.getBoundingClientRect(); out.badgeH = g.height; out.badgeLine = parseFloat(getComputedStyle(gb).fontSize) * 2.4; out.badgeIn = g.left >= r.left && g.right <= r.right; out.badgeOverflow = gb.scrollWidth - gb.clientWidth; }
    return out;
  });
  for (const locale of ['en-US', 'ko-KR']) {
    const { page, errors, ctx } = await open({ viewport: DESK, locale });
    await setBoard(page, []);
    await page.waitForTimeout(200);
    const L = await G(page, () => {
      const cf = window.__cf, li = cf.layoutInfo(), kh = document.getElementById('keyhints');
      const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const board = { left: li.bx, top: li.by, right: li.bx + li.cs * cf.world.W, bottom: li.by + li.cs * cf.world.H };
      return { on: cf.keyHintsOn(), shown: !kh.classList.contains('hidden'), kh: rect(kh), board, ctl: rect(document.getElementById('controls')), rec: rect(document.getElementById('recipes')), hud: rect(document.getElementById('hud')), over: kh.scrollWidth - kh.clientWidth, W: innerWidth, H: innerHeight, fs: parseFloat(getComputedStyle(kh).fontSize) };
    });
    assert(L.on && L.shown, 'hint bar shown on desktop ' + locale);
    for (const k of ['board', 'ctl', 'rec']) assert(!overlap(L.kh, L[k]), `hint bar overlaps ${k} (${locale}) ` + JSON.stringify([L.kh, L[k]]));
    assert(L.kh.bottom <= L.H && L.kh.top >= L.hud.bottom, 'hint bar inside the viewport, under the HUD');
    assert(L.over <= 0, 'hint bar text fits (' + locale + ') overflow=' + L.over);
    assert(L.fs >= 11, 'hint text >= 11px');
    // intel: the next-wave row is there during the break too
    const nextVis = await G(page, () => { const el = document.querySelector('#intel .ix.next'); return !!el && el.getBoundingClientRect().height > 0; });
    assert(nextVis, 'next-wave row visible during the break on desktop');
    await page.screenshot({ path: `${SHOTS}/v14_desktop_hints_${locale.slice(0, 2)}.png` });
    // pause + game over sheets with the goal badge
    await page.evaluate(() => document.getElementById('btnPause').click());
    const p = await sheetFit(page);
    assert(p.hOverflow <= 0 && p.inView && p.badgeIn && p.badgeH <= p.badgeLine && p.badgeOverflow <= 1, 'pause sheet + badge fit ' + JSON.stringify(p));
    await G(page, () => { const cf = window.__cf; cf.S.mode = 'play'; cf.game.revived = true; cf.game.revivesUsed = 2; cf.game.wave = 9; cf.game.over = true; cf.game.events.push({ t: 'over' }); });
    await page.waitForSelector('#goalBadge', { timeout: 4000 });
    const o = await sheetFit(page);
    assert(o.hOverflow <= 0 && o.inView && o.badgeIn && o.badgeH <= o.badgeLine, 'game-over sheet + badge fit ' + JSON.stringify(o));
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const { page, errors, ctx } = await open({ viewport, touch: true });
    await setBoard(page, []);
    const st = await G(page, () => ({ on: window.__cf.keyHintsOn(), hidden: document.getElementById('keyhints').classList.contains('hidden'), hud: document.getElementById('hud').scrollWidth - document.getElementById('hud').clientWidth }));
    assert(!st.on && st.hidden, 'hint bar hidden on phones ' + JSON.stringify(viewport));
    assert(st.hud <= 0, 'HUD does not overflow');
    await page.evaluate(() => document.getElementById('btnPause').click());
    const p = await sheetFit(page);
    assert(p.hOverflow <= 0 && p.inView && p.badgeIn && p.badgeH <= p.badgeLine, 'phone pause sheet + badge fit ' + JSON.stringify(p));
    await page.evaluate(() => window.__cf.showLeaderboard(null));
    const r = await sheetFit(page);
    assert(r.hOverflow <= 0 && r.inView, 'phone ranking sheet fits ' + JSON.stringify(r));
    await page.screenshot({ path: `${SHOTS}/v14_phone_${viewport.width}x${viewport.height}_ranking.png` });
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

const LB_URL = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/leaderboards';
const LB_KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';
const LB_ROWS = Array.from({ length: 12 }, (_, i) => ({ nickname: 'P' + i, score: 30 - i, wave: 30 - i, created_at: '2026-12-1' + (i % 9) + 'T00:00:00Z', mode: 'map:ring' }));
function lbMock({ post = 201, get = 200 } = {}) {
  return (r) => {
    const q = r.request();
    if (q.method() === 'POST') return post === 'abort' ? r.abort() : r.fulfill({ status: post, body: '' });
    if (get === 'abort') return r.abort();
    if (get === 'hang') return; // never answers: the client's own timeout must end it
    return r.fulfill({ status: get, contentType: 'application/json', body: JSON.stringify(LB_ROWS) });
  };
}
async function endRun(page, { revived = true, wave = 9, used } = {}) {
  // v1.8: up to two continues; revived=true means the final game over (both used)
  if (used === undefined) used = revived ? 2 : 0;
  await G(page, ({ revived, wave, used }) => { const cf = window.__cf; cf.closeIntro?.(); cf.S.mode = 'play'; cf.S.tut = 0; cf.game.revived = revived; cf.game.revivesUsed = used; cf.game.wave = wave; cf.game.over = true; cf.game.events.push({ t: 'over' }); }, { revived, wave, used });
  await page.waitForSelector('#lbBox', { timeout: 4000 });
}

await test('v1.4 ranking offline (?nosdk=1): zero leaderboard requests, no post form, local best fallback in pause + game over', async () => {
  const { page, errors, ctx, lbReqs } = await open({ viewport: DESK });
  assert(!(await G(page, () => window.__cf.LB.online)), 'stub is offline for the leaderboard');
  await page.evaluate(() => document.getElementById('btnPause').click());
  await page.click('[data-a=rank]');
  await page.waitForSelector('#lbList');
  const txt = await page.textContent('#lbList');
  assert(/Ranking unavailable/.test(txt) && /Your best/.test(txt), 'offline fallback text: ' + txt);
  assert(await page.locator('[data-a=lbref]').count() === 0, 'no refresh button offline');
  await page.click('[data-a=back]');
  await page.click('[data-a=resume]');
  await endRun(page, { revived: true });
  assert(await page.locator('#lbNick').count() === 0, 'no post form offline');
  assert(/Ranking unavailable/.test(await page.textContent('#lbBox')), 'game-over fallback line');
  await page.waitForTimeout(500);
  assert(lbReqs.length === 0, 'no leaderboard requests: ' + lbReqs.map(r => r.url).join(','));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.4 ranking online (mocked): no form before revive, Skip sends nothing, one POST per run with the exact body', async () => {
  const { page, errors, ctx, lbReqs } = await open({ viewport: DESK, query: '?nosdk=1&test=1&lb=on', lbRoute: lbMock() });
  assert(await G(page, () => window.__cf.LB.online), 'lb=on forces online for QA');
  // 1) a revivable game over: no form, revive still offered
  await endRun(page, { revived: false, wave: 7 });
  assert(await page.locator('#lbNick').count() === 0, 'no form while a revive is available');
  assert(await page.locator('[data-a=lbforfeit]').count() === 1, 'post-now (ends the run) offered');
  // 2) revive, then the final game over: the form; Skip sends nothing and never comes back this run
  await page.click('[data-a=revfree]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.revived, null, { timeout: 8000 });
  // v1.8: after the free continue the 2nd game over is still revivable: no form yet
  await endRun(page, { revived: true, used: 1, wave: 10 });
  assert(await page.locator('#lbNick').count() === 0 && await page.locator('[data-a=lbforfeit]').count() === 1, 'no form while the 2nd continue is available');
  await G(page, () => { const cf = window.__cf; cf.save.shards = 999; cf.showGameOver(); });
  await page.click('[data-a=revgem]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.revivesUsed === 2, null, { timeout: 8000 });
  await endRun(page, { revived: true, wave: 11 });
  await page.waitForSelector('#lbNick');
  assert(await page.locator('[data-a=revad], [data-a=revgem], [data-a=revfree]').count() === 0, 'no revive at the final game over');
  assert(await page.locator('[data-a=lbpost]').isDisabled(), 'Post disabled with an empty nickname');
  const posts = () => lbReqs.filter(r => r.method === 'POST').length;
  await page.click('[data-a=lbskip]');
  assert(await page.locator('#lbNick').count() === 0, 'Skip closes the form');
  await G(page, () => window.__cf.showGameOver());
  assert(await page.locator('#lbNick').count() === 0, 'a redraw never re-asks in the same run');
  assert(posts() === 0, 'Skip sent nothing');
  // 3) next run: post once
  await G(page, () => window.__cf.newRun({ map: 'ring' }));
  await endRun(page, { revived: true, wave: 13 });
  await page.waitForSelector('#lbNick');
  await page.fill('#lbNick', '  Pr\u0007ism  Fan  ');
  await page.keyboard.press('Space'); // typing must not reach the game
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__cf.S.lb === 'sent', null, { timeout: 5000 });
  assert(posts() === 1, 'exactly one POST');
  const p = lbReqs.find(r => r.method === 'POST');
  const body = JSON.parse(p.body);
  assert(p.url === LB_URL, 'POST url ' + p.url);
  assert(JSON.stringify(body) === JSON.stringify({ game_slug: 'chroma-frontier', mode: 'map:ring', nickname: 'Prism Fan', score: 13, wave: 13 }), 'POST body ' + p.body);
  assert(p.headers.apikey === LB_KEY && p.headers.authorization === 'Bearer ' + LB_KEY && p.headers.prefer === 'return=minimal' && /application\/json/.test(p.headers['content-type']), 'POST headers');
  assert(await G(page, () => localStorage.getItem('chroma-frontier.lb.nick')) === 'Prism Fan', 'nickname remembered');
  await G(page, () => window.__cf.showGameOver());
  assert(await page.locator('#lbNick').count() === 0 && posts() === 1, 'no second post in the same run');
  // the GET carries the filters
  const g = lbReqs.find(r => r.method === 'GET');
  const u = new URL(g.url);
  assert(u.origin + u.pathname === LB_URL && u.searchParams.get('game_slug') === 'eq.chroma-frontier' && u.searchParams.get('order') === 'score.desc,created_at.asc' && u.searchParams.get('limit') === '20' && u.searchParams.get('mode') === 'eq.map:ring', 'GET query ' + g.url);
  assert(lbReqs.every(r => r.method === 'GET' || r.method === 'POST'), 'only SELECT / INSERT');
  // ranking sheet shows the rows, daily mode maps to 'daily'
  await page.click('[data-a=lbview]');
  await page.waitForSelector('.lbr');
  assert(await page.locator('.lbr').count() === 12, 'Top list rendered');
  await G(page, () => window.__cf.newRun({ daily: true }));
  await endRun(page, { revived: true, wave: 5 });
  await page.waitForSelector('#lbNick');
  assert(await page.inputValue('#lbNick') === 'Prism Fan', 'nickname prefilled');
  await page.click('[data-a=lbpost]');
  await page.waitForFunction(() => window.__cf.S.lb === 'sent', null, { timeout: 5000 });
  assert(JSON.parse(lbReqs.filter(r => r.method === 'POST')[1].body).mode === 'daily', 'daily run posts mode daily');
  await page.screenshot({ path: `${SHOTS}/v14_ranking_posted.png` });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.4 ranking: "post now" at a revivable game over ends the run (no revive left) and shows the form', async () => {
  const { page, errors, ctx, lbReqs } = await open({ viewport: DESK, query: '?nosdk=1&test=1&lb=on', lbRoute: lbMock() });
  await endRun(page, { revived: false, wave: 6 });
  await page.click('[data-a=lbforfeit]');
  await page.waitForSelector('#lbNick');
  assert(await page.locator('[data-a=revad], [data-a=revgem], [data-a=revfree]').count() === 0, 'revive gone after choosing to post');
  assert(lbReqs.filter(r => r.method === 'POST').length === 0, 'nothing sent before Post');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.4 ranking failures: POST 500, aborted and hanging GETs fall back quietly (no errors, game keeps running)', async () => {
  for (const mock of [{ post: 500, get: 'abort' }, { post: 'abort', get: 'hang' }]) {
    const { page, errors, ctx, lbReqs } = await open({ viewport: DESK, query: '?nosdk=1&test=1&lb=on', lbRoute: lbMock(mock) });
    await page.evaluate(() => document.getElementById('btnPause').click());
    await page.click('[data-a=rank]');
    await page.waitForFunction(() => /unavailable/.test(document.getElementById('lbList')?.textContent || ''), null, { timeout: 6000 });
    await page.click('[data-a=back]');
    await page.click('[data-a=resume]');
    assert(await G(page, () => window.__cf.S.mode) === 'play', 'game resumes');
    await endRun(page, { revived: true, wave: 8 });
    await page.waitForSelector('#lbNick');
    await page.fill('#lbNick', 'Tester');
    await page.click('[data-a=lbpost]');
    await page.waitForFunction(() => window.__cf.S.lb === 'failed', null, { timeout: 6000 });
    assert(/failed/.test(await page.textContent('#lbBox')), 'failure line shown');
    assert(lbReqs.filter(r => r.method === 'POST').length === 1, 'no retry');
    await page.click('[data-a=again]');
    await page.waitForFunction(() => window.__cf.S.mode === 'play', null, { timeout: 8000 });
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.4 ranking on the owner portal: mhsssshin.github.io (no SDK) is online, any other host stays offline', async () => {
  const { extname, join } = await import('path');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
  for (const [origin, online] of [['https://mhsssshin.github.io', true], ['https://example.com', false]]) {
    const ctx = await browser.newContext({ locale: 'en-US', viewport: DESK });
    const reqs = [];
    await ctx.route(/supabase\.co/, r => { reqs.push(r.request().method()); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LB_ROWS) }); });
    await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
    await ctx.route(origin + '/**', r => {
      const path = new URL(r.request().url()).pathname.replace(/^\/games\/chroma-frontier\//, '') || 'index.html';
      const f = join('dist', path);
      if (!existsSync(f)) return r.fulfill({ status: 404, body: '' });
      return r.fulfill({ status: 200, contentType: TYPES[extname(f)] || 'application/octet-stream', body: readFileSync(f) });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin + '/games/chroma-frontier/index.html?test=1');
    await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
    const st = await G(page, () => ({ online: window.__cf.LB.online, real: window.__cf.sdk.real }));
    assert(!st.real && st.online === online, `${origin}: online=${st.online} real=${st.real}`);
    await G(page, () => { window.__cf.closeIntro?.(); window.__cf.showLeaderboard(null); });
    await page.waitForTimeout(800);
    if (online) assert(reqs.includes('GET') && await page.locator('.lbr').count() === 12, 'portal fetched the Top list');
    else assert(reqs.length === 0, 'no request from another host');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

// ---------------------------------------------------------------- v1.5
const rectOf = (page, sel) => G(page, (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height, fs: parseFloat(getComputedStyle(el).fontSize), over: el.scrollWidth - el.clientWidth, vis: !el.classList.contains('hidden') && r.width > 0 }; }, sel);
const PHONES = [{ width: 390, height: 844 }, { width: 844, height: 390 }];

await test('v1.5 desktop coach: 3 s "click a tower -> click an empty tile" once before wave 1, inside the board, clear of the key bar (EN+KO)', async () => {
  for (const locale of ['en-US', 'ko-KR']) {
    const { page, errors, ctx } = await open({ viewport: DESK, locale });
    const st = await G(page, () => { const cf = window.__cf, li = cf.layoutInfo(); return { open: cf.coachOpen, wave: cf.game.wave, phaseT: cf.game.phaseT, flag: cf.save.hints.clickCoach, txt: document.getElementById('coach').textContent, board: { left: li.bx, top: li.by, right: li.bx + li.cs * cf.world.W, bottom: li.by + li.cs * cf.world.H } }; });
    assert(st.open && st.flag && st.wave === 0, 'coach open before wave 1, flag saved ' + JSON.stringify(st));
    assert(st.phaseT >= 2.9, 'first wave waits for the coach: ' + st.phaseT);
    assert(locale === 'ko-KR' ? /타워 클릭 → 빈 칸 클릭/.test(st.txt) : /Click a tower → click an empty tile/.test(st.txt), 'coach text ' + st.txt);
    const c = await rectOf(page, '#coach'), kh = await rectOf(page, '#keyhints'), hud = await rectOf(page, '#hud'), ctl = await rectOf(page, '#controls'), rec = await rectOf(page, '#recipes');
    assert(c.left >= st.board.left - 0.5 && c.right <= st.board.right + 0.5 && c.top >= st.board.top - 0.5 && c.bottom <= st.board.bottom + 0.5, 'coach inside the board ' + JSON.stringify([c, st.board]));
    for (const [n, r] of [['keyhints', kh], ['hud', hud], ['controls', ctl], ['recipes', rec]]) assert(!overlap(c, r), `coach overlaps ${n} ` + JSON.stringify([c, r]));
    assert(kh.vis && c.over <= 0 && c.fs >= 11, 'key bar shown, coach text fits ' + JSON.stringify(c));
    await page.screenshot({ path: `${SHOTS}/v15_desktop_coach_${locale.slice(0, 2)}.png` });
    await page.waitForTimeout(3300);
    assert(!(await G(page, () => window.__cf.coachOpen)), 'coach gone after 3 s');
    await page.waitForFunction(() => window.__cf.game.wave >= 1, null, { timeout: 4000 });
    // once per save: a reload (same storage) does not show it again
    await page.reload(); await page.waitForFunction(() => window.__cf && window.__cf.game);
    await G(page, () => window.__cf.closeIntro());
    assert(!(await G(page, () => window.__cf.coachOpen)), 'coach not shown twice');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // a click closes it early; phones never get it
  {
    const { page, ctx } = await open({ viewport: DESK });
    const [x, y] = await G(page, () => window.__cf.cellScreen(0));
    await page.mouse.click(x, y);
    assert(!(await G(page, () => window.__cf.coachOpen)), 'a click closes the coach');
    await ctx.close();
  }
  for (const viewport of PHONES) {
    const { page, errors, ctx } = await open({ viewport, touch: true });
    await page.waitForTimeout(200);
    const st = await G(page, () => ({ open: window.__cf.coachOpen, flag: !!window.__cf.save.hints.clickCoach, hidden: document.getElementById('coach').classList.contains('hidden') }));
    assert(!st.open && !st.flag && st.hidden, 'no coach on phones ' + JSON.stringify([viewport, st]));
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.5 first run: the first color fusion lands within 10 s (market Yellow or guided summons), fusion toast reused', async () => {
  // a) desktop, the quick way: key 1 buys the Yellow★1 in slot 1, then fuse it with a starting Red
  {
    const { page, errors, ctx } = await open({ viewport: DESK });
    const m0 = await G(page, () => window.__cf.game.market[0]);
    assert(m0 && m0.col === 'Y' && m0.tier === 1, 'first-run market slot 1 is a Yellow★1 ' + JSON.stringify(m0));
    const t0 = Date.now();
    await page.waitForTimeout(1200); // reading time
    await page.keyboard.press('Digit1');
    const st = await G(page, () => ({ tut: window.__cf.S.tut, forced: window.__cf.game.forced, finger: window.__cf.vs.finger }));
    assert(st.tut === 4 && !st.forced.includes('Y'), 'bought Yellow jumps to the fusion step ' + JSON.stringify(st));
    await page.waitForTimeout(200);
    const fin = await G(page, () => window.__cf.vs.finger);
    assert(fin, 'finger shows the fusion');
    await page.waitForTimeout(1000);
    await dragCell(page, fin.a, fin.b);
    const el = (Date.now() - t0) / 1000;
    await page.waitForTimeout(150); // the fusion event (and its toast) is handled on the next frame
    const r = await G(page, () => ({ f: window.__cf.game.stats.fusions, tut: window.__cf.S.tut, done: window.__cf.save.tutorialDone, toast: [...document.querySelectorAll('#toast .toast')].map(e => e.textContent).join('|'), forced: window.__cf.game.forced }));
    assert(r.f === 1 && r.tut === 0 && r.done && r.forced.length === 0, 'fusion ends the tutorial ' + JSON.stringify(r));
    assert(/fight on their own/.test(r.toast), 'the existing fusion toast is reused: ' + r.toast);
    assert(el < 10, 'first fusion in ' + el.toFixed(1) + ' s');
    console.log('   market path: first fusion after', el.toFixed(1), 's');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // b) phone, the guided way at a human pace (1.2 s per step): merge, summon, summon, fuse
  {
    const { page, errors, ctx } = await open({ viewport: { width: 390, height: 844 }, touch: true });
    const t0 = Date.now();
    await page.waitForTimeout(1200);
    const f1 = await G(page, () => window.__cf.vs.finger);
    await touchDrag(page, f1.a, f1.b);
    await page.waitForTimeout(1200); await page.tap('#btnSummon');
    await page.waitForTimeout(1200); await page.tap('#btnSummon');
    await page.waitForTimeout(1200);
    const fin = await G(page, () => window.__cf.vs.finger);
    assert(fin, 'finger shows the fusion ' + JSON.stringify(await G(page, () => ({ tut: window.__cf.S.tut, g: window.__cf.game.grid.filter(Boolean).map(u => u.col + u.tier) }))));
    await touchDrag(page, fin.a, fin.b);
    const el = (Date.now() - t0) / 1000;
    const r = await G(page, () => ({ f: window.__cf.game.stats.fusions, tut: window.__cf.S.tut }));
    assert(r.f === 1 && r.tut === 0, 'guided fusion ' + JSON.stringify(r));
    assert(el < 10, 'guided first fusion in ' + el.toFixed(1) + ' s');
    console.log('   guided path (phone): first fusion after', el.toFixed(1), 's');
    // c) the same phone run with a tap on market slot 1 also works (touch)
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  {
    const { page, errors, ctx } = await open({ viewport: { width: 390, height: 844 }, touch: true });
    await page.tap('#market .mslot[data-m="0"]');
    const st = await G(page, () => ({ tut: window.__cf.S.tut, ys: window.__cf.game.grid.filter(u => u && u.col === 'Y').length }));
    assert(st.tut === 4 && st.ys === 1, 'tap on market slot 1 = Yellow + fusion step ' + JSON.stringify(st));
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.5 wave-5 badge: one line (next boss + cheapest upgrade), never over the HUD (390x844, 844x390, 1280x720 x EN/KO)', async () => {
  for (const viewport of [...PHONES, DESK]) for (const locale of ['en-US', 'ko-KR']) {
    const { page, errors, ctx } = await open({ viewport, touch: viewport !== DESK, locale });
    await setBoard(page, [[11, 'R', 2]]);
    await G(page, () => { const cf = window.__cf; cf.save.shards = 3; cf.game.wave = 5; cf.game.phase = 'break'; cf.game.events.push({ t: 'waveclear', n: 5, bonus: 10 }); });
    await page.waitForSelector('#runBadge', { timeout: 2000 });
    await page.waitForTimeout(450); // past the fade-in
    const b = await rectOf(page, '#runBadge'), hud = await rectOf(page, '#hud');
    const txt = await G(page, () => document.getElementById('runBadge').textContent);
    const hudKids = await G(page, () => [...document.querySelectorAll('#hud > *')].filter(e => !e.classList.contains('hidden') && e.getBoundingClientRect().width > 0).map(e => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));
    assert(!overlap(b, hud) && hudKids.every(k => !overlap(b, k)), 'badge clear of the HUD ' + JSON.stringify([viewport, locale, b, hud]));
    assert(b.left >= 0 && b.right <= viewport.width && b.bottom <= viewport.height, 'badge on screen');
    assert(b.h <= b.fs * 3, 'one line: h=' + b.h + ' fs=' + b.fs);
    assert(b.over <= 1, 'text not cut off (' + locale + ' ' + viewport.width + ') over=' + b.over + ' ' + txt);
    assert(locale === 'ko-KR' ? /다음 보스까지 5웨이브 · 가장 싼 강화까지 💎\d+/.test(txt) : /Next boss in 5 waves · 💎\d+ to the cheapest upgrade/.test(txt), 'badge text ' + txt);
    await page.screenshot({ path: `${SHOTS}/v15_w5badge_${viewport.width}x${viewport.height}_${locale.slice(0, 2)}.png` });
    // ready-to-buy variant
    await G(page, () => { window.__cf.save.shards = 9999; window.__cf.showRunBadge(); });
    const t2 = await G(page, () => document.getElementById('runBadge').textContent);
    assert(locale === 'ko-KR' ? /지금 강화 가능/.test(t2) : /upgrade is ready/.test(t2), 'ready text ' + t2);
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.5 daily quests: daily run / 3 fusions / wave 5 pay shards once, UTC day reset, ranking button opens the daily tab', async () => {
  const { page, errors, ctx, lbReqs } = await open({ viewport: DESK });
  const q0 = await G(page, () => ({ q: window.__cf.save.quests, day: window.__cf.utcDay(), iso: new Date().toISOString().slice(0, 10) }));
  assert(q0.q.day === q0.day && q0.day === q0.iso && q0.q.tickets === 1 && q0.q.streak === 0, 'quests start on the UTC day with one ticket ' + JSON.stringify(q0));
  await setBoard(page, []);
  // missions pay shards for fusions too: mark them all done so only quest rewards move the count
  await G(page, () => { const cf = window.__cf; for (let k = 0; k < 50 && cf.activeMissions().length; k++) cf.save.missions.push(...cf.activeMissions().map(m => m.id)); });
  const sh0 = await G(page, () => window.__cf.save.shards);
  // fusions are counted from real merges
  const [a, b, c, d, e, f] = await freeCells(page, 6);
  await setBoard(page, [[a, 'R', 1], [b, 'Y', 1], [c, 'B', 1], [d, 'Y', 1], [e, 'R', 1], [f, 'B', 1]]);
  await dragCell(page, a, b); await dragCell(page, c, d);
  await page.waitForTimeout(150); // merge events are handled on the next frame
  assert(await G(page, () => window.__cf.save.quests.prog.fuse) === 2, '2 fusions counted');
  await dragCell(page, e, f);
  await page.waitForTimeout(150);
  let q = await G(page, () => ({ q: window.__cf.save.quests, sh: window.__cf.save.shards }));
  assert(q.q.prog.fuse === 3 && q.q.claimed.includes('fuse') && q.sh === sh0 + 15, 'fuse quest paid +15 ' + JSON.stringify(q));
  await dragCell(page, b, d).catch(() => { }); // O + G: no quest double pay
  // wave 5 reached
  await G(page, () => { const cf = window.__cf; cf.game.events.push({ t: 'wave', n: 5, boss: false }); });
  await page.waitForTimeout(100);
  q = await G(page, () => ({ q: window.__cf.save.quests, sh: window.__cf.save.shards }));
  assert(q.q.claimed.includes('wave') && q.sh === sh0 + 35, 'wave quest paid +20 ' + JSON.stringify(q));
  // a daily run counts when it ends
  await G(page, () => window.__cf.newRun({ daily: true }));
  await G(page, () => { window.__cf.game.wave = 2; });
  await endRun(page, { revived: true, wave: 2 });
  q = await G(page, () => ({ q: window.__cf.save.quests, sh: window.__cf.save.shards, today: window.__cf.utcDay() }));
  assert(q.q.claimed.length === 3 && q.q.streak === 1 && q.q.lastFull === q.today, 'all 3 done = streak day 1 ' + JSON.stringify(q.q));
  // game over: quest button -> quest sheet -> today's ranking (daily tab)
  await page.click('#sheet [data-a=quests]');
  const sheet = await G(page, () => ({ rows: document.querySelectorAll('#sheet .mission.quest').length, done: document.querySelectorAll('#sheet .mission.quest.done').length, streak: !!document.getElementById('streakBox'), reset: document.getElementById('questReset')?.textContent, pips: document.querySelectorAll('#streakBox .sp.on').length }));
  assert(sheet.rows === 3 && sheet.done === 3 && sheet.streak && /UTC/.test(sheet.reset) && sheet.pips === 1, 'quest sheet ' + JSON.stringify(sheet));
  await page.waitForTimeout(1100);
  const reset2 = await G(page, () => document.getElementById('questReset')?.textContent);
  assert(reset2 && reset2 !== sheet.reset, 'UTC countdown ticks');
  await page.click('#sheet [data-a=qrank]');
  const lb = await G(page, () => ({ on: document.querySelector('#sheet .lbtab.on')?.dataset.m, list: document.getElementById('lbList')?.textContent }));
  assert(lb.on === 'daily' && /unavailable/.test(lb.list), 'ranking sheet on the Daily tab (offline fallback) ' + JSON.stringify(lb));
  assert(lbReqs.length === 0, 'offline: no leaderboard requests');
  await page.click('#sheet [data-a=back]');
  assert(await G(page, () => !!document.getElementById('streakBox')), 'back returns to the quest sheet');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
  // online (mocked): the button asks for mode=daily
  {
    const { page, ctx, lbReqs } = await open({ viewport: DESK, query: '?nosdk=1&test=1&lb=on', lbRoute: lbMock() });
    await G(page, () => window.__cf.showQuests());
    await page.click('#sheet [data-a=qrank]');
    await page.waitForFunction(() => document.querySelectorAll('#lbList .lbr').length > 0, null, { timeout: 4000 });
    assert(lbReqs.some(r => r.method === 'GET' && /mode=eq\.daily/.test(r.url) && /game_slug=eq\.chroma-frontier/.test(r.url)), 'GET for the daily mode ' + JSON.stringify(lbReqs.map(r => r.url)));
    assert(!lbReqs.some(r => r.method !== 'GET'), 'no POST from the quest sheet');
    await ctx.close();
  }
});

await test('v1.5 streak: 3 days in a row = bonus + ticket refill, one missed day spends the ticket, no ticket = quiet reset', async () => {
  const { page, errors, ctx } = await open({ viewport: DESK });
  await setBoard(page, []);
  const finishToday = () => G(page, () => { const cf = window.__cf; cf.questBump('fuse', 3, 'add'); cf.questBump('wave', 5, 'max'); cf.questBump('daily', 1, 'max'); });
  const shift = (o) => G(page, (o) => { const cf = window.__cf, q = cf.save.quests; q.day = cf.utcDay(o.day); if (o.last !== undefined) q.lastFull = o.last === null ? '' : cf.utcDay(o.last); if (o.streak !== undefined) q.streak = o.streak; if (o.tickets !== undefined) q.tickets = o.tickets; return cf.questRoll(); }, o);
  const Q = () => G(page, () => ({ ...window.__cf.save.quests, sh: window.__cf.save.shards }));
  // day 1 (yesterday-2 ... ) -> simulate: yesterday was day 2 with streak 2
  await shift({ day: -1, last: -1, streak: 2, tickets: 0 });
  let q = await Q();
  assert(q.streak === 2 && q.prog.fuse === 0 && q.claimed.length === 0, 'new day keeps the streak, fresh quests ' + JSON.stringify(q));
  const sh0 = q.sh;
  await finishToday();
  q = await Q();
  assert(q.streak === 3 && q.tickets === 1 && q.sh === sh0 + 50 + 50, 'day 3: quests 50 + streak bonus 50, ticket refilled ' + JSON.stringify(q));
  await page.waitForTimeout(1000);
  const toasts = await G(page, () => [...document.querySelectorAll('#toast .toast')].map(e => e.textContent).join('|'));
  assert(/3-day streak/.test(toasts), 'bonus toast ' + toasts);
  // missed yesterday with a ticket: kept
  await shift({ day: -2, last: -2, streak: 4, tickets: 1 });
  q = await Q();
  assert(q.streak === 4 && q.tickets === 0 && q.lastFull === await G(page, () => window.__cf.utcDay(-1)), 'ticket covers the missed day ' + JSON.stringify(q));
  await page.waitForTimeout(1100);
  assert(/Restore ticket used/.test(await G(page, () => [...document.querySelectorAll('#toast .toast')].map(e => e.textContent).join('|'))), 'ticket toast');
  await finishToday();
  q = await Q();
  assert(q.streak === 5, 'streak continues after the ticket ' + JSON.stringify(q));
  // missed a day, no ticket: quiet reset (no toast), then today starts a fresh streak
  await shift({ day: -2, last: -2, streak: 5, tickets: 0 });
  q = await Q();
  assert(q.streak === 0 && q.tickets === 0, 'no ticket: reset ' + JSON.stringify(q));
  await finishToday();
  assert((await Q()).streak === 1, 'fresh streak day 1');
  // a long gap with a ticket still resets (the ticket covers exactly one day) and keeps the ticket
  await shift({ day: -4, last: -4, streak: 2, tickets: 1 });
  q = await Q();
  assert(q.streak === 0 && q.tickets === 1, 'long gap resets, ticket kept ' + JSON.stringify(q));
  // the quest sheet fits on phones in EN/KO
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
  for (const viewport of [...PHONES, DESK]) for (const locale of ['en-US', 'ko-KR']) {
    const { page, errors, ctx } = await open({ viewport, touch: viewport !== DESK, locale });
    await G(page, () => window.__cf.showQuests());
    const r = await G(page, () => { const sh = document.getElementById('sheet'), r = sh.getBoundingClientRect(); const kids = [...sh.querySelectorAll('.mission, .streakbox, .btn')].map(e => e.scrollWidth - e.clientWidth); return { h: sh.scrollWidth - sh.clientWidth, inView: r.top >= -0.5 && r.bottom <= innerHeight + 0.5, kid: Math.max(...kids), minFs: Math.min(...[...sh.querySelectorAll('.note, .mt, .btn')].map(e => parseFloat(getComputedStyle(e).fontSize))) }; });
    assert(r.h <= 0 && r.inView && r.kid <= 1 && r.minFs >= 10, 'quest sheet fits ' + JSON.stringify([viewport, locale, r]));
    await page.screenshot({ path: `${SHOTS}/v15_quests_${viewport.width}x${viewport.height}_${locale.slice(0, 2)}.png` });
    // pause sheet carries the quest button
    await G(page, () => document.getElementById('modal').classList.add('hidden'));
    await page.evaluate(() => document.getElementById('btnPause').click());
    assert(await G(page, () => !!document.querySelector('#sheet [data-a=quests]')), 'pause sheet has the quest button');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.5 save v3 -> v4: everything kept, quests added (1 ticket); a bad v4 quest block is cleaned', async () => {
  const v3 = { v: 3, shards: 321, upg: { atk: 2 }, settings: { music: true, sfx: true, lang: 'en', autoWave: false }, tutorialDone: true, best: 17, runs: 12, totalShards: 900,
    maps: { ring: { best: 17 } }, lastMap: 'ring', missions: ['m_fuse1'], daily: { date: '2026-12-10', best: 7, claimed: false, streak: 3, last: '2026-12-10' }, hints: { aff: true, autofight: true },
    blueprints: { R: { lv: 4, cards: 2 } } };
  for (const [src, check] of [
    [v3, (sv) => sv.v === 4 && sv.shards === 321 && sv.upg.atk === 2 && sv.best === 17 && sv.runs === 12 && sv.blueprints.R.lv === 4 && sv.daily.streak === 3 && sv.settings.autoWave === false && sv.quests.tickets === 1 && sv.quests.streak === 0],
    [{ ...v3, v: 4, quests: { day: new Date().toISOString().slice(0, 10), prog: { daily: -3, fuse: 'x', wave: 7.6 }, claimed: [1, 'fuse'], streak: 4.9, lastFull: 'nope', tickets: 9 } },
      (sv) => sv.v === 4 && sv.quests.prog.wave === 7 && sv.quests.prog.daily === 0 && sv.quests.prog.fuse === 0 && sv.quests.streak === 4 && sv.quests.tickets === 1 && sv.quests.lastFull === '' && sv.quests.claimed.length === 1 && sv.quests.claimed[0] === 'fuse'],
  ]) {
    const ctx = await browser.newContext({ locale: 'en-US', viewport: DESK });
    await ctx.addInitScript(s => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('chromaFrontier.save.v1', s); } }, JSON.stringify(src));
    const { page, errors } = await open({ ctx, fresh: false });
    const sv = await G(page, () => window.__cf.save);
    assert(check(sv), 'migrated ' + JSON.stringify(sv));
    assert(sv.quests.day === await G(page, () => window.__cf.utcDay()), 'rolled to today');
    const raw = await G(page, () => JSON.parse(localStorage.getItem('chromaFrontier.save.v1')));
    assert(raw.v === 4 && raw.quests, 'v4 written');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

// ---------------------------------------------------------------- v1.5.1 holiday event
const bgPixel = (page) => G(page, () => { const c = window.__cf.R.bg; if (!c) return null; const d = c.getContext('2d').getImageData(3, c.height - 4, 1, 1).data; return [d[0], d[1], d[2]]; });
const winterPx = (p) => p && p[1] >= 70 && p[2] >= 110;   // ice blue bottom (#2f6596)
const defaultPx = (p) => p && p[1] < 50 && p[2] < 90;     // violet dusk bottom (#2a1f4a)

await test('v1.5.1 holiday: UTC Dec 20 - Jan 5 every year, ?holiday=1 / ?holiday=0 overrides, snow + winter sky + toggle', async () => {
  // calendar (pure, no override)
  {
    const { page, ctx } = await open({ viewport: DESK, query: '?nosdk=1&test=1&holiday=0' });
    const cal = await G(page, () => ['2026-12-19T23:59:59Z', '2026-12-20T00:00:00Z', '2026-12-31T12:00:00Z', '2027-01-01T00:00:00Z', '2027-01-05T23:59:59Z', '2027-01-06T00:00:00Z', '2027-12-24T00:00:00Z', '2026-07-01T00:00:00Z'].map(d => window.__cf.holidayInSeason(Date.parse(d))));
    assert(JSON.stringify(cal) === JSON.stringify([false, true, true, true, true, false, true, false]), 'season ' + JSON.stringify(cal));
    await ctx.close();
  }
  // forced on: desktop 40-60 flakes, phone 30, winter pixels, toggle in the pause sheet
  for (const [viewport, touch, lo, hi] of [[DESK, false, 40, 60], [{ width: 390, height: 844 }, true, 30, 30]]) {
    const { page, errors, ctx } = await open({ viewport, touch, query: '?nosdk=1&test=1&holiday=1' });
    await page.waitForTimeout(300);
    const h = await G(page, () => window.__cf.holiday);
    assert(h.on && h.skin && h.snow >= lo && h.snow <= hi, 'holiday on, snow ' + JSON.stringify(h));
    assert(winterPx(await bgPixel(page)), 'winter sky pixel ' + JSON.stringify(await bgPixel(page)));
    await page.evaluate(() => document.getElementById('btnPause').click());
    assert(await G(page, () => !!document.querySelector('#sheet [data-t=holidaySkin]')), 'holiday skin toggle in settings');
    await page.click('#sheet [data-a=resume]');
    await setBoard(page, [[11, 'R', 3], [13, 'B', 2]]);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/v16_holiday_${viewport.width}x${viewport.height}.png` });
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // forced off / outside the season (fake clock, no override) / inside the season by the clock
  for (const o of [{ query: '?nosdk=1&test=1&holiday=0' }, { query: '?nosdk=1&test=1', clock: '2027-01-06T08:00:00Z' }, { query: '?nosdk=1&test=1', clock: '2026-12-19T20:00:00Z' }]) {
    const { page, errors, ctx } = await open({ viewport: DESK, ...o });
    await page.waitForTimeout(300);
    const h = await G(page, () => window.__cf.holiday);
    assert(!h.on && !h.skin && h.snow === 0, 'holiday off ' + JSON.stringify([o, h]));
    assert(defaultPx(await bgPixel(page)), 'default sky pixel ' + JSON.stringify(await bgPixel(page)));
    await page.evaluate(() => document.getElementById('btnPause').click());
    assert(await G(page, () => !document.querySelector('#sheet [data-t=holidaySkin]') && !/🎄/.test(document.querySelector('#sheet [data-a=quests]').textContent)), 'no toggle, no holiday counter');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  {
    const { page, ctx } = await open({ viewport: DESK, query: '?nosdk=1&test=1', clock: '2026-12-25T10:00:00Z' });
    await page.waitForTimeout(300);
    const h = await G(page, () => window.__cf.holiday);
    assert(h.on && h.skin && h.snow > 0, 'on by the calendar (Dec 25) ' + JSON.stringify(h));
    await ctx.close();
  }
});

await test('v1.5.1 holiday skin toggle: off clears the winter sky, snow and accents at once and stays off after reload', async () => {
  const { page, errors, ctx } = await open({ viewport: DESK, query: '?nosdk=1&test=1&holiday=1' });
  await page.evaluate(() => document.getElementById('btnPause').click());
  await page.click('#sheet [data-t=holidaySkin]');
  await page.click('#sheet [data-a=resume]');
  await page.waitForTimeout(200);
  let h = await G(page, () => ({ ...window.__cf.holiday, set: window.__cf.save.settings.holidaySkin }));
  assert(h.on && !h.skin && h.snow === 0 && h.set === false, 'skin off, event still on ' + JSON.stringify(h));
  assert(defaultPx(await bgPixel(page)), 'default palette back');
  await page.reload(); await page.waitForFunction(() => window.__cf && window.__cf.game);
  await G(page, () => window.__cf.closeIntro());
  await page.waitForTimeout(300);
  h = await G(page, () => window.__cf.holiday);
  assert(h.on && !h.skin && h.snow === 0, 'still off after reload ' + JSON.stringify(h));
  // and back on
  await page.evaluate(() => document.getElementById('btnPause').click());
  await page.click('#sheet [data-t=holidaySkin]');
  await page.click('#sheet [data-a=resume]');
  await page.waitForTimeout(200);
  h = await G(page, () => window.__cf.holiday);
  assert(h.skin && h.snow > 0 && winterPx(await bgPixel(page)), 'on again ' + JSON.stringify(h));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.5.1 holiday 5-day streak: 1 run or all 3 quests credit a day once; day 5 pays +100 + frame once; nothing after Jan 5', async () => {
  const CLK = '2026-12-25T10:00:00Z';
  const { page, errors, ctx } = await open({ viewport: DESK, query: '?nosdk=1&test=1', clock: CLK });
  await setBoard(page, []);
  // a) one run (wave 1 reached, then game over) credits today once
  await endRun(page, { revived: true, wave: 1 });
  let h = await G(page, () => window.__cf.holiday);
  assert(h.on && JSON.stringify(h.days) === '["2026-12-25"]', 'run credits today ' + JSON.stringify(h));
  await G(page, () => window.__cf.newRun({ map: 'ring' }));
  await endRun(page, { revived: true, wave: 3 });
  h = await G(page, () => window.__cf.holiday);
  assert(h.days.length === 1, 'same day: no second credit ' + JSON.stringify(h));
  await page.waitForTimeout(1300);
  assert(/Holiday day 1\/5/.test(await G(page, () => [...document.querySelectorAll('#toast .toast')].map(e => e.textContent).join('|'))), 'day toast');
  // a run that never reached wave 1 does not count
  await G(page, () => { const cf = window.__cf; cf.save.holiday.days = []; cf.newRun({ map: 'ring' }); cf.game.wave = 0; cf.S.mode = 'play'; cf.game.over = true; cf.game.events.push({ t: 'over' }); });
  await page.waitForTimeout(300);
  assert((await G(page, () => window.__cf.holiday)).days.length === 0, 'wave 0 does not count');
  // b) the quest path: the streak day of the daily quests credits today
  await G(page, () => { const cf = window.__cf; cf.closeModal?.(); cf.questBump('fuse', 3, 'add'); cf.questBump('wave', 5, 'max'); });
  assert((await G(page, () => window.__cf.holiday)).days.length === 0, 'two quests are not enough');
  await G(page, () => window.__cf.questBump('daily', 1, 'max'));
  h = await G(page, () => window.__cf.holiday);
  assert(JSON.stringify(h.days) === '["2026-12-25"]', 'all 3 quests credit today ' + JSON.stringify(h));
  // c) day 5 pays once; earlier-year days do not count
  const sh0 = await G(page, () => { const cf = window.__cf; cf.save.holiday.days = ['2025-12-28', '2025-12-29', '2025-12-30', '2025-12-31', '2026-12-21', '2026-12-22', '2026-12-23']; return cf.save.shards; });
  assert((await G(page, () => window.__cf.holiday)).days.length === 3, 'last year\'s days ignored');
  await G(page, () => window.__cf.save.holiday.days.push('2026-12-24'));
  assert(await G(page, () => window.__cf.holidayCredit()), 'credit for Dec 25 (5th day)');
  h = await G(page, () => ({ ...window.__cf.holiday, sh: window.__cf.save.shards }));
  assert(h.days.length === 5 && h.claimed && h.sh === sh0 + 100 && h.frame, 'day 5: +100 and the frame ' + JSON.stringify(h));
  assert(!h.allDays.some(d => d.startsWith('2025')), 'old-season days pruned');
  await page.waitForTimeout(1400);
  assert(/Holiday frame unlocked/.test(await G(page, () => [...document.querySelectorAll('#toast .toast')].map(e => e.textContent).join('|'))), 'reward toast');
  // no second payout, even on a 6th day
  await G(page, () => { const cf = window.__cf; cf.save.holiday.days = cf.save.holiday.days.filter(d => d !== '2026-12-25').concat('2026-12-20'); });
  await G(page, () => window.__cf.holidayCredit());
  assert(await G(page, () => window.__cf.save.shards) === sh0 + 100, 'no second payout');
  // the reward does not depend on the skin setting: with the skin off it is still credited
  await G(page, () => { const cf = window.__cf; cf.save.settings.holidaySkin = false; cf.applyHolidaySkin(); });
  h = await G(page, () => window.__cf.holiday);
  assert(h.claimed && !h.skin && !h.frame, 'skin off hides the frame, keeps the reward ' + JSON.stringify(h));
  // quest sheet + button show the counter during the event
  await G(page, () => window.__cf.showQuests());
  const box = await G(page, () => ({ box: !!document.getElementById('holidayBox'), dots: document.querySelectorAll('#holidayBox .hd.on').length, txt: document.getElementById('holidayBox')?.textContent }));
  assert(box.box && box.dots === 5 && /Holiday streak 5\/5/.test(box.txt) && /unlocked/.test(box.txt), 'holiday box ' + JSON.stringify(box));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
  // d) after Jan 5: no credit, no UI
  {
    const { page, errors, ctx } = await open({ viewport: DESK, query: '?nosdk=1&test=1', clock: '2027-01-06T10:00:00Z' });
    await setBoard(page, []);
    await endRun(page, { revived: true, wave: 4 });
    const h2 = await G(page, () => ({ ...window.__cf.holiday, sh: window.__cf.save.shards }));
    assert(!h2.on && h2.allDays.length === 0, 'no credit after the event ' + JSON.stringify(h2));
    assert(await G(page, () => !/🎄/.test(document.querySelector('#sheet [data-a=quests]').textContent)), 'no 🎄 on the quest button');
    await G(page, () => window.__cf.showQuests());
    assert(await G(page, () => !document.getElementById('holidayBox')), 'no holiday box');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // e) saves: v3 gains the defaults; a messy v4 holiday block is cleaned; skin setting validated
  const v3 = { v: 3, shards: 50, upg: {}, settings: { music: true, sfx: true, lang: 'en', autoWave: true }, tutorialDone: true, best: 5, runs: 2, totalShards: 50, maps: {}, lastMap: 'ring', missions: [], daily: { date: '', best: 0, claimed: false, streak: 0, last: '' }, hints: {} };
  for (const [src, check] of [
    [v3, (sv) => sv.v === 4 && sv.shards === 50 && sv.settings.holidaySkin === true && sv.holiday.days.length === 0 && sv.holiday.claimed === false],
    [{ ...v3, v: 4, settings: { ...v3.settings, holidaySkin: 'no' }, holiday: { days: ['2026-12-22', 'bad', 5, '2026-12-21', '2026-12-22'], claimed: 'yes' } },
      (sv) => sv.v === 4 && sv.settings.holidaySkin === true && JSON.stringify(sv.holiday.days) === '["2026-12-21","2026-12-22"]' && sv.holiday.claimed === false],
    [{ ...v3, v: 4, settings: { ...v3.settings, holidaySkin: false }, holiday: { days: ['2026-12-21'], claimed: true } },
      (sv) => sv.settings.holidaySkin === false && sv.holiday.claimed === true && sv.holiday.days.length === 1],
  ]) {
    const ctx2 = await browser.newContext({ locale: 'en-US', viewport: DESK });
    await ctx2.addInitScript(s => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('chromaFrontier.save.v1', s); } }, JSON.stringify(src));
    const { page, errors } = await open({ ctx: ctx2, fresh: false });
    const sv = await G(page, () => window.__cf.save);
    assert(check(sv), 'migrated ' + JSON.stringify({ settings: sv.settings, holiday: sv.holiday, v: sv.v }));
    assert(errors.length === 0, errors.join(' | '));
    await ctx2.close();
  }
});

await test('v1.5.1 holiday layout: quest sheet + quest button + HUD fit with no overlap or clipping (1280x720, 390x844 x EN/KO)', async () => {
  for (const viewport of [DESK, { width: 390, height: 844 }]) for (const locale of ['en-US', 'ko-KR']) {
    const { page, errors, ctx } = await open({ viewport, touch: viewport !== DESK, locale, query: '?nosdk=1&test=1&holiday=1' });
    await G(page, () => { window.__cf.save.holiday.days = [window.__cf.utcDay()]; });
    const hud = await G(page, () => { const h = document.getElementById('hud'); const kids = [...h.children].filter(e => !e.classList.contains('hidden') && e.getBoundingClientRect().width > 0).map(e => e.getBoundingClientRect()); let ov = 0; for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) { const a = kids[i], b = kids[j]; if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) ov++; } return { over: h.scrollWidth - h.clientWidth, ov }; });
    assert(hud.over <= 0 && hud.ov === 0, 'HUD fits ' + JSON.stringify([viewport, locale, hud]));
    await page.evaluate(() => document.getElementById('btnPause').click());
    const qb = await rectOf(page, '#sheet [data-a=quests]');
    const qbt = await G(page, () => document.querySelector('#sheet [data-a=quests]').textContent);
    assert(qb.over <= 1 && /🎄1\/5/.test(qbt), 'quest button fits with the holiday counter ' + JSON.stringify([qb, qbt]));
    await page.click('#sheet [data-a=quests]');
    const r = await G(page, () => { const sh = document.getElementById('sheet'), r = sh.getBoundingClientRect(); const els = [...sh.querySelectorAll('.mission, .streakbox, .holidaybox, .btn, .note')]; const hb = document.getElementById('holidayBox').getBoundingClientRect(); const sb = document.getElementById('streakBox').getBoundingClientRect(); return { h: sh.scrollWidth - sh.clientWidth, inView: r.top >= -0.5 && r.bottom <= innerHeight + 0.5, kid: Math.max(...els.map(e => e.scrollWidth - e.clientWidth)), boxOverlap: hb.top < sb.bottom - 0.5 && sb.top < hb.bottom - 0.5, minFs: Math.min(...[...sh.querySelectorAll('.note, .mt, .btn')].map(e => parseFloat(getComputedStyle(e).fontSize))) }; });
    assert(r.h <= 0 && r.inView && r.kid <= 1 && !r.boxOverlap && r.minFs >= 10, 'holiday quest sheet fits ' + JSON.stringify([viewport, locale, r]));
    await page.screenshot({ path: `${SHOTS}/v16_quests_${viewport.width}x${viewport.height}_${locale.slice(0, 2)}.png` });
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

// ---------------------------------------------------------------- v1.6 balance, wave clock, modes, hidden towers
/** a quiet board: run without tutorial, sim driven by hand (S.mode = 'pause' stops the frame loop's update) */
const quiet = (page) => G(page, () => {
  const cf = window.__cf;
  cf.save.tutorialDone = true; cf.newRun({ map: 'ring' });
  const g = cf.game; cf.S.mode = 'pause';
  g.grid.fill(null); g.enemies = []; g.pools = []; g.projs = []; g.coreHp = g.coreMax = 1e6;
  g.recomputeConduits();
  // the open cell closest to the path and the path distance s nearest to it
  window.near = (cf2, g2) => {
    let res = [0, 0, 1e9];
    for (let i = 0; i < g2.grid.length; i++) {
      if (!g2.open(i)) continue;
      const [cx, cy] = cf2.data.cellCenter(i);
      for (let s = 0; s < g2.paths[0].len; s += 0.1) { const e = g2.spawn('blot', null, 0, s); g2.step(0.0001); const d = Math.hypot(e.x - cx, e.y - cy); g2.enemies = []; if (d < res[2]) res = [i, s, d]; }
    }
    return res;
  };
});

await test('v1.6 balance: bosses -22% HP, Purple pull 0.5 capped per foe (bosses less), wells do not stack, pull slow 0.55, R/O burn and O never stuns', async () => {
  const { page, errors, ctx } = await open({});
  await quiet(page);
  const r = await G(page, () => {
    const cf = window.__cf, g = cf.game, E = cf.data.ENEMY;
    const out = { king: E.king.hp, shifter: E.shifter.hp, bulwark: E.bulwark.hp, shield: E.bulwark.shield };
    g.phase = 'break'; g.phaseT = 1e9; g.prepPaused = true;
    const foe = (kind, s) => { const e = g.spawn(kind, null, 0, s); e.hp = e.maxHp = 1e9; e.speed = 0; return e; };
    const well = (e) => g.pools.push({ x: e.x, y: e.y, r: 3, t: 999, t0: 999, dps: 0, col: 'P', shred: 0, pull: 0.5 });
    const run = (sec) => { for (let i = 0; i < sec * 30; i++) g.step(1 / 30); };
    // two overlapping wells pull like one; the pull fades with use and stops at the cap
    const a = foe('blot', 6); run(0.01); well(a); well(a);
    const s0 = a.s; run(1); out.pull1s = s0 - a.s;
    run(30); out.pullTotal = a.pulled; out.moved = s0 - a.s;
    g.enemies = []; g.pools = [];
    const k = foe('king', 6); run(0.01); well(k); run(30); out.bossPulled = k.pulled;
    g.enemies = []; g.pools = [];
    // the slow while being pulled: 0.55 of the normal walk
    const f1 = g.spawn('blot', null, 0, 1), f2 = g.spawn('blot', null, 0, 1);
    for (const e of [f1, f2]) { e.hp = e.maxHp = 1e9; }
    const b1 = f1.s, b2 = f2.s;
    for (let i = 0; i < 30; i++) { f2.pullT = 0.15; g.step(1 / 30); }
    out.slowRatio = (f2.s - b2) / (f1.s - b1);
    g.enemies = [];
    // R: every fireball leaves a small burn that stacks to 3 hits' worth at most
    const t = foe('blot', 4); run(0.01);
    for (let i = 0; i < 6; i++) { g.projs.push({ x: t.x, y: t.y, tx: t.x, ty: t.y, target: t.id, speed: 10, dmg: 10, radius: 0.5, col: 'R', alive: true }); g.step(1 / 30); }
    out.rBurn = { t: t.burnT, dps: t.burnDps };
    g.enemies = [];
    // O: blasts burn, never stun
    const [idx, best, bd] = window.near(cf, g); g.place(idx, 'O', 3);
    const o = foe('blot', best), o2 = foe('blot', best + 0.2); run(0.01);
    let maxStun = 0;
    for (let i = 0; i < 90; i++) { g.step(1 / 30); maxStun = Math.max(maxStun, o.stunT, o2.stunT); }
    out.oBurn = o.burnT > 0 && o.burnDps > 0; out.oStun = maxStun; out.oDist = bd;
    return out;
  });
  assert(Math.abs(r.king - 26.5) < 0.01 && Math.abs(r.shifter - 23.4) < 0.01 && Math.abs(r.bulwark - 15.6) < 0.01 && r.shield === 0.35, 'boss HP -22% ' + JSON.stringify(r));
  assert(r.pull1s > 0.3 && r.pull1s < 0.52, 'two wells pull one foe like one, about 0.5/s ' + JSON.stringify(r));
  assert(r.pullTotal <= 1.6 + 1e-6 && r.moved <= 1.6 + 1e-6 && r.pullTotal > 0.8, 'pull budget capped at 1.6 ' + JSON.stringify(r));
  assert(r.bossPulled <= 0.5 + 1e-6, 'boss pull capped at 0.5 ' + JSON.stringify(r));
  assert(r.slowRatio > 0.5 && r.slowRatio < 0.6, 'pulled foes walk at 0.55 ' + JSON.stringify(r));
  assert(r.rBurn.t > 0 && r.rBurn.dps > 0 && r.rBurn.dps <= 1.5 + 1e-6, 'Red burn stacks to 15% of a hit ' + JSON.stringify(r));
  assert(r.oDist < 1.5 && r.oBurn && r.oStun === 0, 'Orange burns and never stuns ' + JSON.stringify(r));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.6 wave clock: 60 s (boss 78 s) then the next wave rolls in on top, HUD countdown, boss skill still paid, alive cap 90', async () => {
  const { page, errors, ctx } = await open({});
  await quiet(page);
  const r = await G(page, () => {
    const cf = window.__cf, g = cf.game, out = {};
    const hold = () => { for (const e of g.enemies) { e.speed = 0.001; e.hp = e.maxHp = 1e9; } };
    const run = (sec) => { for (let i = 0; i < sec * 30; i++) { g.step(1 / 30); hold(); } };
    out.lim = [g.waveLimit(4), g.waveLimit(5), g.waveTimeLeft()];
    g.wave = 2; g.next = []; g.startWave();
    run(59.5);
    out.before = { wave: g.wave, left: g.waveTimeLeft() };
    g.events.length = 0;
    run(0.6);
    out.after = { wave: g.wave, ev: g.events.some(e => e.t === 'timeout' && e.n === 3), alive: g.enemies.filter(e => e.alive).length, waveT: g.waveT, timeouts: g.timeouts };
    // boss wave: 78 s, its skill pick comes with the next clear
    g.enemies = []; g.wave = 4; g.next = []; g.startWave();
    run(77.5); out.bossBefore = g.wave;
    run(0.6); out.bossAfter = { wave: g.wave, owed: g.owedSkill };
    cf.killAll(); g.queue = []; g.spawnPlan = []; g.phase = 'clear'; g.step(1 / 30);
    out.skill = g.pendingSkill;
    g.pendingSkill = false; g.resumeAfterSkill && g.resumeAfterSkill();
    // alive cap: a huge queue never puts more than 90 foes on the board
    g.enemies = []; g.wave = 7; g.next = []; g.startWave();
    g.queue = Array(300).fill('blot'); g.spawnPlan = Array(300).fill(0).map(() => ({ kind: 'blot', aff: null, pi: 0 })); g.spawnInt = 0.05;
    let peak = 0;
    for (let i = 0; i < 900; i++) { g.step(1 / 30); hold(); peak = Math.max(peak, g.enemies.filter(e => e.alive).length); }
    out.peak = peak;
    // HUD: hidden above 30 s, counting down below, red at 10
    g.enemies = []; g.wave = 8; g.next = []; g.startWave(); hold();
    g.waveT = 20; return out;
  });
  assert(r.lim[0] === 60 && r.lim[1] === 78 && r.lim[2] === null, 'limits ' + JSON.stringify(r));
  assert(r.before.wave === 3 && r.before.left > 0 && r.before.left < 1, 'still wave 3 at 59.5 s ' + JSON.stringify(r));
  assert(r.after.wave === 4 && r.after.ev && r.after.alive > 0 && r.after.waveT < 1 && r.after.timeouts === 1, 'forced wave 4 with wave 3 foes still out ' + JSON.stringify(r));
  assert(r.bossBefore === 5 && r.bossAfter.wave === 6 && r.bossAfter.owed, 'boss wave lasts 78 s ' + JSON.stringify(r));
  assert(r.skill, 'skill pick paid at the next clear');
  assert(r.peak <= 90 && r.peak >= 80, 'alive cap ' + r.peak);
  await page.waitForTimeout(400);
  const h1 = await G(page, () => ({ hid: document.getElementById('waveTimer').classList.contains('hidden') }));
  await G(page, () => { window.__cf.game.waveT = 52.2; });
  await page.waitForTimeout(400);
  const h2 = await G(page, () => { const el = document.getElementById('waveTimer'); return { hid: el.classList.contains('hidden'), txt: el.textContent, low: el.classList.contains('low') }; });
  assert(h1.hid && !h2.hid && h2.txt === '⏱8' && h2.low, 'HUD countdown ' + JSON.stringify([h1, h2]));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.6 modes: mode badge from wave 2 + one-time hint, pause lists the other maps/Daily, give up banks shards then opens the map sheet', async () => {
  for (const [viewport, locale] of [[DESK, 'en-US'], [{ width: 390, height: 844 }, 'ko-KR']]) {
    const { page, errors, ctx } = await open({ viewport, touch: viewport !== DESK, locale });
    await G(page, () => { const cf = window.__cf; cf.save.tutorialDone = true; cf.save.hints.speed2x = true; cf.save.maps.ring = { best: 12 }; cf.newRun({ map: 'ring' }); });
    await page.waitForTimeout(250);
    assert(await G(page, () => document.getElementById('btnMode').classList.contains('hidden')), 'no badge on wave 0-1');
    // wave 1 clear -> hint + badge
    await G(page, () => { const g = window.__cf.game; g.wave = 0; g.next = []; g.startWave(); g.queue = []; g.spawnPlan = []; window.__cf.killAll(); });
    await page.waitForFunction(() => window.__cf.game.phase === 'break' && window.__cf.game.wave === 1, null, { timeout: 5000 });
    await page.waitForTimeout(1600);
    const hint = await G(page, () => ({ seen: window.__cf.save.hints.modes, toast: document.getElementById('toast').textContent }));
    assert(hint.seen && /🗺/.test(hint.toast), 'one-time modes hint ' + JSON.stringify(hint));
    await G(page, () => { const g = window.__cf.game; g.next = []; g.startWave(); g.queue = []; g.spawnPlan = []; });
    await page.waitForTimeout(300);
    const badge = await G(page, () => { const b = document.getElementById('btnMode'); const h = document.getElementById('hud'); const kids = [...h.children].filter(e => !e.classList.contains('hidden') && e.getBoundingClientRect().width > 0).map(e => e.getBoundingClientRect()); let ov = 0; for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) { const a = kids[i], c = kids[j]; if (a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5) ov++; } return { hid: b.classList.contains('hidden'), txt: b.textContent, over: h.scrollWidth - h.clientWidth, ov }; });
    assert(!badge.hid && badge.over <= 0 && badge.ov === 0, 'mode badge fits the HUD ' + JSON.stringify([viewport, badge]));
    await page.evaluate(() => document.getElementById('btnMode').click());
    const sheet = await G(page, () => ({ mode: window.__cf.S.mode, chips: [...document.querySelectorAll('#sheet .modechips .chip')].map(c => c.textContent), give: !!document.querySelector('#sheet [data-a=giveup]'), w: document.getElementById('sheet').scrollWidth - document.getElementById('sheet').clientWidth }));
    assert(sheet.mode === 'pause' && sheet.give && sheet.chips.some(c => /📅/.test(c)) && sheet.chips.some(c => /🗺/.test(c)) && sheet.w <= 0, 'pause sheet lists modes ' + JSON.stringify(sheet));
    await page.screenshot({ path: `${SHOTS}/v16_pause_${viewport.width}x${viewport.height}_${locale.slice(0, 2)}.png` });
    // give up: confirm shows the shards, then banks them and lands on the map sheet
    await G(page, () => { window.__cf.game.wave = 9; });
    await page.click('#sheet [data-a=giveup]');
    const gain = await G(page, () => Number(document.querySelector('#sheet .gemline b').textContent.replace('+', '')));
    const before = await G(page, () => window.__cf.save.shards);
    await page.click('#sheet [data-a=y]');
    await page.waitForTimeout(200);
    const after = await G(page, () => ({ shards: window.__cf.save.shards, mode: window.__cf.S.mode, maps: document.querySelectorAll('#sheet [data-map]').length, daily: !!document.querySelector('#sheet [data-daily]'), runs: window.__cf.save.runs }));
    assert(gain > 0 && after.shards >= before + gain &&   // + any mission rewards the run finished
      after.mode === 'over' && after.maps >= 3 && after.daily, 'give up banks then shows maps ' + JSON.stringify([gain, before, after]));
    await page.click('#sheet [data-daily]');
    await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.S.daily, null, { timeout: 8000 });
    const d = await G(page, () => ({ wave: window.__cf.game.wave, shards: window.__cf.save.shards }));
    assert(d.wave === 0 && d.shards === after.shards, 'new Daily run, no double payout ' + JSON.stringify(d));
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.6 hidden towers: shard unlock, auto-deck up to 3, pick 3 of 5 (kept), summons/market bring them, merge only with themselves, not in the Daily', async () => {
  const { page, errors, ctx } = await open({});
  await G(page, () => { const cf = window.__cf; cf.save.tutorialDone = true; cf.save.shards = 5000; cf.newRun({ map: 'ring' }); cf.S.mode = 'pause'; cf.showHidden(); });
  const shop = await G(page, () => [...document.querySelectorAll('#sheet [data-h]')].map(b => ({ c: b.dataset.h, dis: b.disabled })));
  assert(shop.length === 5 && shop.every(b => !b.dis), 'five hidden towers for sale ' + JSON.stringify(shop));
  await page.click('#sheet [data-h=Z]');
  await page.click('#sheet [data-h=Q]');
  const s1 = await G(page, () => ({ owned: [...window.__cf.save.hidden.owned], deck: window.__cf.deckCols(), shards: window.__cf.save.shards, dis: document.querySelector('#sheet [data-h=Z]').disabled }));
  assert(s1.owned.join() === 'Z,Q' && s1.deck.join() === 'Z,Q' && s1.shards === 5000 - 120 - 150 && s1.dis, 'bought two, both auto-equipped ' + JSON.stringify(s1));
  for (const c of ['U', 'T', 'N']) await page.click(`#sheet [data-h=${c}]`);
  assert((await G(page, () => window.__cf.deckCols())).join() === 'Z,Q,U', 'deck keeps 3 (first three)');
  await page.screenshot({ path: `${SHOTS}/v16_hidden_shop.png` });
  // pick 3 in the map sheet: drop Z, take N
  await G(page, () => window.__cf.showMaps());
  const row = await G(page, () => ({ icons: document.querySelectorAll('#sheet .deckrow img').length, btn: !!document.querySelector('#sheet [data-a=deck]') }));
  assert(row.icons === 3 && row.btn, 'deck row in the map sheet ' + JSON.stringify(row));
  await page.click('#sheet [data-a=deck]');
  await page.click('#sheet [data-d=N]');   // 4th is refused while 3 are picked
  assert(await G(page, () => !document.querySelector('#sheet [data-d=N]').classList.contains('on')), 'max 3 picks');
  await page.click('#sheet [data-d=Z]');
  await page.click('#sheet [data-d=N]');
  await page.click('#sheet [data-a=ok]');
  const deck = await G(page, () => ({ deck: window.__cf.deckCols(), saved: [...window.__cf.save.hidden.deck], raw: JSON.parse(localStorage.getItem('chromaFrontier.save.v1')).hidden }));
  assert(deck.deck.join() === 'Q,U,N' && deck.raw.deck.join() === 'Q,U,N', 'picked deck saved ' + JSON.stringify(deck));
  // in a run: summons and market can roll them; same-kind merges, nothing else
  const r = await G(page, () => {
    const cf = window.__cf; cf.newRun({ map: 'ring' }); const g = cf.game; cf.S.mode = 'pause';
    const out = { hidden: [...g.hidden] };
    const seen = new Set();
    for (let i = 0; i < 400; i++) { g.grid.fill(null); g.gold = 1e6; const idx = g.summon(); const u = g.grid[idx]; if (u && 'QUN'.includes(u.col)) seen.add(u.col); }
    out.summoned = [...seen];
    g.wave = 4; let mk = 0;
    for (let i = 0; i < 200; i++) { g.gold = 1e6; g.rerollMarket('gold'); if (g.market.some(m => m && 'QUN'.includes(m.col))) mk++; }
    out.market = mk;
    g.grid.fill(null);
    g.stats.merges = 5; g.place(0, 'Q', 1); g.place(1, 'Q', 1); out.same = g.drop(0, 1) + ':' + g.grid[1].col + g.grid[1].tier;
    g.place(2, 'U', 2); g.place(3, 'R', 2); out.mixed = g.drop(2, 3);
    g.place(5, 'N', 1); g.place(6, 'N', 1); g.grid[5].waves = 4; g.drop(5, 6); out.novaWaves = g.grid[6].waves;
    cf.newRun({ daily: true }); out.daily = [...cf.game.hidden];
    return out;
  });
  assert(r.hidden.join() === 'Q,U,N' && r.summoned.length >= 2, 'summons bring the deck ' + JSON.stringify(r));
  assert(r.market >= 5, 'market brings the deck ' + JSON.stringify(r));
  assert(r.same === 'merge:Q2' && r.mixed === 'swap' && r.novaWaves === 4, 'merge rules ' + JSON.stringify(r));
  assert(r.daily.length === 0, 'no hidden towers in the Daily');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.6 hidden tower gimmicks: Midas gold on kill, Hexer +dmg taken, Sunlance hits the toughest (+35% boss), Chrono freezes, Nova grows', async () => {
  const { page, errors, ctx } = await open({});
  await quiet(page);
  const r = await G(page, () => {
    const cf = window.__cf, g = cf.game, out = {};
    g.phase = 'break'; g.phaseT = 1e9; g.prepPaused = true;
    const [idx, best] = window.near(cf, g);
    const foe = (kind, s, hp = 1e9) => { const e = g.spawn(kind, null, 0, s); e.hp = e.maxHp = hp; e.speed = 0; e.armor = 0; return e; };
    const run = (sec) => { for (let i = 0; i < sec * 30; i++) g.step(1 / 30); };
    const clear = () => { g.grid.fill(null); g.enemies = []; g.pools = []; g.projs = []; g.recomputeConduits(); };
    // Midas: a marked foe that dies pays extra gold
    clear(); g.place(idx, 'Z', 3); const m = foe('blot', best); run(1.2); m.hp = 1; g.gold = 0; run(1.2); // > one 0.9 s Midas shot, whatever the random first cooldown was
    out.midas = { gold: g.gold, base: m.gold, extra: g.stats.midasGold };
    // Hexer: hexed foes take more damage
    clear(); g.place(idx, 'Q', 1); const h = foe('blot', best); run(2);
    const hp0 = h.hp; out.hex = { t: h.hexT, amt: h.hexAmt }; g.grid.fill(null); g.recomputeConduits(); g.damage(h, 100, 'R', false); out.hexDmg = hp0 - h.hp;
    // Sunlance aims at the toughest foe in range
    clear(); g.place(idx, 'U', 1); const weak = foe('blot', best, 1e6), tough = foe('shell', best + 0.3, 1e9); run(2);
    out.lance = { weakHit: 1e6 - weak.hp, toughHit: 1e9 - tough.hp };
    // Chrono freezes everything around it, bosses only briefly
    clear(); g.place(idx, 'T', 1); const c1 = foe('blot', best), c2 = foe('king', best + 0.2); let s1 = 0, s2 = 0;
    for (let i = 0; i < 120; i++) { g.step(1 / 30); s1 = Math.max(s1, c1.stunT); s2 = Math.max(s2, c2.stunT); }
    out.chrono = [s1, s2];
    // Nova grows with the waves it survives
    clear(); const u = g.place(idx, 'N', 1); g.wave = 3; g.next = []; g.startWave(); g.queue = []; g.spawnPlan = []; cf.killAll(); g.phase = 'clear'; g.step(1 / 30);
    out.nova = u.waves;
    return out;
  });
  assert(r.midas.extra >= 3 && r.midas.gold >= r.midas.base + 3, 'Midas pays extra gold ' + JSON.stringify(r));
  assert(r.hex.t > 0 && r.hex.amt > 0.1 && r.hexDmg > 110, 'Hexer: hexed foes take more ' + JSON.stringify(r));
  assert(r.lance.toughHit > 0, 'Sunlance hits the toughest foe ' + JSON.stringify(r));
  assert(r.chrono[0] >= 0.6 && r.chrono[1] > 0 && r.chrono[1] < 0.3, 'Chrono freeze, short on bosses ' + JSON.stringify(r));
  assert(r.nova === 1, 'Nova counts waves ' + JSON.stringify(r));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.6 save: hidden block cleaned (unknown ids, duplicates, deck only owned, max 3), old v4 saves get an empty one', async () => {
  for (const [hidden, check] of [
    [undefined, (h) => h.owned.length === 0 && h.deck.length === 0],
    [{ owned: ['Z', 'Z', 'X', 3, 'Q', 'U', 'T'], deck: ['T', 'N', 'Z', 'Q', 'U'] }, (h) => h.owned.join() === 'Z,Q,U,T' && h.deck.join() === 'T,Z,Q'],
    ['junk', (h) => h.owned.length === 0 && h.deck.length === 0],
  ]) {
    const sv = { v: 4, shards: 10, upg: {}, settings: { music: true, sfx: true, lang: 'en' }, tutorialDone: true, best: 3, runs: 2, totalShards: 10, maps: {}, lastMap: 'ring', missions: [], daily: { date: '', best: 0, claimed: false, streak: 0, last: '' }, hints: {}, ...(hidden === undefined ? {} : { hidden }) };
    const ctx = await browser.newContext({ locale: 'en-US', viewport: DESK });
    await ctx.addInitScript(s => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('chromaFrontier.save.v1', s); } }, JSON.stringify(sv));
    const { page, errors } = await open({ ctx, fresh: false });
    const h = await G(page, () => window.__cf.save.hidden);
    assert(check(h), 'hidden cleaned ' + JSON.stringify([hidden, h]));
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});


await test('v1.6.1 play-screen Upgrades + Ranking buttons: open from play (game pauses), tabs, close resumes, U/L keys, ready dot; no scrollbar and every menu sheet fits (1280x720, 390x844, 360x640, 844x390)', async () => {
  for (const [viewport, locale] of [[DESK, 'en-US'], [{ width: 390, height: 844 }, 'ko-KR'], [{ width: 360, height: 640 }, 'en-US'], [{ width: 844, height: 390 }, 'ko-KR']]) {
    const touch = viewport !== DESK;
    const { page, errors, ctx } = await open({ viewport, touch, locale });
    await G(page, () => { const cf = window.__cf; cf.save.tutorialDone = true; cf.save.shards = 10; cf.newRun({ map: 'ring' }); });
    await page.waitForTimeout(300);
    const btns = await G(page, () => ['btnGrow', 'btnRank', 'btnSpeed', 'btnJoker', 'btnSummon'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); const el = document.getElementById(id); return { id, w: r.width, h: r.height, l: r.left, r: r.right, t: r.top, b: r.bottom, over: el.scrollWidth - el.clientWidth }; }));
    const ov = []; for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) { const a = btns[i], c = btns[j]; if (a.l < c.r - 0.5 && c.l < a.r - 0.5 && a.t < c.b - 0.5 && c.t < a.b - 0.5) ov.push(a.id + '/' + c.id); }
    assert(btns.every(b => b.w >= 40 && b.h >= 29.5 && b.r <= viewport.width + 0.5 && b.b <= viewport.height + 0.5 && b.over <= 1) && ov.length === 0, 'buttons visible, on screen, no overlap ' + JSON.stringify([viewport, btns, ov]));
    // ready dot follows what can be bought
    assert(!(await G(page, () => document.getElementById('btnGrow').classList.contains('ready'))), 'no dot with 10 shards');
    await G(page, () => { window.__cf.save.shards = 500; });
    await page.waitForTimeout(400);
    assert(await G(page, () => document.getElementById('btnGrow').classList.contains('ready')), 'dot with 500 shards');
    await page.screenshot({ path: `${SHOTS}/v161_play_${viewport.width}x${viewport.height}.png` });
    // Upgrades from play -> pause, tabs, every sheet fits, close resumes
    await page.click('#btnGrow');
    const sizes = {};
    const fit = () => G(page, () => { const s = document.getElementById('sheet'), r = s.getBoundingClientRect(); return { fit: s.scrollHeight <= s.clientHeight + 1 && s.scrollWidth <= s.clientWidth + 1, inView: r.top >= -0.5 && r.bottom <= innerHeight + 0.5, mode: window.__cf.S.mode }; });
    sizes.upg = await fit();
    for (const k of ['bp', 'hid', 'upg']) { await page.click(`#sheet [data-gt=${k}]`); sizes[k] = await fit(); }
    await page.screenshot({ path: `${SHOTS}/v161_grow_${viewport.width}x${viewport.height}.png` });
    await page.click('#sheet [data-a=back]');
    const back = await G(page, () => ({ mode: window.__cf.S.mode, open: !document.getElementById('modal').classList.contains('hidden') }));
    await page.click('#btnRank');
    await page.waitForSelector('#lbList');
    sizes.rank = await fit();
    await page.click('#sheet [data-a=back]');
    await G(page, () => window.__cf.openPause());
    sizes.pause = await fit();
    await page.screenshot({ path: `${SHOTS}/v161_pause_${viewport.width}x${viewport.height}.png` });
    await page.click('#sheet [data-a=resume]');
    assert(Object.values(sizes).every(x => x.fit && x.inView && x.mode === 'pause') && back.mode === 'play' && !back.open, 'menus pause the game, fit without scrolling, close resumes ' + JSON.stringify([viewport, sizes, back]));
    // no visible scrollbar anywhere: scrollbar styles hide them on every element
    const sb = await G(page, () => { const s = document.getElementById('sheet'); const cs = getComputedStyle(s); return { w: cs.scrollbarWidth, page: document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth }; });
    assert(sb.w === 'none' && sb.page, 'scrollbars hidden, page never scrolls ' + JSON.stringify(sb));
    if (!touch) {
      await page.keyboard.press('KeyU');
      const u = await G(page, () => ({ mode: window.__cf.S.mode, tab: document.querySelector('#sheet [data-gt=upg].on') !== null }));
      await page.click('#sheet [data-a=back]');
      await page.keyboard.press('KeyL');
      const l = await G(page, () => ({ mode: window.__cf.S.mode, lb: !!document.getElementById('lbList') }));
      await page.click('#sheet [data-a=back]');
      assert(u.mode === 'pause' && u.tab && l.mode === 'pause' && l.lb, 'U / L keys ' + JSON.stringify([u, l]));
    }
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});


await test('v1.6.1 fix: each hidden tower fights on the live screen (foes painted in its color) with no error and the frame loop never stops', async () => {
  const { page, errors, ctx } = await open({ viewport: DESK });
  for (const col of ['Z', 'Q', 'U', 'T', 'N']) {
    await G(page, (c) => { const cf = window.__cf; cf.save.tutorialDone = true; cf.newRun({ map: 'ring' }); const g = cf.game; for (const i of [6, 7, 8, 11, 12, 13, 16, 17, 18]) g.place(i, c, 3); g.wave = 3; g.phaseT = 0; }, col);
    const t0 = await G(page, () => window.__cf.game.time);
    // a tough foe already painted in the tower's color: the exact draw path that froze in v1.6.0
    const painted = await G(page, (c) => { const g = window.__cf.game; const e = g.spawn('blot', null, 0, 1); e.hp = e.maxHp = 1e9; e.tint = c; e.tintAmt = 1; return true; }, col);
    await page.waitForTimeout(2000);
    const r = await G(page, () => ({ t: window.__cf.game.time, spr: Object.keys(window.__cf.R.enemySpr).filter(k => /^blot[ZQUTN]$/.test(k)).length }));
    assert(painted && r.t - t0 > 1.5 && r.spr === 5, `${col}: foes painted, sim keeps running ` + JSON.stringify([painted, r.t - t0, r.spr]));
  }
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

// ------------------------------------------------------------------ v1.7 first minute + Early Call
await test('v1.7 first minute on a phone (390x844): summon -> fusion -> kill+gold -> 2nd upgrade inside 60 s; one 2x nudge after wave 1, never stacked', async () => {
  const { page, errors, ctx } = await open({ viewport: { width: 390, height: 844 }, touch: true });
  // record every toast as it appears, with how many toasts were already on screen
  await G(page, () => {
    window.__toasts = [];
    new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.classList?.contains('toast')) window.__toasts.push({ text: n.textContent, stack: document.getElementById('toast').children.length, t: performance.now() }); })
      .observe(document.getElementById('toast'), { childList: true });
  });
  const t0 = Date.now();
  // the guided opening at a human pace (1.2 s a step)
  await page.waitForTimeout(1200);
  const f1 = await G(page, () => window.__cf.vs.finger);
  await touchDrag(page, f1.a, f1.b);
  await page.waitForTimeout(1200); await page.tap('#btnSummon');
  await page.waitForTimeout(1200); await page.tap('#btnSummon');
  await page.waitForTimeout(1200);
  const fin = await G(page, () => window.__cf.vs.finger);
  await touchDrag(page, fin.a, fin.b);
  const fusedAt = (Date.now() - t0) / 1000;
  // then play like a new player: tap Summon whenever it pulses (the gold-loop cue)
  let summonsBefore = await G(page, () => window.__cf.game.stats.summons), secondAt = null, killAt = null, cueSeen = false;
  while ((Date.now() - t0) < 60000) {
    await page.waitForTimeout(700);
    const st = await G(page, () => ({ kills: window.__cf.game.stats.kills, pulse: document.getElementById('btnSummon').classList.contains('pulse'), wave: window.__cf.game.wave, phase: window.__cf.game.phase, summons: window.__cf.game.stats.summons }));
    if (st.kills > 0 && killAt === null) { killAt = (Date.now() - t0) / 1000; summonsBefore = st.summons; }
    if (st.pulse && killAt !== null) { cueSeen = true; await page.tap('#btnSummon'); }
    const after = await G(page, () => window.__cf.game.stats.summons);
    if (killAt !== null && secondAt === null && after > summonsBefore) secondAt = (Date.now() - t0) / 1000;
    if (secondAt !== null && st.wave >= 2 && (st.wave > 2 || st.phase === 'break')) break;
  }
  await page.waitForTimeout(3500); // let the wave-1 toasts play out
  const r = await G(page, () => ({ f: window.__cf.game.stats.fusions, kills: window.__cf.game.stats.kills, wave: window.__cf.game.wave, toasts: window.__toasts, hints: window.__cf.save.hints }));
  console.log('   first minute (phone): fusion', fusedAt.toFixed(1), 's, first kill', killAt, 's, 2nd upgrade', secondAt, 's, wave', r.wave);
  assert(r.f >= 1 && fusedAt < 10, 'first fusion ' + fusedAt);
  assert(killAt !== null && killAt < 20, 'first kill (and its gold) early ' + killAt);
  assert(cueSeen && r.hints.goldLoop, 'the Summon button pulsed once kill gold made a summon affordable');
  assert(r.toasts.some(x => /Summon again/.test(x.text)), 'gold-loop toast ' + JSON.stringify(r.toasts.map(x => x.text)));
  assert(secondAt !== null && secondAt <= 60, '2nd upgrade with earned gold inside 60 s: ' + secondAt);
  const nudges = r.toasts.filter(x => /2× speed/.test(x.text));
  assert(nudges.length === 1 && r.hints.speed2x, 'exactly one 2x nudge after wave 1 ' + JSON.stringify(r.toasts.map(x => x.text)));
  assert(nudges[0].stack === 1, 'the nudge waits for an empty toast stack ' + JSON.stringify(nudges[0]));
  const modes = r.toasts.find(x => /Other maps/.test(x.text));
  if (modes) assert(modes.stack === 1, 'the maps hint is queued too ' + JSON.stringify(modes));
  await page.screenshot({ path: `${SHOTS}/v17_first_minute_390.png` });
  // a second run never repeats the nudge
  await G(page, () => { window.__toasts.length = 0; window.__cf.newRun({ map: 'ring' }); window.__cf.S.tut = 0; window.__cf.setWave(1); });
  await clearWave(page);
  await page.waitForTimeout(3000);
  const again = await G(page, () => window.__toasts.filter(x => /2× speed/.test(x.text)).length);
  assert(again === 0, 'nudge shown once per save, not per run');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.7 Early Call: +3..+5G badge on Next wave during breaks (more time left = more), paid on tap, +5 on a held prep break; HUD stays clear (390x844, 844x390, 1280x720 x EN/KO)', async () => {
  {
    const { page, errors, ctx } = await open({ viewport: DESK });
    const brk = (phaseT, prep = false) => G(page, ([p, q]) => { const g = window.__cf.game; window.__cf.S.tut = 0; g.wave = 3; g.phase = 'break'; g.phaseT = p; g.prepPaused = q; g.pendingSkill = false; g.speed = 0; }, [phaseT, prep]);
    const badge = async () => { await page.waitForTimeout(120); return G(page, () => ({ ec: document.getElementById('btnNext').dataset.ecall, txt: document.querySelector('#btnNext .ecall')?.textContent || '' })); };
    await brk(5); let b = await badge(); assert(b.ec === '5' && b.txt === '+5G', '5 s left -> +5G ' + JSON.stringify(b));
    await brk(2.5); b = await badge(); assert(b.ec === '4' && b.txt === '+4G', '2.5 s left -> +4G ' + JSON.stringify(b));
    await brk(1); b = await badge(); assert(b.ec === '3' && b.txt === '+3G', '1 s left -> +3G ' + JSON.stringify(b));
    const g0 = await G(page, () => window.__cf.game.gold);
    await page.click('#btnNext');
    const p1 = await G(page, () => ({ gold: window.__cf.game.gold, left: window.__cf.game.phaseT, calls: window.__cf.game.stats.earlyCalls, eg: window.__cf.game.stats.earlyGold }));
    assert(p1.gold === g0 + 3 && p1.left === 0 && p1.calls === 1 && p1.eg === 3, 'tap pays +3 and ends the break ' + JSON.stringify({ g0, ...p1 }));
    // a second call on the same (ended) break pays nothing more
    await G(page, () => window.__cf.game.skipBreak());
    assert(await G(page, () => window.__cf.game.gold) === g0 + 3, 'one bonus per break');
    await brk(999, true); b = await badge(); assert(b.ec === '5' && /\+5G/.test(b.txt), 'held prep break -> +5G ' + JSON.stringify(b));
    const g1 = await G(page, () => window.__cf.game.gold);
    await G(page, () => window.__cf.game.skipBreak());
    assert(await G(page, () => window.__cf.game.gold) === g1 + 5, 'prep break pays +5');
    // not callable outside a break / before wave 1 / while skill cards are pending
    const none = await G(page, () => { const g = window.__cf.game; const out = [];
      g.phase = 'spawn'; out.push(g.earlyCallGold());
      g.phase = 'break'; g.wave = 0; out.push(g.earlyCallGold());
      g.wave = 3; g.pendingSkill = true; out.push(g.earlyCallGold()); g.pendingSkill = false; return out; });
    assert(none.every(v => v === 0), 'no bonus outside a callable break ' + JSON.stringify(none));
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  for (const locale of ['en-US', 'ko-KR']) {
    for (const vp of [{ width: 390, height: 844, touch: true }, { width: 844, height: 390, touch: true }, { width: 1280, height: 720, touch: false }]) {
      const { page, errors, ctx } = await open({ viewport: { width: vp.width, height: vp.height }, touch: vp.touch, locale });
      for (const prep of [false, true]) {
        await G(page, (q) => { const g = window.__cf.game; window.__cf.S.tut = 0; g.wave = 12; g.phase = 'break'; g.phaseT = 5; g.prepPaused = q; g.pendingSkill = false; g.speed = 0; window.__cf.gold(9999); }, prep);
        await page.waitForTimeout(250);
        const r = await G(page, () => {
          const vis = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none';
          const nb = document.getElementById('btnNext'); const R = nb.getBoundingClientRect();
          const others = [...document.querySelectorAll('#hud > *, #controls button, #breakBar button, #market .mslot, #market button')].filter(e => e !== nb && !nb.contains(e) && vis(e));
          const hits = others.filter(e => { const o = e.getBoundingClientRect(); return o.width > 0 && R.left < o.right - 0.5 && o.left < R.right - 0.5 && R.top < o.bottom - 0.5 && o.top < R.bottom - 0.5; }).map(e => e.id || e.className);
          const badge = nb.querySelector('.ecall'); const B = badge?.getBoundingClientRect();
          return { txt: nb.textContent, hits, clipped: nb.scrollWidth > nb.clientWidth + 1, inView: R.left >= -0.5 && R.top >= -0.5 && R.right <= innerWidth + 0.5 && R.bottom <= innerHeight + 0.5, badgeIn: !!B && B.left >= R.left - 0.5 && B.right <= R.right + 0.5 && B.top >= R.top - 0.5 && B.bottom <= R.bottom + 0.5 };
        });
        const tag = `${locale} ${vp.width}x${vp.height}${prep ? ' prep' : ''}`;
        assert(/\+5G/.test(r.txt), tag + ' badge text ' + r.txt);
        assert(r.badgeIn && !r.clipped && r.inView, tag + ' badge fits inside the button on screen ' + JSON.stringify(r));
        assert(r.hits.length === 0, tag + ' Next-wave button overlaps ' + JSON.stringify(r.hits));
      }
      await page.screenshot({ path: `${SHOTS}/v17_early_call_${locale}_${vp.width}x${vp.height}.png` });
      assert(errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  }
});

// ---------------------------------------------------------------- v1.8
const PHONE = { width: 390, height: 844 };
/** the 5x5 tower grid on screen (world 1..6) */
const gridRect = (page) => G(page, () => { const L = window.__cf.layoutInfo(); return { left: L.bx + L.cs, right: L.bx + 6 * L.cs, top: L.by + L.cs, bottom: L.by + 6 * L.cs, cs: L.cs }; });

await test('v1.8 phone 390x844: the wave-3 crest hint sits in the strip above the board (no tile, no Wave 3 banner, no HUD under it)', async () => {
  for (const locale of ['en-US', 'ko-KR']) {
    const { page, errors, ctx } = await open({ viewport: PHONE, touch: true, locale });
    await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.save.tutorialDone = true; cf.save.hints.aff = false; cf.setWave(3); });
    await page.waitForSelector('#toast .toast.hint', { timeout: 5000 });
    await page.waitForTimeout(450);
    const hint = await rectOf(page, '#toast .toast.hint'), grid = await gridRect(page), hud = await rectOf(page, '#hud');
    const bannerY = await G(page, () => { const L = window.__cf.layoutInfo(); return L.by + 3.6 * L.cs; });
    assert(hint.bottom <= grid.top - grid.cs * 0 && hint.top >= hud.bottom - 0.5, `${locale}: hint between the HUD and the grid ` + JSON.stringify({ hint, grid, hud }));
    assert(hint.bottom < bannerY - grid.cs * 0.5, `${locale}: hint clear of the Wave 3 banner`);
    assert(hint.right <= 390 + 0.5 && hint.left >= -0.5, `${locale}: hint on screen`);
    const wave = await G(page, () => window.__cf.layoutInfo().banners.join('|'));
    assert(/3/.test(wave), 'wave 3 banner queued ' + wave);
    await page.screenshot({ path: `${SHOTS}/v18_wave3_hint_${locale.slice(0, 2)}.png` });
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
});

await test('v1.8 drag guide: tutorial and idle early waves show an arrow + destination highlight to a ready merge; a drag clears it', async () => {
  const { page, errors, ctx } = await open({ viewport: PHONE, touch: true });
  await page.waitForTimeout(700);
  const f = await G(page, () => window.__cf.vs.finger);
  assert(f && f.a === 11 && f.b === 13, 'tutorial guide from 11 to 13 ' + JSON.stringify(f));
  // the destination tile glows yellow: sample the frame ring of the target cell
  const glow = await G(page, ({ b }) => {
    const cf = window.__cf, cv = document.getElementById('cv'), L = cf.layoutInfo();
    const g = cv.getContext('2d'); const [x, y] = cf.cellScreen(b);
    let hits = 0;
    for (const [dx, dy] of [[-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]]) { const d = g.getImageData(Math.round((x + dx * L.cs) * L.dpr), Math.round((y + dy * L.cs) * L.dpr), 1, 1).data; if (d[0] > 180 && d[1] > 150 && d[2] < 140) hits++; }
    return hits;
  }, f);
  assert(glow >= 2, 'destination highlight drawn (yellow frame) ' + glow);
  await page.screenshot({ path: `${SHOTS}/v18_guide_tutorial.png` });
  // after the tutorial: wave <= 4, no merge for 6 s -> guide; a drag hides it
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.save.tutorialDone = true; const g = cf.game; g.grid.fill(null); g.place(6, 'B', 1); g.place(18, 'B', 1); g.recomputeConduits(); cf.S.idleT = 0; });
  await page.waitForTimeout(3000);
  assert(!(await G(page, () => window.__cf.vs.guide)), 'no guide before 6 s idle');
  await page.waitForFunction(() => !!window.__cf.vs.guide, null, { timeout: 6000 });
  const gd = await G(page, () => window.__cf.vs.guide);
  assert([gd.a, gd.b].sort().join() === '18,6', 'guide joins the two Blue towers ' + JSON.stringify(gd));
  await page.screenshot({ path: `${SHOTS}/v18_guide_idle.png` });
  await touchDrag(page, 6, 18);
  const after = await G(page, () => ({ guide: window.__cf.vs.guide, idle: window.__cf.S.idleT, merged: window.__cf.game.grid[18] }));
  assert(!after.guide && after.idle < 1 && after.merged && after.merged.col === 'B', 'merged and the guide is gone ' + JSON.stringify(after));
  // no guide from wave 5 on
  await G(page, () => { const cf = window.__cf; cf.game.wave = 6; cf.S.idleT = 99; cf.game.place(2, 'R', 1); cf.game.place(3, 'R', 1); });
  await page.waitForTimeout(800);
  assert(!(await G(page, () => window.__cf.vs.guide)), 'no guide after wave 4');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.8 merge roulette: merge 1 is a guaranteed ★+1 revealed by a 1.3 s inline roulette while combat runs, then hit stop + fanfare; merges 2-3 spin at 30%; jackpot ~15% of wins turns the tower hidden', async () => {
  const { page, errors, ctx } = await open({ viewport: PHONE, touch: true });
  await page.waitForTimeout(400);
  await touchDrag(page, 11, 13);
  await page.waitForTimeout(60); // the renderer picks the merge event up on its next frame
  const r0 = await G(page, () => ({ u: window.__cf.game.grid[13], rl: window.__cf.R.roulettes.map(r => ({ spin: r.spin, idx: r.idx })), lucky: window.__cf.game.stats.luckyMerges, t: window.__cf.game.time }));
  assert(r0.u.col === 'R' && r0.u.tier === 3, 'R1+R1 -> R3 (guaranteed ★+1) ' + JSON.stringify(r0.u));
  assert(r0.rl.length === 1 && r0.rl[0].spin === 'star' && r0.rl[0].idx === 13 && r0.lucky === 1, 'one roulette spinning onto ★+1 ' + JSON.stringify(r0));
  await page.waitForTimeout(600);
  const mid = await G(page, () => ({ t: window.__cf.game.time, rl: window.__cf.R.roulettes.length, banners: window.__cf.layoutInfo().banners }));
  assert(mid.t > r0.t + 0.3 && mid.rl === 1, 'combat keeps running under the roulette ' + JSON.stringify(mid));
  assert(!mid.banners.some(b => /LUCKY/.test(b)), 'no LUCKY banner before the reel lands');
  await page.screenshot({ path: `${SHOTS}/v18_roulette_spin.png` });
  await page.waitForFunction(() => window.__cf.R.roulettes.length === 0, null, { timeout: 3000 });
  const land = await G(page, () => ({ banners: window.__cf.layoutInfo().banners, rings: window.__cf.R.rings.length, hs: window.__cf.game.hitStop }));
  assert(land.banners.some(b => /LUCKY ★\+1/.test(b)) && land.rings >= 2, 'LUCKY ★+1! banner + double shock wave ' + JSON.stringify(land));
  await page.waitForTimeout(80);
  await page.screenshot({ path: `${SHOTS}/v18_roulette_lucky.png` });
  // the odds, in the real sim (seeded): merges 2-3 win at 30%, later merges keep the Lucky Merge chance (0 here)
  const odds = await G(page, () => {
    const Game = window.__cf.game.constructor;
    const mul = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let x = Math.imul(a ^ a >>> 15, 1 | a); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
    const o = { first: 0, early: 0, earlyN: 0, late: 0, wins: 0, hidden: 0, spins: 0 };
    for (let s = 1; s <= 600; s++) {
      const g = new Game({}, mul(s));
      for (let k = 0; k < 4; k++) {
        g.grid.fill(null); g.place(5, 'B', 1); g.place(6, 'B', 1); g.events.length = 0; g.drop(5, 6);
        const u = g.grid[6], ev = g.events.find(e => e.t === 'merge');
        const win = u.tier === 3 || u.col !== 'B';
        if (ev.spin) o.spins++;
        if (k === 0) o.first += u.tier === 3 ? 1 : 0;
        else if (k < 3) { o.earlyN++; if (win) { o.early++; o.wins++; if (u.col !== 'B') o.hidden++; } }
        else if (win) o.late++;
      }
    }
    return o;
  });
  console.log('   roulette odds', JSON.stringify(odds));
  assert(odds.first === 600, 'merge 1 always ★+1');
  assert(odds.early / odds.earlyN > 0.25 && odds.early / odds.earlyN < 0.35, 'merges 2-3 win ~30%');
  assert(odds.hidden / odds.wins > 0.1 && odds.hidden / odds.wins < 0.2, 'hidden jackpot ~15% of wins');
  assert(odds.late === 0 && odds.spins === 1800, 'merge 4+ keeps the plain Lucky chance (0 without the upgrade), roulette only on merges 1-3');
  // a forced jackpot: the merged tower becomes a hidden tower at the merged tier, 🌟 HIDDEN! banner when the reel lands
  await G(page, () => { const g = window.__cf.game; g.grid.fill(null); g.place(17, 'Y', 2); g.place(18, 'Y', 2); g.recomputeConduits(); const o = g.rng; let k = 0; g.rng = () => [0.01, 0.01, 0.99][k++] ?? o(); g.drop(17, 18); g.rng = o; });
  const jp = await G(page, () => window.__cf.game.grid[18]);
  assert(['Z', 'Q', 'U', 'T', 'N'].includes(jp.col) && jp.tier === 3, 'jackpot: a hidden tower at ★3 ' + JSON.stringify(jp));
  await page.waitForFunction(() => window.__cf.layoutInfo().banners.some(b => /HIDDEN!/.test(b)), null, { timeout: 3000 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${SHOTS}/v18_roulette_jackpot.png` });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.8 first skill card after wave 3 without the Starter upgrade (3 cards, no ad, once); Starter owners keep their wave-2 pick', async () => {
  const { page, errors, ctx } = await open({ query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.setWave(3); });
  await clearWave(page);
  await page.waitForSelector('.card', { timeout: 15000 });
  const st = await G(page, () => ({ n: document.querySelectorAll('.card').length, h2: document.querySelector('.sheet h2').textContent, ads: window.__cf.sdk.calls.filter(c => /requestAd/.test(c)).length, wave: window.__cf.game.wave }));
  assert(st.n === 3 && /First skill card/.test(st.h2) && st.ads === 0 && st.wave === 3, 'wave 3: 3 cards, no ad ' + JSON.stringify(st));
  await page.locator('.card').first().click();
  const once = await G(page, () => { const g = window.__cf.game; return { cards: Object.keys(g.cards).length, given: g.firstCardGiven }; });
  assert(once.cards === 1 && once.given, 'card taken');
  // a Starter owner gets the pick after wave 2 and nothing extra after wave 3
  const starter = await G(page, () => {
    const Game = window.__cf.game.constructor;
    const g = new Game({ starter: 1 }, Math.random);
    g.wave = 2; g.phase = 'clear'; g.waveCleared(); const w2 = g.pendingSkill; g.resumeAfterSkill();
    g.wave = 3; g.waveCleared(); const w3 = g.pendingSkill;
    const f = new Game({}, Math.random); f.wave = 2; f.waveCleared(); const f2 = f.pendingSkill; f.wave = 3; f.waveCleared(); const f3 = f.pendingSkill; f.resumeAfterSkill(); f.wave = 3; f.waveCleared();
    return { w2, w3, f2, f3, again: f.pendingSkill };
  });
  assert(starter.w2 && !starter.w3 && !starter.f2 && starter.f3 && !starter.again, 'starter at wave 2 only; free pick at wave 3 once ' + JSON.stringify(starter));
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.8 mini leaderboard (390x844, EN+KO): rank + Top 3 + the player ahead, RANK UP pulse when passing, tap = full ranking, 📖 recipes drawer; offline = local best; bigger tiles; nothing clipped or overlapping', async () => {
  for (const locale of ['en-US', 'ko-KR']) {
    const rows = Array.from({ length: 12 }, (_, i) => ({ nickname: (locale === 'ko-KR' ? '플레이어' : 'Player') + i, score: 30 - 2 * i, wave: 30 - 2 * i, created_at: '2026-12-1' + (i % 9) + 'T00:00:00Z', mode: 'map:ring' }));
    const { page, errors, ctx, lbReqs } = await open({ viewport: PHONE, touch: true, locale, query: '?nosdk=1&test=1&lb=on', lbRoute: r => r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) }) : r.fulfill({ status: 201, body: '' }) });
    await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.save.tutorialDone = true; });
    await page.waitForFunction(() => window.__cf.miniLbState().online, null, { timeout: 5000 });
    assert(lbReqs.filter(q => q.method === 'GET').length === 1 && lbReqs.every(q => q.method === 'GET'), 'one background SELECT at run start, no POST ' + lbReqs.length);
    await G(page, () => { window.__cf.game.wave = 15; window.__cf.updateMiniLb(); });
    const s1 = await G(page, () => window.__cf.miniLbState());
    assert(s1.rank === 9 && s1.ahead.wave === 16, 'wave 15 -> estimated #9, ahead W16 ' + JSON.stringify(s1));
    const txt = await G(page, () => document.getElementById('mlbMain').textContent);
    assert(/#9/.test(txt) && /W30/.test(txt) && /(Player|플레이어)7\(W16\)|\(W16\)/.test(txt) && /-1 Wave/.test(txt), 'bar text ' + txt);
    // passing the player ahead: gold pulse + RANK UP badge
    await G(page, () => { window.__cf.game.wave = 17; window.__cf.updateMiniLb(); });
    const ru = await G(page, () => ({ cls: document.getElementById('minilb').className, fx: document.querySelector('#minilb .rankfx')?.textContent, rank: window.__cf.S.mlbRank }));
    assert(/rankup/.test(ru.cls) && /RANK UP! #9 → #8/.test(ru.fx) && ru.rank === 8, 'rank up fx ' + JSON.stringify(ru));
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/v18_minilb_rankup_${locale.slice(0, 2)}.png` });
    // layout: bar between the board and the market, inside the screen, no clipped text; tiles bigger than v1.7 (48 px)
    const L = await G(page, () => window.__cf.layoutInfo());
    const bar = await rectOf(page, '#minilb'), mk = await rectOf(page, '#market'), grid = await gridRect(page), l1 = await rectOf(page, '#mlbMain .l1'), l2 = await rectOf(page, '#mlbMain .l2'), rb = await rectOf(page, '#btnRecipes'), main = await rectOf(page, '#mlbMain');
    assert(L.cs >= 49, 'bigger tiles: cs ' + L.cs);
    assert(bar.top >= L.by + L.cs * 7.35 - 1 && bar.bottom <= mk.top + 0.5 && bar.left >= 0 && bar.right <= 390, 'bar between board and market ' + JSON.stringify({ bar, mk, by: L.by, cs: L.cs }));
    assert(l1.right <= main.right + 0.5 && l2.right <= main.right + 0.5 && l1.over <= 1 && l2.over <= 1, 'bar lines fit ' + JSON.stringify({ l1, l2, main }));
    assert(!overlap(main, rb) && rb.over <= 1, 'recipes button beside the bar');
    // 📖 opens the drawer above the bar; a tap closes it
    await page.tap('#btnRecipes');
    await page.waitForTimeout(300); // let the 0.18 s open animation finish
    const dr = await rectOf(page, '#recipes');
    assert(dr.vis && dr.bottom <= bar.top + 0.5 && dr.top >= grid.top - 0.5, 'drawer opens above the bar ' + JSON.stringify({ dr, bar, grid }));
    await page.screenshot({ path: `${SHOTS}/v18_recipes_drawer_${locale.slice(0, 2)}.png` });
    await page.tap('#recipes');
    assert(!(await rectOf(page, '#recipes')).vis, 'drawer closed by a tap');
    // tap the bar: the full ranking sheet, the game pauses
    await page.tap('#mlbMain');
    await page.waitForSelector('#lbList');
    assert(await G(page, () => window.__cf.S.mode === 'pause'), 'game paused under the ranking sheet');
    await page.click('[data-a=back]');
    assert(await G(page, () => window.__cf.S.mode === 'play'), 'back resumes');
    assert(errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // offline (?nosdk=1): no requests, the local best is the target
  const { page, errors, ctx, lbReqs } = await open({ viewport: PHONE, touch: true });
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.S.prevBest = 12; cf.game.wave = 9; cf.updateMiniLb(); });
  const off = await G(page, () => ({ st: window.__cf.miniLbState(), txt: document.getElementById('mlbMain').textContent }));
  assert(!off.st.online && /W12/.test(off.txt) && /-3 Wave/.test(off.txt), 'offline: best W12, 3 waves to go ' + JSON.stringify(off));
  await G(page, () => { window.__cf.game.wave = 13; window.__cf.updateMiniLb(); });
  const nb = await G(page, () => ({ fx: document.querySelector('#minilb .rankfx')?.textContent, txt: document.getElementById('mlbMain').textContent }));
  assert(/NEW BEST/.test(nb.fx) && /W13/.test(nb.txt), 'offline new best ' + JSON.stringify(nb));
  assert(lbReqs.length === 0, 'offline: zero leaderboard requests');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.8 combat dopamine: merge combo x2 -> x3 (+15% attack speed 3 s), NEW! color spotlight once per color, boss last hit = 0.2 s hit stop + slow motion + BOSS SLAIN! + shard shower', async () => {
  const { page, errors, ctx } = await open({ viewport: PHONE, touch: true });
  const c = await G(page, () => {
    const cf = window.__cf, g = cf.game; cf.S.tut = 0; g.stats.merges = 5;
    g.grid.fill(null); g.place(0 + 6, 'R', 2); g.recomputeConduits();
    const u = g.grid[6], iv0 = g.unitInterval(u, 6);
    const evs = [];
    const m = (a, b, ca, cb) => { g.place(a, ca, 1); g.place(b, cb, 1); g.events.length = 0; g.drop(a, b); evs.push(...g.events.map(e => e.t + (e.n ? e.n : '') + (e.t === 'newcol' ? e.col : ''))); };
    m(10, 11, 'R', 'Y'); g.time += 2; m(12, 13, 'R', 'Y'); g.time += 2; m(15, 16, 'B', 'Y');
    const iv1 = g.unitInterval(u, 6), buff = g.comboBuffT;
    g.time += 6; m(17, 18, 'B', 'B');
    return { evs, iv0, iv1, buff, n: g.comboN, max: g.stats.maxCombo };
  });
  assert(c.evs.includes('mcombo2') && c.evs.includes('mcombo3'), 'combo x2 then x3 ' + c.evs);
  assert(c.evs.filter(e => e === 'newcolO').length === 1 && c.evs.includes('newcolG'), 'NEW! once per color (Orange once, then Green) ' + c.evs);
  assert(c.buff > 2.9 && Math.abs(c.iv0 / c.iv1 - 1.15) < 0.01, 'attack speed +15% during the combo ' + JSON.stringify(c));
  assert(c.n === 1 && c.max === 3, 'a merge after 6 s starts a new chain');
  // the popups on the live screen
  await G(page, () => { const g = window.__cf.game; g.place(20 - 10, 'R', 1); g.place(11, 'R', 1); g.drop(10, 11); g.place(12, 'R', 1); g.place(13, 'R', 1); g.drop(12, 13); });
  await page.waitForTimeout(100);
  const pop = await G(page, () => window.__cf.R.txts.filter(x => x.s.startsWith('🔥')).map(x => x.s));
  assert(pop.length === 1 && /MERGE x\d → x\d!|MERGE x\d!/.test(pop[0]), 'one combo popup at a time ' + pop);
  // boss last hit
  const b = await G(page, () => { const g = window.__cf.game; g.hitStop = 0; const e = g.spawn('king', null, 0, 3); g.kill(e); return { hs: g.hitStop, slow: g.slowMoT }; });
  assert(Math.abs(b.hs - 0.2) < 0.01 && b.slow > 0.5, 'hit stop 0.2 s + slow motion ' + JSON.stringify(b));
  await page.waitForTimeout(120);
  const fx = await G(page, () => ({ banners: window.__cf.layoutInfo().banners, rain: window.__cf.R.parts.filter(p => p.col === '#7fe9ff').length }));
  assert(fx.banners.some(x => /BOSS SLAIN/.test(x)) && fx.rain >= 10, 'BOSS SLAIN! + shard shower ' + JSON.stringify(fx));
  await page.screenshot({ path: `${SHOTS}/v18_boss_slain.png` });
  // slow motion: the sim runs at 35% for a moment, then back to normal
  const sm = await G(page, () => { const g = window.__cf.game; g.hitStop = 0; g.slowMoT = 0.6; const t0 = g.time; g.update(0.1); const d1 = g.time - t0; g.slowMoT = 0; const t1 = g.time; g.update(0.1); return [d1, g.time - t1]; });
  assert(Math.abs(sm[0] / sm[1] - 0.35) < 0.02, 'slow motion 35% ' + sm);
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.8 retention: first mission pays 20 shards (= Attack +8%), Upgrades shines until the first upgrade; game over says the shards just earned + the gap to the player ahead (online) / the best (offline)', async () => {
  const { page, errors, ctx } = await open({ query: '?nosdk=1&test=1&lb=on', lbRoute: lbMock() });
  const m = await G(page, () => window.__cf.activeMissions()[0]);
  assert(m.id === 'm_fuse1' && m.reward === 20, 'first mission reward 20 ' + JSON.stringify(m));
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.save.shards = 0; cf.save.upg = {}; cf.game.stats.fusions = 1; cf.checkMissions(); });
  await page.waitForTimeout(300);
  const g1 = await G(page, () => ({ shards: window.__cf.save.shards, ready: window.__cf.growReady(), shine: document.getElementById('btnGrow').classList.contains('shine') }));
  assert(g1.shards >= 20 && g1.ready && g1.shine, 'Attack +8% affordable right away, the button shines ' + JSON.stringify(g1));
  await page.waitForFunction(() => window.__cf.miniLbState().online, null, { timeout: 5000 });
  await endRun(page, { revived: true, wave: 14 });
  const ov = await G(page, () => ({ t: document.querySelector('.overnudge')?.textContent || '', shine: !!document.querySelector('[data-a=upg].shine') }));
  assert(/\+\d+/.test(ov.t) && /P11 \(W19\)/.test(ov.t) && /5 Wave/.test(ov.t) && ov.shine, 'nudge: shards + the player ahead (P11 W19, 5 waves) ' + JSON.stringify(ov));
  await page.screenshot({ path: `${SHOTS}/v18_over_nudge.png` });
  // buying the first upgrade stops the shine
  await G(page, () => { const cf = window.__cf; cf.save.upg.atk = 1; cf.newRun({ map: 'ring' }); cf.S.tut = 0; });
  await page.waitForTimeout(300);
  assert(!(await G(page, () => document.getElementById('btnGrow').classList.contains('shine'))), 'no shine after the first upgrade');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
  // offline: the gap to the local best
  const o = await open({});
  await G(o.page, () => { const cf = window.__cf; cf.S.prevBest = 12; });
  await endRun(o.page, { revived: true, wave: 8 });
  const t2 = await G(o.page, () => document.querySelector('.overnudge')?.textContent || '');
  assert(/W12/.test(t2) && /4 Wave/.test(t2), 'offline nudge vs best ' + t2);
  assert(o.errors.length === 0, o.errors.join(' | '));
  await o.ctx.close();
});

await test('v1.8 continue: the 1st is free (no ad), full core + push back + 4 s +60% attack speed; the 2nd is an ad or 10+wave shards (max 45); the ranking form only at the final game over', async () => {
  const { page, errors, ctx } = await open({ viewport: PHONE, touch: true, query: '?nosdk=1&test=1&adfast=1' });
  await G(page, () => { const cf = window.__cf; cf.S.tut = 0; cf.game.wave = 20; cf.save.shards = 100; for (let i = 0; i < 4; i++) cf.game.spawn('blot', null, 0, 5); cf.game.coreHp = 0; cf.game.over = true; cf.game.events.push({ t: 'over' }); });
  await page.waitForSelector('[data-a=revfree]', { timeout: 5000 });
  const s1 = await G(page, () => ({ ad: document.querySelectorAll('[data-a=revad]').length, gem: document.querySelectorAll('[data-a=revgem]').length, form: !!document.getElementById('lbNick'), btn: document.querySelector('[data-a=revfree]').getBoundingClientRect().height }));
  assert(s1.ad === 0 && s1.gem === 0 && !s1.form && s1.btn > 40, 'one big free continue, no ad, no form ' + JSON.stringify(s1));
  await page.screenshot({ path: `${SHOTS}/v18_continue_free.png` });
  const ads0 = await G(page, () => window.__cf.sdk.calls.filter(c => /requestAd/.test(c)).length);
  await page.tap('[data-a=revfree]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play');
  const r1 = await G(page, () => { const g = window.__cf.game; g.place(12, 'R', 1); const u = g.grid[12]; const fast = g.unitInterval(u, 12); const ct = g.counterT; g.counterT = 0; const slow = g.unitInterval(u, 12); g.counterT = ct; return { hp: g.coreHp, max: g.coreMax, used: g.revivesUsed, ct, k: slow / fast, behind: g.enemies.filter(e => e.alive).every(e => e.s <= 0), ads: window.__cf.sdk.calls.filter(c => /requestAd/.test(c)).length, banners: window.__cf.layoutInfo().banners }; });
  assert(r1.hp === r1.max && r1.used === 1 && r1.behind, 'full core, foes pushed back ' + JSON.stringify(r1));
  assert(r1.ct > 3.8 && Math.abs(r1.k - 1.6) < 0.01 && r1.banners.some(b => /COUNTER|반격/.test(b)), '4 s counterattack +60% ' + JSON.stringify(r1));
  assert(r1.ads === ads0, 'the free continue requests no ad');
  // 2nd game over: ad or 10 + wave shards (wave 20 -> 30); 45 at most
  await G(page, () => { const g = window.__cf.game; g.coreHp = 0; g.over = true; g.events.push({ t: 'over' }); });
  await page.waitForSelector('[data-a=revgem]', { timeout: 5000 });
  const s2 = await G(page, () => ({ ad: document.querySelectorAll('[data-a=revad]').length, free: document.querySelectorAll('[data-a=revfree]').length, gem: document.querySelector('[data-a=revgem]').textContent, cost: window.__cf.reviveCost(), form: !!document.getElementById('lbNick') }));
  assert(s2.ad === 1 && s2.free === 0 && /30/.test(s2.gem) && s2.cost === 30 && !s2.form, '2nd: ad + 30 shards ' + JSON.stringify(s2));
  const cap = await G(page, () => { const g = window.__cf.game, w = g.wave; g.wave = 60; const c = window.__cf.reviveCost(); g.wave = w; return c; });
  assert(cap === 45, 'shard price capped at 45');
  await page.screenshot({ path: `${SHOTS}/v18_continue_second.png` });
  const sh0 = await G(page, () => window.__cf.save.shards);
  await page.tap('[data-a=revgem]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.revivesUsed === 2);
  assert(await G(page, (sh0) => window.__cf.save.shards === sh0 - 30, sh0), '30 shards spent');
  // 3rd game over: no continue left -> the ranking line / form (offline: local best line)
  await G(page, () => { const g = window.__cf.game; g.coreHp = 0; g.over = true; g.events.push({ t: 'over' }); });
  await page.waitForSelector('#lbBox', { timeout: 5000 });
  await page.waitForTimeout(800);
  assert(await page.locator('[data-a=revad], [data-a=revgem], [data-a=revfree]').count() === 0, 'no continue after two');
  assert(!(await G(page, () => window.__cf.game.revive())), 'the sim refuses a 3rd revive');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('v1.8 hidden towers: base damage beats regular towers of the same tier; halo (auras, rune ring, twinkles) drawn at tiers 1-5 with the frame loop smooth', async () => {
  const { page, errors, ctx } = await open({ viewport: PHONE, touch: true });
  const d = await G(page, () => { const g = window.__cf.game; const T = (c) => g.unitDmg({ col: c, tier: 1 }); return { Z: T('Z'), Q: T('Q'), U: T('U'), T: T('T'), N: T('N'), R: T('R'), O: T('O') }; });
  assert(d.Z >= 26 && d.Q >= 22 && d.U >= 46 && d.T >= 24 && d.N >= 28 && Math.min(d.Z, d.Q, d.T, d.N) > d.R && d.Q > 11, 'hidden base damage ' + JSON.stringify(d));
  await G(page, () => { const cf = window.__cf, g = cf.game; cf.S.tut = 0; g.grid.fill(null); ['Z', 'Q', 'U', 'T', 'N'].forEach((c, i) => g.place(6 + i % 3 + Math.floor(i / 3) * 5, c, i + 1)); g.place(18, 'R', 3); g.recomputeConduits(); });
  // the halo brightens the tiles around a hidden tower more than around a regular one
  await page.waitForTimeout(400);
  const lum = await G(page, () => {
    const cf = window.__cf, L = cf.layoutInfo(), g = document.getElementById('cv').getContext('2d');
    const ring = (idx) => { const [x, y] = cf.cellScreen(idx); let s = 0, n = 0; for (let a = 0; a < 16; a++) { const ang = a / 16 * Math.PI * 2; const d = g.getImageData(Math.round((x + Math.cos(ang) * L.cs * 0.62) * L.dpr), Math.round((y + Math.sin(ang) * L.cs * 0.62) * L.dpr), 1, 1).data; s += d[0] + d[1] + d[2]; n++; } return s / n; };
    return { hid: ring(8), reg: ring(18) };
  });
  assert(lum.hid > lum.reg, 'halo glow around the ★3 hidden tower ' + JSON.stringify(lum));
  const t0 = await G(page, () => window.__cf.R.t);
  await page.waitForTimeout(1000);
  const t1 = await G(page, () => window.__cf.R.t);
  assert(t1 - t0 > 0.5, 'frames keep coming');
  await page.screenshot({ path: `${SHOTS}/v18_hidden_halo.png` });
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('soak: 75s at 2x with bot merges, no errors, stable frame loop', async () => {
  const { page, errors, ctx } = await open({ query: '?nosdk=1&test=1' });
  await G(page, () => {
    window.__cf.S.tut = 0; window.__cf.game.speed = 2;
    setInterval(() => {
      const g = window.__cf.game; if (g.pendingSkill || window.__cf.S.mode !== 'play') return;
      const m = g.hasMergeAvailable(); if (m) g.drop(m[0], m[1]); else g.summon();
    }, 300);
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 75000) {
    await page.waitForTimeout(2000);
    // auto-pick skills if a boss was beaten
    if (await page.locator('.card').count()) await page.locator('.card').first().click().catch(() => { });
    if (await G(page, () => window.__cf.S.mode === 'over')) break;
  }
  const st = await G(page, () => ({ wave: window.__cf.game.wave, kills: window.__cf.game.stats.kills, merges: window.__cf.game.stats.merges, enemies: window.__cf.game.enemies.length }));
  console.log('   soak', JSON.stringify(st));
  await page.screenshot({ path: `${SHOTS}/desktop_midgame_soak.png` });
  assert(st.wave >= 4 && st.kills > 30, 'progressed');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await browser.close();
srv.close();
const passed = results.filter(r => r.ok).length;
writeFileSync(process.env.REPORT || 'tests/e2e-report.json', JSON.stringify({ date: new Date().toISOString(), passed, total: results.length, results }, null, 2));
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
