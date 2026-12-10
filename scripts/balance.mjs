// Headless balance check: a greedy bot plays the real simulation (src/sim.ts) at 1x speed
// and reports how long runs last. Target: 15-20 minute sessions for a casual player.
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const dir = mkdtempSync(join(tmpdir(), 'cf-'));
const out = join(dir, 'sim.mjs');
await build({ entryPoints: ['src/sim.ts'], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { Game } = await import(out);

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

function play(meta, seed, skill) {
  const g = new Game(meta, mulberry(seed));
  let t = 0, think = 0;
  const reaction = skill === 'good' ? 0.5 : 1.5;
  while (t < 3600) {
    const dt = 1 / 30;
    g.update(dt); t += dt; think -= dt;
    if (g.pendingSkill) { const o = g.offerCards(); g.takeCard(o[0]); g.resumeAfterSkill(); }
    if (g.over) { if (!g.revived && skill === 'good') { g.revive(); continue; } break; }
    if (think <= 0) {
      think = reaction;
      // merge greedily (highest tier first); a casual bot only does tier-ups + fusions
      let best = null, bt = -1;
      for (let i = 0; i < 25; i++) for (let j = 0; j < 25; j++) {
        const r = g.previewMerge(i, j);
        if (!r) continue;
        if (skill === 'casual' && r.kind === 'prism' && g.rng() < 0.5) continue;
        const sc = r.tier + (r.kind === 'prism' ? 3 : r.kind === 'fusion' ? 0.5 : 0);
        if (sc > bt) { bt = sc; best = [i, j]; }
      }
      if (best) g.drop(best[0], best[1]);
      else if (g.canSummon()) g.summon();
      if (g.canSummon() && g.grid.filter(Boolean).length < 23) g.summon();
    }
  }
  return { wave: g.wave, min: +(g.realTime / 60).toFixed(1), kills: g.stats.kills, maxTier: g.stats.maxTier, shards: g.shardsEarned() };
}

const metas = {
  fresh: {},
  mid: { atk: 4, gold: 2, second: 2, core: 2, discount: 2 },
  maxed: { atk: 10, gold: 5, second: 5, core: 5, discount: 5, headstart: 3 },
};
const res = {};
for (const [name, meta] of Object.entries(metas)) for (const skill of ['casual', 'good']) {
  const runs = [];
  for (let s = 1; s <= 8; s++) runs.push(play(meta, s * 7919, skill));
  const avg = k => +(runs.reduce((a, r) => a + r[k], 0) / runs.length).toFixed(1);
  res[`${name}/${skill}`] = { wave: avg('wave'), minutes: avg('min'), shards: avg('shards'), maxTier: avg('maxTier'), waves: runs.map(r => r.wave).join(',') };
}
console.table(res);
writeFileSync('tests/balance-report.json', JSON.stringify(res, null, 2));
