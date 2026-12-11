// v1.2 preview recorder (CrazyGames: 15-20 s, silent, 1920x1080 + 1080x1620).
// Drives the production build (dist/) with a virtual 30 fps clock through the ?test=1 hooks:
// the first frame already shows a fusion + a horde + a boss, numbers are merged (v1.2), then a
// prism merge, a boss kill, the next crest wave and a second boss.
// usage: node scripts/record_preview_v12.mjs landscape|portrait [outDir]   (FROM/TO/DUR env to split)
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const ORIENT = process.argv[2] || 'landscape';
const OUT = process.argv[3] || `/tmp/frames12_${ORIENT}`;
const FROM = Number(process.env.FROM || 0), TO = Number(process.env.TO || 1e9);
const FPS = 30, DUR = Number(process.env.DUR || 17.5);
const VP = ORIENT === 'landscape' ? { width: 1280, height: 720 } : { width: 720, height: 1080 };
const PORT = 4600 + (ORIENT === 'landscape' ? 1 : 2);

if (!FROM) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const srv = await serve('dist', PORT);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: VP, deviceScaleFactor: 1.5 });
await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
const page = await ctx.newPage();
page.on('pageerror', e => console.log('pageerror', e.message));
await page.addInitScript(() => {
  localStorage.clear();
  localStorage.setItem('cf_seed', '1');
  let a = 1234567;
  Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
});
await page.goto(`http://localhost:${PORT}/index.html?nosdk=1&test=1`);
await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
await page.waitForTimeout(300);

// virtual clock: rAF / timers / performance.now all step at 1/30 s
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
  // the DOM toast animates on wall-clock time: the canvas shows the same banner
  const st = document.createElement('style'); st.textContent = '#toast{display:none!important} *{cursor:none!important}'; document.head.appendChild(st);
});
await page.waitForTimeout(200);

// board: a late-game build (every colour + White + Black) that reads instantly
await page.evaluate(() => {
  const cf = window.__cf, g = cf.game;
  cf.S.tut = 0; cf.save.tutorialDone = true; cf.vs.finger = null; cf.vs.fingerPt = null;
  g.grid.fill(null);
  const layout = [
    [0, 'R', 4], [1, 'R', 3], [2, 'Y', 3], [3, 'R', 3], [4, 'B', 2],
    [5, 'B', 2], [6, 'Y', 2], [7, 'R', 2], [8, 'B', 2], [9, 'Y', 2],
    [10, 'O', 3], [11, 'B', 3], [12, 'O', 3], [13, 'G', 3], [14, 'Y', 3],
    [15, 'R', 2], [16, 'Y', 2], [18, 'B', 1], [19, 'P', 2], [20, 'R', 2],
    [21, 'G', 2], [22, 'Y', 2], [23, 'R', 1], [24, 'P', 1],
  ];
  layout.forEach(([i, c, t]) => g.place(i, c, t));
  g.recalcAura();
  g.gold = 1480; g.coreHp = g.coreMax = 20;
  g.wave = 10; g.phase = 'break'; g.phaseT = 0.01;   // -> wave 11 (not a boss wave)
  cf.S.speedIdx = 0; g.speed = 1;
});
// prewarm so the opening frame is already busy
for (let i = 0; i < 58; i++) await page.evaluate(() => window.__vt.step(1000 / 30));  // let the Wave banner clear
// fill the road with a mixed horde + a boss
await page.evaluate(() => {
  const g = window.__cf.game;
  const kinds = ['blot', 'dart', 'bubble', 'brick', 'splitter', 'wisp', 'shell', 'blot', 'dart', 'brick', 'blot', 'wisp'];
  const affs = ['B', 'B', 'B', null, 'Y', 'B', 'Y', 'B', null, 'B', 'Y', null];
  kinds.forEach((k, i) => {
    const e = g.spawn(k, affs[i], 0, 1.6 + i * 1.5);
    e.hp = e.maxHp = Math.round(e.maxHp * 2.2); e.speed *= 0.72;
    if (e.shieldMax) e.shield = e.shieldMax = Math.round(e.shieldMax * 2.2);
  });
  const b = g.spawn('king', null, 0, 9.6);
  b.hp = b.maxHp = Math.round(b.maxHp * 0.9); b.speed *= 0.7;
});

// timeline: [t, action]
const T = [
  [0.45, 'drop(0,1)'],     // R4 + R3? (tier merge) — reads as a merge at once
  [1.30, 'drop(2,3)'],     // Y3 + R3 -> O3 : the colour fusion
  [2.30, 'drop(5,6)'],     // B2 + Y2 -> G2
  [3.30, 'drop(10,11)'],   // O3 + B3 -> White (prism)
  [5.10, 'drop(12,13)'],   // O3 + G3 -> Black (prism)
  [6.60, 'boss'],          // boss kill: BOSS DOWN + hit-stop
  [9.00, 'wave13'],        // wave 13 keeps the road full
  [11.60, 'wave15'],       // wave 15 is a boss wave: the Bulwark walks in with its escorts
];
const frames = Math.round(DUR * FPS);
let ti = 0;
for (let f = 0; f < frames; f++) {
  const t = f / FPS;
  while (ti < T.length && T[ti][0] <= t) {
    const a = T[ti++][1];
    await page.evaluate(a => {
      const cf = window.__cf, g = cf.game;
      if (a === 'boss') { g.queue.length = 0; for (const e of [...g.enemies]) if (e.alive) g.kill(e); g.wave = 11; g.phase = 'break'; g.phaseT = 2.1; }
      else if (a === 'wave13') {
        g.wave = 12; g.phase = 'break'; g.phaseT = 0.02;
      } else if (a === 'wave15') {
        g.wave = 14; g.phase = 'break'; g.phaseT = 0.02;
      } else {
        const m = a.match(/drop\((\d+),(\d+)\)/);
        g.drop(+m[1], +m[2]);
      }
    }, a);
  }
  // keep the road full: top up the horde whenever the towers clear it
  if (f % 12 === 0) await page.evaluate(([t, f]) => {
    const g = window.__cf.game;
    if (t > 6.5 && t < 8.3) return;               // the boss-kill beat is deliberately empty
    const alive = g.enemies.filter(e => e.alive).length;
    if (alive >= 13) return;
    const kinds = ['blot', 'dart', 'blot', 'bubble', 'brick', 'splitter', 'wisp', 'blot', 'dart', 'blot'];
    const affs = [null, 'B', 'B', 'B', null, 'Y', 'B', 'B', 'B', null];
    for (let i = 0; i < 2; i++) {
      const k = kinds[(f / 12 + i) % kinds.length];
      const e = g.spawn(k, t > 8.4 && i === 0 ? 'B' : affs[(f / 12 + i) % affs.length], 0, -0.2 - i * 0.4);
      e.hp = e.maxHp = Math.round(e.maxHp * 2.4); e.speed *= 0.7;
      if (e.shieldMax) e.shield = e.shieldMax = Math.round(e.shieldMax * 2.4);
    }
  }, [t, f]);
  // keep the demo alive: the boss loses HP steadily, the core never dies
  await page.evaluate(t => {
    const g = window.__cf.game;
    for (const e of g.enemies) if (e.alive && e.boss) {
      if (!e.tuned) { e.tuned = 1; e.t0 = t; e.s = Math.min(e.s, t < 8 ? 11 : 9.4); }
      // the demo boss is pinned to a scripted HP ramp: the board is strong enough to melt it otherwise
      const ramp = t < 8 ? Math.max(0.015, 1 - (t - e.t0) / (6.4 - e.t0)) : Math.max(0.12, 1 - (t - e.t0) / 9);
      e.hp = e.maxHp * ramp;
    }
    g.coreHp = Math.max(g.coreHp, 15);
    window.__vt.step(1000 / 30);
  }, t);
  if (f >= FROM && f < TO) await page.screenshot({ path: `${OUT}/f_${String(f).padStart(4, '0')}.png` });
  if (f >= TO) break;
  if (f % 60 === 0) console.log('frame', f, await page.evaluate(() => {
    const g = window.__cf.game;
    return JSON.stringify({ w: g.wave, ph: g.phase, en: g.enemies.filter(e => e.alive).length, boss: g.bossAlive, texts: window.__cf.R.txts.length, mode: window.__cf.S.mode });
  }));
}
await browser.close(); srv.close();
console.log('done', frames);
