// First-minute probe (IMPROVEMENTS.md "모바일 첫 60초 코어 루프"): a first run on the Ring map played by a simple
// human-paced bot on simulated time. Steps 1.2 s apart do the guided tutorial (merge the two Reds, summon, summon,
// fuse); then every 2.5 s it buys/summons when it can afford it and merges any equal pair. Prints when each beat of
// the core loop first happens: summon/buy, first fusion, first kill (+gold), the 2nd upgrade bought with earned gold,
// wave 1 / wave 2 cleared, and whether the full cycle fits in 60 s. Averaged over seeds.
//   npm run build && node scripts/first_minute.mjs [seeds]
import { chromium } from 'playwright';
import { serve } from '../tests/serve.mjs';

const SEEDS = Number(process.argv[2] || 8);
const PORT = 4329;
const srv = await serve('dist', PORT);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await ctx.route(/^https?:\/\/(?!localhost)/, r => r.abort());
const page = await ctx.newPage();
await page.goto(`http://localhost:${PORT}/index.html?nosdk=1&test=1`);
await page.waitForFunction(() => window.__cf && window.__cf.game);
const runs = [];
for (let s = 0; s < SEEDS; s++) {
  runs.push(await page.evaluate((seed) => {
    const cf = window.__cf;
    cf.newRun({ map: 'ring' });
    const g = cf.game;
    // deterministic per seed
    let x = 1234567 + seed * 7919; g.rng = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    g.forced = ['Y', 'R'];
    g.speed = 1;
    const dt = 0.05;
    const T = { summon: null, fusion: null, kill: null, upgrade2: null, w1: null, w2: null, wave1Start: null };
    let t = 0, goldEarned = 0, spentEarned = false;
    const startGold = g.gold;
    const pairs = () => {
      for (let a = 0; a < g.grid.length; a++) for (let b = a + 1; b < g.grid.length; b++) {
        const A = g.grid[a], B = g.grid[b];
        if (!A || !B || A.tier !== B.tier) continue;
        const ok = A.col === B.col || ({ RY: 1, YR: 1, RB: 1, BR: 1, YB: 1, BY: 1 })[A.col + B.col];
        if (ok) return [a, b];
      }
      return null;
    };
    const st = g.map.start;
    let tut = 0;
    const act = () => {
      if (tut === 0) { g.drop(st[0], st[1]); tut++; return; }
      if (tut === 1 || tut === 2) { if (g.canSummon()) { g.summon(); if (T.summon === null) T.summon = t; } tut++; return; }
      if (tut === 3) { const p = pairs(); if (p) { const f0 = g.stats.fusions; g.drop(p[0], p[1]); if (g.stats.fusions > f0 && T.fusion === null) T.fusion = t; } tut++; return; }
      // free play: merge first, else buy with what we have
      const p = pairs();
      if (p) {
        const f0 = g.stats.fusions, m0 = g.stats.merges;
        g.drop(p[0], p[1]);
        if (g.stats.fusions > f0 && T.fusion === null) T.fusion = t;
        if (T.kill !== null && T.upgrade2 === null && (g.stats.merges > m0 || g.stats.fusions > f0)) T.upgrade2 = t;
        return;
      }
      if (g.canSummon()) {
        const before = g.gold;
        g.summon();
        if (T.kill !== null && T.upgrade2 === null && goldEarned > 0) T.upgrade2 = t;
      }
    };
    let next = 1.2, prevGold = g.gold;
    for (let i = 0; t < 120 && !g.over; i++) {
      if (t >= next) { act(); next += tut <= 4 ? 1.2 : 2.5; }
      const k0 = g.stats.kills, w0 = g.wave, ph0 = g.phase;
      g.update(dt); t += dt;
      if (g.stats.kills > k0 && T.kill === null) T.kill = t;
      if (g.wave === 1 && T.wave1Start === null && g.phase !== 'break') T.wave1Start = t;
      if (ph0 !== 'break' && g.phase === 'break' && g.wave === 1 && T.w1 === null) T.w1 = t;
      if (ph0 !== 'break' && g.phase === 'break' && g.wave === 2 && T.w2 === null) T.w2 = t;
      if (g.gold > prevGold && g.stats.kills > 0) goldEarned += g.gold - prevGold;
      prevGold = g.gold;
      if (g.pendingSkill) { g.pendingSkill = false; g.pendingStarter = false; }
    }
    const r = (v) => (v === null ? null : +v.toFixed(1));
    return { wave1Start: r(T.wave1Start), summon: r(T.summon), fusion: r(T.fusion), kill: r(T.kill), upgrade2: r(T.upgrade2), w1: r(T.w1), w2: r(T.w2), wave: g.wave, kills: g.stats.kills, coreHp: g.coreHp };
  }, s));
}
await browser.close();
srv.close();
const keys = ['wave1Start', 'summon', 'fusion', 'kill', 'upgrade2', 'w1', 'w2'];
console.log('seed  ' + keys.map(k => k.padStart(10)).join(''));
runs.forEach((r, i) => console.log(String(i).padStart(4) + '  ' + keys.map(k => String(r[k] ?? '-').padStart(10)).join('') + `   (wave ${r.wave}, kills ${r.kills}, core ${r.coreHp})`));
const avg = k => { const v = runs.map(r => r[k]).filter(x => x !== null); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : null; };
console.log(' avg  ' + keys.map(k => String(avg(k) ?? '-').padStart(10)).join(''));
const cycle = runs.filter(r => r.summon !== null && r.fusion !== null && r.kill !== null && r.upgrade2 !== null && Math.max(r.summon, r.fusion, r.kill, r.upgrade2) <= 60).length;
console.log(`full loop (summon -> fusion -> kill+gold -> 2nd upgrade) inside 60 s: ${cycle}/${runs.length}`);
if (process.env.STRICT && cycle < runs.length) process.exit(1);
