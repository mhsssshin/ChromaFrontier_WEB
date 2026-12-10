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
async function test(name, fn) {
  if (ONLY && !ONLY.test(name)) return;
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log('PASS', name); }
  catch (e) { results.push({ name, ok: false, err: String(e?.stack || e).slice(0, 600) }); console.log('FAIL', name, '\n  ', String(e?.message || e)); }
}
function assert(c, msg) { if (!c) throw new Error('assert: ' + msg); }

const srv = await serve('dist', PORT);
const browser = await chromium.launch();

async function open({ query = '?nosdk=1&test=1', viewport = { width: 1216, height: 684 }, touch = false, realSdk = false, fresh = true, ctx: existing } = {}) {
  const ctx = existing || await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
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
  await page.goto(BASE + query);
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 15000 });
  return { page, ctx, errors };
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

await test('tutorial: finger guides the first merge within 5s, then points at Summon', async () => {
  const { page, errors, ctx } = await open();
  await page.waitForTimeout(600);
  const f = await G(page, () => window.__cf.vs.finger);
  assert(f && f.a === 11 && f.b === 13, 'finger from cell 11 to 13: ' + JSON.stringify(f));
  await page.screenshot({ path: `${SHOTS}/desktop_tutorial_finger.png` });
  const t0 = Date.now();
  await dragCell(page, 11, 13);
  const st = await G(page, () => ({ a: window.__cf.game.grid[11], b: window.__cf.game.grid[13], tut: window.__cf.S.tut, merges: window.__cf.game.stats.merges }));
  assert(!st.a && st.b && st.b.col === 'R' && st.b.tier === 2, 'Red1+Red1=Red2');
  assert(st.tut === 2 && Date.now() - t0 < 5000, 'tutorial advanced to summon step');
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${SHOTS}/desktop_merge_flash.png` });
  await page.click('#btnSummon');
  const st2 = await G(page, () => ({ tut: window.__cf.S.tut, units: window.__cf.game.grid.filter(Boolean).length, done: window.__cf.save.tutorialDone }));
  assert(st2.tut === 0 && st2.units === 2 && st2.done, 'summon placed a unit and tutorial saved');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('merge rules: fusion (R+Y=O), prism (O+B=W, O+G=K), joker, invalid swap', async () => {
  const { page, ctx } = await open();
  const r = await G(page, () => {
    const g = window.__cf.game; g.grid.fill(null);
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
  await G(page, () => { window.__cf.S.tut = 0; });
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

await test('ad failure (unfilled) never blocks progress and gives no reward', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adfail=1' });
  await G(page, () => { window.__cf.S.tut = 0; });
  await page.waitForFunction(() => window.__cf.game.wave === 1);
  await clearWave(page);
  await page.waitForSelector('#adJoker:not(.hidden)', { timeout: 8000 });
  const units = await G(page, () => window.__cf.game.grid.filter(Boolean).length);
  await page.click('#adJoker');
  await page.waitForSelector('.toast', { timeout: 4000 });
  const st = await G(page, () => ({ units: window.__cf.game.grid.filter(Boolean).length, adActive: window.__cf.S.adActive, blocker: document.getElementById('adBlocker').classList.contains('hidden'), toast: document.querySelector('.toast').textContent }));
  assert(st.units === units && !st.adActive && st.blocker, 'no reward, UI unblocked');
  assert(/No ad/.test(st.toast), 'toast shown: ' + st.toast);
  await ctx.close();
});

await test('adblock: rewarded buttons marked blocked and give no reward; game fully playable', async () => {
  const { page, ctx } = await open({ query: '?nosdk=1&test=1&adblock=1' });
  await G(page, () => { window.__cf.S.tut = 0; });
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
  await G(page, () => { window.__cf.S.tut = 0; const g = window.__cf.game; g.grid.fill(null); g.coreHp = 1; g.speed = 2; });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 30000 });
  await page.waitForSelector('[data-a=revad]', { timeout: 5000 });
  await page.screenshot({ path: `${SHOTS}/desktop_game_over.png` });
  const st = await G(page, () => ({ shards: window.__cf.save.shards, raw: localStorage.getItem('chromaFrontier.save.v1'), playing: window.__cf.sdk.isPlaying }));
  assert(st.shards > 0 && JSON.parse(st.raw).shards === st.shards, 'shards persisted');
  assert(!st.playing, 'gameplayStop on game over');
  await page.click('[data-a=revad]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play', null, { timeout: 8000 });
  const rv = await G(page, () => ({ hp: window.__cf.game.coreHp, max: window.__cf.game.coreMax, revived: window.__cf.game.revived, behind: window.__cf.game.enemies.filter(e => e.alive).every(e => e.s <= 0.5) }));
  assert(rv.revived && rv.hp === Math.ceil(rv.max / 2) && rv.behind, 'revive: 50% core + enemies pushed back ' + JSON.stringify(rv));
  await G(page, () => { window.__cf.game.coreHp = 1; });
  await page.waitForFunction(() => window.__cf.S.mode === 'over', null, { timeout: 30000 });
  await page.waitForSelector('[data-a=again]');
  assert(await page.locator('[data-a=revad]').count() === 0, 'revive offered only once per run');
  await G(page, () => { window.__cf.S.lastMidgame = -1e9; window.__cf.S.lastRewarded = -1e9; });
  await page.click('[data-a=again]');
  await page.waitForFunction(() => window.__cf.S.mode === 'play' && window.__cf.game.wave <= 1 && !window.__cf.game.revived, null, { timeout: 8000 });
  const calls = await G(page, () => window.__cf.sdk.calls);
  assert(calls.filter(c => c === 'requestAd:midgame').length === 1, 'midgame on restart');
  assert(errors.length === 0, errors.join(' | '));
  await ctx.close();
});

await test('meta upgrades: buy with shards, persists across reload, applies to the next run', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1216, height: 684 } });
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
  assert(await page.locator('.rcp-title').textContent().then(t => t.startsWith('Recipes')), 'english default');
  await page.click('#btnPause');
  await page.click('[data-t=lang]');
  const ko = await page.locator('.rcp-title').textContent();
  assert(ko.startsWith('조합표'), 'korean: ' + ko);
  await page.click('[data-a=resume]');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/desktop_korean.png` });
  await page.reload(); await page.waitForFunction(() => window.__cf && window.__cf.game);
  assert((await page.locator('.rcp-title').textContent()).startsWith('조합표'), 'persisted');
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
  assert(st.b && st.b.tier === 2, 'touch merge');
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
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 600 } });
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
  await G(page, () => { window.__cf.S.tut = 0; });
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
