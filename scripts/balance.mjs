// Headless balance check: bots play the real simulation (src/sim.ts) at 1x speed.
// Profiles:
//   casual  - slow (1.6 s reactions), merges whatever it sees, ignores color affinity, Prism tiles and card synergy.
//   good    - a reasonable player (0.7 s reactions): counters the wave's color crest with its complement,
//             parks its strongest tower on a Prism tile, picks cards that fit its build. Never uses revive.
// Target curve (v1.1): the good bot survives past wave 10 in most runs and dies somewhere in waves 20-40.
// v1.3 Iron Grid: both bots also use the 3-slot market; the good bot places AMP/REL/MNT next to the towers
// they help most, rerolls with its free reroll, and opens locked tiles when it is short of space.
// The report adds gold-economy checkpoints (gold banked + total income at waves 10/20/25) so inflation shows.
// v1.8: every bot takes the free first revive (the "continue" offer) when the core falls. `minutes` / `avgWave` /
// `die20-40%` are measured at the first game over (before the revive); `minRev` / `waveRev` include the revive.
// Pacing target: fresh/casual 9-10 min before the revive, 12-13.5 min with it; mid/good keeps dying in waves 20-40.
// Usage: npm run balance (ONLYC=regex picks configs, DBG=1 prints every run, NOREV=1 = no revive)            (SEEDS=24 by default; NOGRID=1 = v1.2 behaviour for comparison)
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';

const dir = mkdtempSync(join(tmpdir(), 'cf-'));
const out = join(dir, 'sim.mjs');
await build({ entryPoints: ['scripts/balance_entry.ts'], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { Game, CARDS, COMPLEMENT, isSupport, isAttacker, ELEM } = await import(pathToFileURL(out).href);
const NOGRID = !!process.env.NOGRID;
const NOREV = !!process.env.NOREV;
const ONLYC = process.env.ONLYC ? new RegExp(process.env.ONLYC) : null;

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const SEEDS = Number(process.env.SEEDS || 24);

function pickCard(g, offer, skill) {
  if (skill === 'casual') return offer[0];
  const tags = {};
  for (const id in g.cards) { const c = CARDS.find(x => x.id === id); tags[c.tag] = (tags[c.tag] || 0) + g.cards[id]; }
  const present = new Set(g.grid.filter(Boolean).map(u => u.col));
  let best = offer[0], bs = -1;
  for (const id of offer) {
    const c = CARDS.find(x => x.id === id);
    let s = c.rarity * 1.2 + (tags[c.tag] || 0) * 0.5 + (present.has(c.icon) ? 1 : 0) + (c.tag === 'power' ? 0.6 : 0);
    if (s > bs) { bs = s; best = id; }
  }
  return best;
}

/** the free cell where a support module helps most (4-way neighbors; 8 for a wide AMP) */
function bestSupportCell(g, col, from) {
  let best = -1, bs = 0;
  for (let c = 0; c < 25; c++) {
    if (c !== from && (g.grid[c] || !g.open(c))) continue;
    let sc = 0;
    for (const j of g.neighbors(c, col === 'A' && g.lvl('ampwide') > 0)) {
      const o = j === from ? null : g.grid[j];
      if (!o || !isAttacker(o.col)) continue;
      if (col === 'A') sc += g.unitDmg(o) / (o.col === 'W' ? 2 : 1);
      else if (col === 'L') sc += ELEM[o.col] ? 1 + o.tier : 0;
      else sc += o.tier >= 3 ? 2 : 0.5;
    }
    if (col === 'L' && sc < 4) sc = 0; // a relay needs two elemental neighbors
    if (sc > bs) { bs = sc; best = c; }
  }
  return best;
}
function shopping(g, skill, aff, rng) {
  if (NOGRID) return;
  if (skill === 'casual') {
    // buys whatever it can afford now and then, never rerolls or unlocks
    if (rng() < 0.3) { const i = [0, 1, 2].find(k => g.canBuy(k)); if (i !== undefined) g.buyMarketSlot(i); }
    return;
  }
  // good: rare slot when it merges now, supports when there is a good spot, counters for the wave crest
  for (let k = 0; k < 3; k++) {
    const it = g.market[k];
    if (!it || !g.canBuy(k)) continue;
    const merges = g.grid.some(u => u && u.tier === it.tier && (u.col === it.col || it.col === 'J'));
    const useful = isSupport(it.col) ? bestSupportCell(g, it.col, -1) >= 0 && g.grid.filter(u => u && u.col === it.col).length < 2
      : it.col === 'J' || merges || (aff && COMPLEMENT[aff] === it.col);
    if (useful && g.gold >= g.marketCost(it) + (k === 2 ? 0 : g.summonCost() * 0.5)) {
      const idx = g.buyMarketSlot(k);
      if (idx >= 0 && isSupport(it.col)) { const c = bestSupportCell(g, it.col, idx); if (c >= 0 && c !== idx) g.drop(idx, c); }
    }
  }
  if (g.freeRerollsLeft() > 0 && g.market.every(it => !it || !g.canBuy(g.market.indexOf(it)))) g.rerollMarket('free');
  // open a locked tile when the board is almost full and the gold is there
  const free = g.grid.filter((u, i) => !u && g.open(i)).length;
  if (g.lockedLeft() && free <= 2 && g.gold >= g.unlockCost() * 1.5) g.unlockTile(g.locked.findIndex(Boolean), 'gold');
  // keep supports next to the strongest towers as the board changes
  g.grid.forEach((u, i) => { if (u && isSupport(u.col) && rng() < 0.15) { const c = bestSupportCell(g, u.col, i); if (c >= 0 && c !== i) g.drop(i, c); } });
}

function play(meta, seed, skill, map = 'ring') {
  const rng = mulberry(seed);
  const g = new Game(meta, rng, { map });
  let t = 0, think = 0;
  const reaction = skill === "good" ? 0.7 : 1.6;
  const NOJ = process.env.NOJ, NOP = process.env.NOP, NOA = process.env.NOA;
  let income = 0, lastGold = g.gold;
  const eco = {};
  // v1.6: boss fight length (spawn -> kill, game seconds) and forced waves (60 s limit)
  const bossTimes = []; let bossT0 = -1;
  let pre = null;
  while (t < 3600) {
    const dt = 1 / 30;
    g.update(dt); t += dt; think -= dt;
    for (const ev of g.events) {
      if (ev.t === 'bossspawn') bossT0 = t;
      else if (ev.t === 'bosskill' && bossT0 >= 0) { bossTimes.push(t - bossT0); bossT0 = -1; }
    }
    g.events.length = 0;
    if (g.gold > lastGold) income += g.gold - lastGold;
    lastGold = g.gold;
    for (const w of [10, 20, 25]) if (g.wave === w && !eco[w]) eco[w] = { bank: g.gold, income };
    if (g.pendingSkill) { g.takeCard(pickCard(g, g.offerCards(), skill)); g.resumeAfterSkill(); }
    if (g.over && !pre) {
      pre = { wave: g.wave, min: +(t / 60).toFixed(1), killer: g.killer(), shards: g.shardsEarned() };
      if (!NOREV) { g.revive(); continue; }
    }
    if (g.over) break;
    if (think > 0) continue;
    think = reaction;
    const aff = g.phase === 'break' ? g.nextAff : g.waveAff;
    let best = null, bt = -1e9;
    for (let i = 0; i < 25; i++) for (let j = 0; j < 25; j++) {
      if (g.locked[j]) continue;
      const r = g.previewMerge(i, j);
      if (!r) continue;
      let sc;
      if (skill === 'casual') sc = r.tier + rng();
      else {
        sc = r.tier + (r.kind === 'prism' ? 3 : r.kind === 'fusion' ? 0.8 : 0);
        if (!NOA && aff && COMPLEMENT[aff] === r.col) sc += 1.2;
        if (aff && r.col === aff) sc -= 0.6;
        if (g.boost[j]) sc += 0.3;
      }
      if (sc > bt) { bt = sc; best = [i, j]; }
    }
    if (best) g.drop(best[0], best[1]);
    else if (skill === 'good' && !NOP) {
      // park the strongest tower on a free / weaker Prism tile
      let si = -1, sd = 0;
      g.grid.forEach((u, i) => { if (u && isAttacker(u.col) && !g.boost[i]) { const d = g.unitDmg(u); if (d > sd) { sd = d; si = i; } } });
      const tgt = g.map.boost.find(b => !g.grid[b] || !isAttacker(g.grid[b].col) || g.unitDmg(g.grid[b]) < sd * 0.7);
      if (si >= 0 && tgt !== undefined) g.drop(si, tgt);
    }
    shopping(g, skill, aff, rng);
    if (g.canSummon()) g.summon();
    if (skill === 'good' && !NOJ && g.gold > g.jokerCost() + 2 * g.summonCost()) g.buyJoker();
  }
  if (!pre) pre = { wave: g.wave, min: +(t / 60).toFixed(1), killer: g.killer(), shards: g.shardsEarned() };
  return { wave: pre.wave, min: pre.min, waveRev: g.wave, minRev: +(t / 60).toFixed(1), kills: g.stats.kills, maxTier: g.stats.maxTier, shards: pre.shards, killer: pre.killer,
    jackpots: g.stats.hiddenJackpots, endKiller: g.killer(),
    eco, buys: g.marketBuys, unlocks: g.unlocks, mint: g.stats.mintGold, lucky: g.stats.luckyMerges,
    bossSec: bossTimes.length ? bossTimes.reduce((a, b) => a + b, 0) / bossTimes.length : 0, timeouts: g.timeouts || 0 };
}

const metas = {
  fresh: {},
  mid: { atk: 4, gold: 2, second: 2, core: 2, discount: 2 },
  maxed: { atk: 10, gold: 5, second: 5, core: 5, discount: 5, headstart: 3, starter: 1, luckyMerge: 5, marketSlot: 1 },
};
const configs = [];
for (const [name, meta] of Object.entries(metas)) for (const skill of ['casual', 'good']) configs.push({ key: `ring/${name}/${skill}`, meta, skill, map: 'ring' });
configs.push({ key: 'cross/mid/good', meta: metas.mid, skill: 'good', map: 'cross' });
configs.push({ key: 'twin/mid/good', meta: metas.mid, skill: 'good', map: 'twin' });

function ecoAvg(runs, w, k) { const v = runs.filter(r => r.eco[w]).map(r => r.eco[w][k]); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : '-'; }
const res = {};
for (const c of configs) {
  if (ONLYC && !ONLYC.test(c.key)) continue;
  const runs = [];
  for (let s = 1; s <= SEEDS; s++) runs.push(play(c.meta, s * 7919, c.skill, c.map));
  if (process.env.DBG) for (const r of runs) console.log(c.key, 'pre', r.wave, r.min, r.killer, '-> end', r.waveRev, r.minRev, r.endKiller);
  const ws = runs.map(r => r.wave).sort((a, b) => a - b);
  const avg = k => +(runs.reduce((a, r) => a + r[k], 0) / runs.length).toFixed(1);
  const pct = f => Math.round(100 * runs.filter(f).length / runs.length);
  const killers = {};
  runs.forEach(r => { if (r.killer) killers[r.killer] = (killers[r.killer] || 0) + 1; });
  res[c.key] = {
    avgWave: avg('wave'), median: ws[Math.floor(ws.length / 2)], min: ws[0], max: ws[ws.length - 1],
    'past10%': pct(r => r.wave > 10), 'die20-40%': pct(r => r.wave >= 20 && r.wave <= 40),
    minutes: avg('min'), minRev: avg('minRev'), waveRev: avg('waveRev'), shards: avg('shards'), jackpot: avg('jackpots'),
    hist: `<10:${runs.filter(r => r.wave < 10).length} 10s:${runs.filter(r => r.wave >= 10 && r.wave < 20).length} 20s:${runs.filter(r => r.wave >= 20 && r.wave < 30).length} 30s:${runs.filter(r => r.wave >= 30 && r.wave < 40).length} 40+:${runs.filter(r => r.wave >= 40).length}`,
    buys: avg('buys'), unlocks: avg('unlocks'), mint: avg('mint'), lucky: avg('lucky'), bossSec: avg('bossSec'), timeouts: avg('timeouts'),
    'bank@10': ecoAvg(runs, 10, 'bank'), 'inc@10': ecoAvg(runs, 10, 'income'), 'bank@20': ecoAvg(runs, 20, 'bank'), 'inc@20': ecoAvg(runs, 20, 'income'),
    topKiller: Object.entries(killers).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${k}(${v})`).join(' '),
  };
}
console.table(res);
writeFileSync(process.env.OUT || 'tests/balance-report.json', JSON.stringify({ date: new Date().toISOString(), seeds: SEEDS, nogrid: NOGRID, results: res }, null, 2));
