// v1.3 "Iron Grid" preview recorder (CrazyGames: 15-20 s, silent, 1920x1080 + 1080x1620).
// Drives the production build with a virtual 30 fps clock through the ?test=1 hooks. The board is a
// late-game Iron Grid build (support modules with live conduit beams, White/Black ultimates, one
// locked corner left), and the timeline shows the four things v1.3 adds: two supports tiering up,
// a colour fusion, a locked tile bought open and built on, a market module feeding its neighbours,
// a boss kill, and a secondary + primary fusion into a White ultimate.
// usage: node scripts/record_preview_v13.mjs landscape|portrait [outDir]   (ROOT/FROM/TO/DUR env)
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const ORIENT = process.argv[2] || 'landscape';
const OUT = process.argv[3] || `/tmp/frames13_${ORIENT}`;
const ROOT = process.env.ROOT || 'dist';
const FROM = Number(process.env.FROM || 0), TO = Number(process.env.TO || 1e9);
const FPS = 30, DUR = Number(process.env.DUR || 17.7);
// 1280x720 @1.5 = 1920x1080, 720x1080 @1.5 = 1080x1620
const VP = ORIENT === 'landscape' ? { width: 1280, height: 720 } : { width: 720, height: 1080 };
const PORT = 4610 + (ORIENT === 'landscape' ? 1 : 2);

if (!FROM) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const srv = await serve(ROOT, PORT);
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

// ---- the board: a late-game Iron Grid build (2 A / L / M modules, White + Black, one locked corner)
await page.evaluate(() => {
  const cf = window.__cf, g = cf.game;
  cf.S.tut = 0; cf.save.tutorialDone = true; cf.vs.finger = null; cf.vs.fingerPt = null;
  g.grid.fill(null);
  const layout = [
    [1, 'R', 4], [2, 'A', 3], [3, 'Y', 4],
    [5, 'O', 4], [6, 'B', 4], [7, 'B', 5], [8, 'L', 3], [9, 'G', 4],
    [10, 'Y', 4], [11, 'M', 3], [12, 'W', 2], [13, 'O', 4],
    [15, 'R', 3], [16, 'O', 3], [17, 'K', 2], [18, 'Y', 3], [19, 'B', 3],
    [21, 'A', 2], [22, 'A', 2], [23, 'R', 3],
  ];
  for (const [i, c, t] of layout) g.place(i, c, t);
  g.gold = 1640; g.coreHp = g.coreMax = 20;
  // wave 15 is a boss wave (startWave bumps 14 -> 15); clear its plan so the horde is scripted below
  g.wave = 14; g.startWave();
  g.queue.length = 0; g.spawnPlan.length = 0; g.spawnInt = 99;
  // a horde on the road from the very first frame, plus the boss on the left lane
  const kinds = ['blot', 'dart', 'bubble', 'brick', 'splitter', 'wisp', 'shell', 'blot', 'dart', 'brick', 'blot', 'wisp'];
  const affs = ['B', 'B', 'B', null, 'Y', 'B', 'Y', 'B', null, 'B', 'Y', null];
  kinds.forEach((k, i) => {
    const e = g.spawn(k, affs[i], 0, 1.6 + i * 1.1, 2.2);
    e.speed *= 0.62;
  });
  const b = g.spawn('bulwark', null, 0, 5.6, 40);
  b.speed *= 0.05; b.tuned = 1;
  g.phase = 'clear';
  // 3-slot market: two weighted slots + the rare slot, with a module on show
  g.market = [{ col: 'M', tier: 2, rare: false }, { col: 'B', tier: 3, rare: false }, { col: 'J', tier: 1, rare: true }];
  g.recalcAura();
});
// prewarm so the opening frame is already busy (enemies already painted by the towers)
for (let i = 0; i < 40; i++) await page.evaluate(() => window.__vt.step(1000 / 30));
// the wave banner of the setup must not sit over the opening frame
await page.evaluate(() => { const R = window.__cf.R; R.banners.length = 0; R.txts.length = 0; window.__vt.step(1000 / 30); });

// timeline ---------------------------------------------------------------
const T = [
  [0.55, 'drag(21,22)'],    // ★2 AMP onto ★2 AMP: the tier-merge preview (label + target ring)
  [1.70, 'drop(21,22)'],    // -> ★3 AMP, the new beams light up the neighbourhood
  [2.85, 'drag(18,19)'],    // Y★3 onto B★3: the colour-fusion preview (Y + B -> G)
  [4.00, 'drop(18,19)'],    // -> G★3
  [5.15, 'unlock(0)'],      // buy a locked outer tile open with gold (+15% damage)
  [5.80, 'place(0,R,3)'],   // ...and build on it
  [6.85, 'buy(0,14)'],      // 3-slot market: the ★2 MNT module drops in and feeds 3 neighbours
  [8.30, 'reroll'],         // the market refills (what a wave clear does)
  [9.35, 'bosskill'],       // boss kill: BOSS DOWN + hit-stop
  [10.75, 'boss2'],         // the next boss walks in
  [12.15, 'drag(5,6)'],     // O★4 onto B★4: the ultimate fusion preview (O + B -> White)
  [13.30, 'drop(5,6)'],     // -> White ultimate
];
let D = null; // { from, to, t0 }
const frames = Math.round(DUR * FPS);
let ti = 0;
for (let f = 0; f < frames; f++) {
  const t = f / FPS;
  while (ti < T.length && T[ti][0] <= t) {
    const a = T[ti++][1];
    const m = a.match(/drag\((\d+),(\d+)\)/);
    if (m) { D = { from: +m[1], to: +m[2], t0: t }; }
    else if (a.startsWith('drop')) {
      const [from, to] = a.match(/\d+/g).map(Number);
      await page.evaluate(([a, b]) => { window.__cf.vs.drag = null; window.__cf.game.drop(a, b); }, [from, to]);
      D = null;
    } else await page.evaluate(a => {
      const cf = window.__cf, g = cf.game, m = a.match(/\(([^)]*)\)/);
      const args = m ? m[1].split(',').filter(Boolean) : [];
      if (a.startsWith('unlock')) g.unlockTile(+args[0], 'gold');
      else if (a.startsWith('place')) g.place(+args[0], args[1], +args[2]), g.recalcAura();
      else if (a.startsWith('buy')) g.buyMarketSlot(+args[0], +args[1]);
      else if (a === 'reroll') { g.rollMarket(); g.market[0] = { col: 'L', tier: 2, rare: false }; }
      else if (a === 'bosskill') { for (const e of g.enemies) if (e.alive && e.boss) g.kill(e); }
      else if (a === 'boss2') { const b = g.spawn('king', null, 0, 2.4, 26); b.tuned = 1; }
    }, a);
  }
  // the finger that drags: from the source cell to the target, then hovers there
  if (D) await page.evaluate(([from, to, k]) => {
    const cf = window.__cf;
    const a = cf.cellScreen(from), b = cf.cellScreen(to);
    const e = k < 0.6 ? k / 0.6 : 1;
    cf.vs.drag = { from, sx: a[0] + (b[0] - a[0]) * e, sy: a[1] + (b[1] - a[1]) * e, over: k > 0.5 ? to : from };
  }, [D.from, D.to, Math.min(1, (t - D.t0) / 0.75)]);
  // keep the road full: top up the horde whenever the towers clear it
  if (f % 12 === 0) await page.evaluate(([t, f]) => {
    const g = window.__cf.game;
    if (t > 9.2 && t < 10.0) return;                  // the boss-kill beat is deliberately empty
    const alive = g.enemies.filter(e => e.alive).length;
    if (alive >= 14) return;
    const kinds = ['blot', 'dart', 'blot', 'bubble', 'brick', 'splitter', 'wisp', 'blot', 'dart', 'shell'];
    const affs = [null, 'B', 'B', 'B', null, 'Y', 'B', 'B', null, 'B'];
    for (let i = 0; i < 2; i++) {
      const k = kinds[(f / 12 + i) % kinds.length];
      const e = g.spawn(k, t > 10 && i === 0 ? 'B' : affs[(f / 12 + i) % affs.length], 0, -0.2 - i * 0.6, 1.6);
      e.speed *= 0.62;
    }
  }, [t, f]);
  // the boss loses HP steadily (the board is strong enough to melt it otherwise), the core never dies
  await page.evaluate(t => {
    const g = window.__cf.game;
    for (const e of g.enemies) if (e.alive && e.boss && e.tuned) {
      if (!e.t0) e.t0 = t;
      const ramp = e.kind === 'bulwark' ? Math.max(0.07, 1 - (t - e.t0) / 9.2) : Math.max(0.5, 1 - (t - e.t0) / 14);
      e.hp = Math.max(e.maxHp * 0.06, e.maxHp * ramp);
    }
    g.coreHp = Math.max(g.coreHp, 15);
    // never let the wave clear mid-video (that would open the skill-card modal)
    if (!g.enemies.some(e => e.alive)) { const e = g.spawn('brick', 'B', 0, 0.6, 8); e.speed *= 0.1; }
    window.__vt.step(1000 / 30);
  }, t);
  if (f >= FROM && f < TO) await page.screenshot({ path: `${OUT}/f_${String(f).padStart(4, '0')}.png` });
  if (f >= TO) break;
  if (f % 60 === 0) console.log('frame', f, await page.evaluate(() => {
    const g = window.__cf.game;
    const boss = g.enemies.filter(e => e.alive && e.boss).map(e => `${e.kind}@${e.s.toFixed(2)} ${Math.round(100 * e.hp / e.maxHp)}% sp${e.speed.toFixed(2)}`);
    return JSON.stringify({ w: g.wave, ph: g.phase, en: g.enemies.filter(e => e.alive).length, boss, gold: g.gold, locked: g.lockedLeft(), txts: window.__cf.R.txts.length, mode: window.__cf.S.mode });
  }));
}
await browser.close(); srv.close();
console.log('done', frames);
