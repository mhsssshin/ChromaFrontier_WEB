// Headless balance check: bots play the real simulation (src/sim.ts) at 1x speed.
// Profiles:
//   casual  - slow (1.6 s reactions), merges whatever it sees, ignores color affinity, Prism tiles and card synergy.
//   good    - a reasonable player (0.7 s reactions): counters the wave's color crest with its complement,
//             parks its strongest tower on a Prism tile, picks cards that fit its build. Never uses revive.
// Target curve (v1.1): the good bot survives past wave 10 in most runs and dies somewhere in waves 20-40.
// Usage: npm run balance            (SEEDS=24 by default)
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const dir = mkdtempSync(join(tmpdir(), 'cf-'));
const out = join(dir, 'sim.mjs');
await build({ entryPoints: ['scripts/balance_entry.ts'], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { Game, CARDS, COMPLEMENT } = await import(out);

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

function play(meta, seed, skill, map = 'ring') {
  const rng = mulberry(seed);
  const g = new Game(meta, rng, { map });
  let t = 0, think = 0;
  const reaction = skill === "good" ? 0.7 : 1.6;
  const NOJ = process.env.NOJ, NOP = process.env.NOP, NOA = process.env.NOA;
  while (t < 3600) {
    const dt = 1 / 30;
    g.update(dt); t += dt; think -= dt;
    if (g.pendingSkill) { g.takeCard(pickCard(g, g.offerCards(), skill)); g.resumeAfterSkill(); }
    if (g.over) break;
    if (think > 0) continue;
    think = reaction;
    const aff = g.phase === 'break' ? g.nextAff : g.waveAff;
    let best = null, bt = -1e9;
    for (let i = 0; i < 25; i++) for (let j = 0; j < 25; j++) {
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
      g.grid.forEach((u, i) => { if (u && u.col !== 'J' && !g.boost[i]) { const d = g.unitDmg(u); if (d > sd) { sd = d; si = i; } } });
      const tgt = g.map.boost.find(b => !g.grid[b] || g.unitDmg(g.grid[b]) < sd * 0.7);
      if (si >= 0 && tgt !== undefined) g.drop(si, tgt);
    }
    if (g.canSummon()) g.summon();
    if (skill === 'good' && !NOJ && g.gold > g.jokerCost() + 2 * g.summonCost()) g.buyJoker();
  }
  return { wave: g.wave, min: +(t / 60).toFixed(1), kills: g.stats.kills, maxTier: g.stats.maxTier, shards: g.shardsEarned(), killer: g.killer() };
}

const metas = {
  fresh: {},
  mid: { atk: 4, gold: 2, second: 2, core: 2, discount: 2 },
  maxed: { atk: 10, gold: 5, second: 5, core: 5, discount: 5, headstart: 3, starter: 1 },
};
const configs = [];
for (const [name, meta] of Object.entries(metas)) for (const skill of ['casual', 'good']) configs.push({ key: `ring/${name}/${skill}`, meta, skill, map: 'ring' });
configs.push({ key: 'cross/mid/good', meta: metas.mid, skill: 'good', map: 'cross' });
configs.push({ key: 'twin/mid/good', meta: metas.mid, skill: 'good', map: 'twin' });

const res = {};
for (const c of configs) {
  const runs = [];
  for (let s = 1; s <= SEEDS; s++) runs.push(play(c.meta, s * 7919, c.skill, c.map));
  const ws = runs.map(r => r.wave).sort((a, b) => a - b);
  const avg = k => +(runs.reduce((a, r) => a + r[k], 0) / runs.length).toFixed(1);
  const pct = f => Math.round(100 * runs.filter(f).length / runs.length);
  const killers = {};
  runs.forEach(r => { if (r.killer) killers[r.killer] = (killers[r.killer] || 0) + 1; });
  res[c.key] = {
    avgWave: avg('wave'), median: ws[Math.floor(ws.length / 2)], min: ws[0], max: ws[ws.length - 1],
    'past10%': pct(r => r.wave > 10), 'die20-40%': pct(r => r.wave >= 20 && r.wave <= 40),
    minutes: avg('min'), shards: avg('shards'),
    hist: `<10:${runs.filter(r => r.wave < 10).length} 10s:${runs.filter(r => r.wave >= 10 && r.wave < 20).length} 20s:${runs.filter(r => r.wave >= 20 && r.wave < 30).length} 30s:${runs.filter(r => r.wave >= 30 && r.wave < 40).length} 40+:${runs.filter(r => r.wave >= 40).length}`,
    topKiller: Object.entries(killers).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${k}(${v})`).join(' '),
  };
}
console.table(res);
writeFileSync('tests/balance-report.json', JSON.stringify({ date: new Date().toISOString(), seeds: SEEDS, results: res }, null, 2));
