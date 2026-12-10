// Records the CrazyGames preview videos (landscape 1920x1080, portrait 1080x1620) from the
// production build (dist/) with a virtual clock: the game's requestAnimationFrame / timers /
// performance.now are driven from here at a fixed 30 fps timestep and every frame is screenshotted.
// Uses the existing ?test=1 hooks only; no game code is changed. Usage:
//   node scripts/record_preview.mjs landscape|portrait [outDir] [--probe]
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const ORIENT = process.argv[2] || 'landscape';
const OUT = process.argv[3] || `/tmp/frames_${ORIENT}`;
const PROBE = process.argv.includes('--probe');
const FROM = Number(process.env.FROM || 0), TO = Number(process.env.TO || 1e9);
const FPS = 30, DUR = Number(process.env.DUR || 17.5);
const VP = ORIENT === 'landscape' ? { width: 1280, height: 720 } : { width: 720, height: 1080 };
const PORT = 4400 + (ORIENT === 'landscape' ? 1 : 2);

if (!FROM) rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const srv = await serve('dist', PORT);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1.5 });
await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
const page = await ctx.newPage();
page.on('pageerror', e => console.log('pageerror', e.message));
await page.addInitScript(() => {
  localStorage.clear();
  localStorage.setItem('cf_seed', '1');
  // deterministic Math.random (mulberry32)
  let a = 1234567;
  Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
});
await page.goto(`http://localhost:${PORT}/index.html?nosdk=1&test=1`);
await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
await page.waitForTimeout(300);

// install the virtual clock
await page.evaluate(() => {
  const vt = { now: performance.now(), raf: [], timers: [], tid: 1e6 };
  window.__vt = vt;
  window.requestAnimationFrame = cb => { vt.raf.push(cb); return 1; };
  performance.now = () => vt.now;
  window.setTimeout = (fn, ms = 0) => { const id = vt.tid++; vt.timers.push({ id, at: vt.now + ms, fn }); return id; };
  window.clearTimeout = id => { vt.timers = vt.timers.filter(t => t.id !== id); };
  vt.step = ms => {
    vt.now += ms;
    const due = vt.timers.filter(t => t.at <= vt.now); vt.timers = vt.timers.filter(t => t.at > vt.now);
    for (const t of due) try { typeof t.fn === 'function' && t.fn(); } catch (e) { console.error(e); }
    const cbs = vt.raf; vt.raf = [];
    for (const cb of cbs) cb(vt.now);
  };
  // hide the DOM toast (its CSS animation runs on wall-clock time); the canvas shows the same banner
  const st = document.createElement('style'); st.textContent = '#toast{display:none!important} *{cursor:none!important}'; document.head.appendChild(st);
});
// let the pending real rAF land in our queue
await page.waitForTimeout(200);

// ---------------- scenario ----------------
const W0 = Number(process.env.W0 || 23), BOSSHP = Number(process.env.BOSSHP || 0);
await page.evaluate(([w, b, k]) => { window.__W0 = w; window.__BOSSHP = b; window.__KILL = k; }, [W0, BOSSHP, Number(process.env.KILL || 16)]);
await page.evaluate(() => {
  const cf = window.__cf, g = cf.game;
  cf.S.tut = 0; cf.save.tutorialDone = true; cf.vs.finger = null; cf.vs.fingerPt = null;
  g.grid.fill(null);
  // row-major 5x5 grid
  const P = (i, c, t) => g.place(i, c, t);
  P(0, 'R', 3); P(1, 'R', 3);          // tier merge -> R4
  P(2, 'Y', 3); P(3, 'R', 3);          // fusion -> O3
  P(4, 'B', 2);
  P(5, 'B', 2); P(6, 'Y', 2);          // fusion -> G2
  P(7, 'R', 2); P(8, 'B', 2);          // fusion -> P2
  P(9, 'Y', 2);
  P(10, 'O', 3); P(11, 'B', 3);        // prism -> White
  P(12, 'O', 3); P(13, 'G', 3);        // prism -> Black
  P(14, 'Y', 3); P(15, 'R', 2); P(16, 'Y', 2); P(17, 'R', 2); P(18, 'B', 1); P(19, 'Y', 1);
  P(20, 'R', 1); P(21, 'R', 1); P(22, 'Y', 2); P(23, 'R', 1);
  g.recalcAura();
  g.gold = 1840;
  g.wave = +window.__W0; g.phase = 'break'; g.phaseT = 0.01;   // a mid-game wave starts at once
});

// timeline: [time(s), action]
const T = [
  [1.2, 'drop(0,1)'], [2.6, 'drop(2,3)'], [4.0, 'drop(5,6)'], [5.2, 'drop(7,8)'],
  [6.6, 'boss'], [9.0, 'drop(10,11)'], [11.4, 'drop(12,13)'], [13.0, 'drop(20,21)'],
];
const frames = Math.round(DUR * FPS);
// prewarm: let wave 9 spawn so the screen is busy from frame 0
for (let i = 0; i < 20; i++) await page.evaluate(() => window.__vt.step(1000 / 30));
// fill the whole loop with grey enemies so the opening frame is already busy
await page.evaluate(() => {
  const g = window.__cf.game;
  // v1.1: crested invaders (Blue crest -> weak to Orange), a shielded Bubble and a Splitter
  const kinds = ['blot', 'bubble', 'dart', 'splitter', 'blot', 'wisp', 'brick', 'bubble', 'shell', 'dart', 'blot', 'brick'];
  const affs = ['B', 'B', null, 'B', 'Y', 'B', 'B', null, 'Y', 'B', 'B', 'Y'];
  kinds.forEach((k, i) => { const e = g.spawn(k, affs[i], 0, 3.2 + i * 1.25); e.hp = e.maxHp = Math.round(e.maxHp * 0.6); if (e.shieldMax) e.shield = e.shieldMax = Math.round(e.shieldMax * 0.6); });
});
let ti = 0;
for (let f = 0; f < frames; f++) {
  const t = f / FPS;
  while (ti < T.length && T[ti][0] <= t) {
    const a = T[ti++][1];
    await page.evaluate(a => {
      const cf = window.__cf, g = cf.game;
      if (a === 'boss') { g.queue.length = 0; for (const e of g.enemies) if (e.alive && e.s < 2) cf.game.kill(e); g.wave = Math.ceil((g.wave + 1) / 5) * 5 - 1; g.phase = 'break'; g.phaseT = 0.01; }
      else { const m = a.match(/drop\((\d+),(\d+)\)/); g.drop(+m[1], +m[2]); }
    }, a);
  }
  await page.evaluate((t) => { const g = window.__cf.game;
    for (const e of g.enemies) if (e.boss && e.alive) {
      if (!e.tuned) { e.tuned = 1; e.t0 = t; e.s = 5.0; if (window.__BOSSHP) e.hp = e.maxHp = window.__BOSSHP; }
      e.hp = Math.min(e.hp, e.maxHp * Math.max(0.012, 1 - (t - e.t0) / (window.__KILL - e.t0)));
    } g.coreHp = Math.max(g.coreHp, 14); window.__vt.step(1000 / 30); }, t);
  if (f >= FROM && f < TO && (!PROBE || f % 15 === 0)) await page.screenshot({ path: `${OUT}/f_${String(f).padStart(4, '0')}.png` });
  if (f >= TO) break;
  if (f % 60 === 0) console.log('frame', f, await page.evaluate(() => { const g = window.__cf.game; return JSON.stringify({ w: g.wave, ph: g.phase, en: g.enemies.filter(e => e.alive).length, boss: g.bossAlive, hp: g.coreHp, bhp: Math.round((g.enemies.find(e => e.boss && e.alive) || {}).hp || 0), mode: window.__cf.S.mode }); }));
}
await browser.close(); srv.close();
console.log('done', frames);
