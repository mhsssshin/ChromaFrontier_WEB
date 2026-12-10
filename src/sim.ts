// Pure game simulation (no DOM). Renderer/audio read state and drain `events`.
import {
  Col, PRIMARY, SECONDARY, TOWER, TIER_DMG, TIER_RATE, TIER_RANGE, ENEMY, EnemyKind, CARDS,
  mergeResult, MergeResult, isPrimary, isSecondary, MAX_TIER,
} from './data';

export const COLS = 5, ROWS = 5;
export const WORLD_W = 7, WORLD_H = 7.35;
/** Enemy path: up the left side, across the top, down the right side into the core. */
export const PATH: [number, number][] = [[0.5, 7.35], [0.5, 0.5], [6.5, 0.5], [6.5, 6.75]];
const SEG: { ax: number; ay: number; bx: number; by: number; len: number; s0: number }[] = [];
let L = 0;
for (let i = 0; i < PATH.length - 1; i++) {
  const [ax, ay] = PATH[i], [bx, by] = PATH[i + 1];
  const len = Math.hypot(bx - ax, by - ay);
  SEG.push({ ax, ay, bx, by, len, s0: L });
  L += len;
}
export const PATH_LEN = L;
export function pathPos(s: number): [number, number] {
  if (s <= 0) return [PATH[0][0], PATH[0][1] - s * 0 + 0]; // waiting at the portal
  for (const g of SEG) {
    if (s <= g.s0 + g.len) {
      const t = (s - g.s0) / g.len;
      return [g.ax + (g.bx - g.ax) * t, g.ay + (g.by - g.ay) * t];
    }
  }
  const last = PATH[PATH.length - 1];
  return [last[0], last[1]];
}
export function cellCenter(idx: number): [number, number] {
  const c = idx % COLS, r = Math.floor(idx / COLS);
  return [1 + c + 0.5, 1 + r + 0.5];
}

export interface Unit { id: number; col: Col; tier: number; cd: number; born: number; flash: number; kick: number; aim: number }
export interface Enemy {
  id: number; kind: EnemyKind; hp: number; maxHp: number; s: number; x: number; y: number;
  speed: number; armor: number; core: number; gold: number; flying: boolean; boss: boolean; size: number;
  slowT: number; slowAmt: number; stunT: number; poisonT: number; poisonDps: number; shredT: number; shred: number;
  pullT: number; tint: Col | null; tintAmt: number; hitT: number; acc: number; accT: number; accCol: Col; accCrit: boolean;
  alive: boolean; phase: number;
}
export interface Proj { x: number; y: number; tx: number; ty: number; target: number; speed: number; dmg: number; radius: number; col: Col; alive: boolean }
export interface Pool { x: number; y: number; r: number; t: number; t0: number; dps: number; col: 'G' | 'P'; shred: number; pull: number }
export type Ev =
  | { t: 'merge'; idx: number; col: Col; tier: number; kind: string }
  | { t: 'move'; idx: number }
  | { t: 'summon'; idx: number; col: Col }
  | { t: 'invalid'; idx: number }
  | { t: 'shoot'; idx: number; col: Col }
  | { t: 'boom'; x: number; y: number; r: number; col: Col }
  | { t: 'beam'; x1: number; y1: number; x2: number; y2: number; w: number }
  | { t: 'chain'; pts: [number, number][]; col: Col }
  | { t: 'pool'; x: number; y: number; r: number; col: 'G' | 'P' }
  | { t: 'laser'; pts: [number, number][]; idx: number }
  | { t: 'execute'; x: number; y: number; boss: boolean }
  | { t: 'dmg'; x: number; y: number; v: number; col: Col; crit: boolean }
  | { t: 'kill'; x: number; y: number; col: Col; kind: EnemyKind; gold: number }
  | { t: 'bosskill'; x: number; y: number }
  | { t: 'core'; dmg: number }
  | { t: 'wave'; n: number; boss: boolean }
  | { t: 'waveclear'; n: number; bonus: number }
  | { t: 'bossspawn' }
  | { t: 'over' }
  | { t: 'revive' }
  | { t: 'gold'; v: number };

export interface Meta { [k: string]: number }
export type Rng = () => number;

export class Game {
  rng: Rng;
  meta: Meta;
  grid: (Unit | null)[] = new Array(COLS * ROWS).fill(null);
  enemies: Enemy[] = [];
  projs: Proj[] = [];
  pools: Pool[] = [];
  events: Ev[] = [];
  gold = 0;
  coreMax = 20;
  coreHp = 20;
  wave = 0;
  phase: 'spawn' | 'clear' | 'break' = 'break';
  phaseT = 0;
  breakDur = 5;
  queue: EnemyKind[] = [];
  spawnT = 0;
  spawnInt = 1;
  speed = 1;
  hitStop = 0;
  time = 0;          // simulated seconds
  realTime = 0;      // unscaled seconds of active play
  cards: Record<string, number> = {};
  summons = 0;
  jokersBought = 0;
  over = false;
  revived = false;
  pendingSkill = false;
  bossAlive = false;
  stats = { kills: 0, merges: 0, fusions: 0, prisms: 0, bosses: 0, summons: 0, maxTier: 1, leaks: 0 };
  private nid = 1;
  hasteAura: number[] = new Array(COLS * ROWS).fill(0);

  constructor(meta: Meta = {}, rng: Rng = Math.random) {
    this.meta = meta;
    this.rng = rng;
    this.coreMax = 20 + 4 * (meta.core || 0);
    this.coreHp = this.coreMax;
    this.gold = 60 + 25 * (meta.gold || 0);
    // The instant-start hook: two Red towers ready to merge in the middle row.
    this.place(11, 'R', 1);
    this.place(13, 'R', 1);
    for (let i = 0; i < (meta.headstart || 0); i++) {
      const idx = this.randomEmpty();
      if (idx >= 0) this.place(idx, PRIMARY[Math.floor(this.rng() * 3)], 1);
    }
    this.phase = 'break';
    this.phaseT = 2.0; // first wave starts 2s after boot
  }

  // ---------------- derived modifiers ----------------
  lvl(id: string) { return this.cards[id] || 0; }
  dmgMul(col: Col) {
    let m = 1 + 0.08 * (this.meta.atk || 0);
    if (col === 'R') m *= 1 + 0.3 * this.lvl('redfury');
    if (col === 'B') m *= 1 + 0.3 * this.lvl('lance');
    if (col === 'Y') m *= 1 + 0.3 * this.lvl('storm');
    if (col === 'O') m *= 1 + 0.25 * this.lvl('magma');
    if (col === 'G') m *= 1 + 0.3 * this.lvl('corrode');
    if (col === 'W') m *= 1 + 0.4 * this.lvl('prismlight');
    return m;
  }
  summonCost() {
    const disc = (1 - 0.04 * (this.meta.discount || 0)) * (1 - 0.12 * this.lvl('bulk'));
    return Math.max(5, Math.round((20 + 6 * this.summons) * disc));
  }
  jokerCost() { return 180 + 120 * this.jokersBought; }
  secondChance() { return 0.04 + 0.04 * (this.meta.second || 0) + 0.08 * this.lvl('lucky'); }
  unitRange(u: Unit) {
    const base = TOWER[u.col].range + TIER_RANGE * (u.tier - 1);
    return base * (1 + 0.12 * this.lvl('scope'));
  }
  unitDmg(u: Unit) { return TOWER[u.col].dmg * Math.pow(TIER_DMG, u.tier - 1) * this.dmgMul(u.col); }
  unitInterval(u: Unit, idx: number) {
    let iv = TOWER[u.col].interval * Math.pow(TIER_RATE, u.tier - 1);
    if (u.col === 'W') iv *= Math.pow(0.88, this.lvl('prismlight'));
    return iv / (1 + 0.12 * this.lvl('haste') + this.hasteAura[idx]);
  }
  isBossWave(n = this.wave) { return n > 0 && n % 5 === 0; }

  // ---------------- grid ops ----------------
  place(idx: number, col: Col, tier: number): Unit {
    const u: Unit = { id: this.nid++, col, tier, cd: 0.3 + this.rng() * 0.3, born: this.time, flash: 0, kick: 0, aim: -Math.PI / 2 };
    this.grid[idx] = u;
    if (tier > this.stats.maxTier) this.stats.maxTier = tier;
    this.recalcAura();
    return u;
  }
  randomEmpty(): number {
    const e: number[] = [];
    this.grid.forEach((u, i) => { if (!u) e.push(i); });
    if (!e.length) return -1;
    return e[Math.floor(this.rng() * e.length)];
  }
  canSummon() { return !this.over && this.gold >= this.summonCost() && this.randomEmpty() >= 0; }
  summon(): number {
    if (!this.canSummon()) return -1;
    this.gold -= this.summonCost();
    this.summons++;
    this.stats.summons++;
    const idx = this.randomEmpty();
    let col: Col = PRIMARY[Math.floor(this.rng() * 3)];
    if (this.rng() < this.secondChance()) col = SECONDARY[Math.floor(this.rng() * 3)];
    const tier = this.rng() < 0.1 * this.lvl('doubletap') ? 2 : 1;
    this.place(idx, col, tier);
    this.events.push({ t: 'summon', idx, col });
    return idx;
  }
  addJoker(): number {
    const idx = this.randomEmpty();
    if (idx < 0) return -1;
    this.place(idx, 'J', 1);
    this.events.push({ t: 'summon', idx, col: 'J' });
    return idx;
  }
  buyJoker(): number {
    if (this.gold < this.jokerCost() || this.randomEmpty() < 0) return -1;
    this.gold -= this.jokerCost();
    this.jokersBought++;
    return this.addJoker();
  }
  previewMerge(from: number, to: number): MergeResult {
    const a = this.grid[from], b = this.grid[to];
    if (!a || !b || from === to) return null;
    return mergeResult(a.col, a.tier, b.col, b.tier);
  }
  /** Drag `from` onto `to`. Returns 'merge' | 'move' | 'swap' | 'none'. */
  drop(from: number, to: number): string {
    if (from === to || from < 0 || to < 0) return 'none';
    const a = this.grid[from], b = this.grid[to];
    if (!a) return 'none';
    if (!b) {
      this.grid[to] = a; this.grid[from] = null; this.recalcAura();
      this.events.push({ t: 'move', idx: to });
      return 'move';
    }
    const r = mergeResult(a.col, a.tier, b.col, b.tier);
    if (r) {
      this.grid[from] = null;
      const u = this.place(to, r.col, r.tier);
      u.flash = 1;
      this.stats.merges++;
      if (r.kind === 'fusion') {
        this.stats.fusions++;
        const ref = 8 * this.lvl('refund') * r.tier;
        if (ref > 0) { this.gold += ref; this.events.push({ t: 'gold', v: ref }); }
      }
      if (r.kind === 'prism') this.stats.prisms++;
      this.events.push({ t: 'merge', idx: to, col: r.col, tier: r.tier, kind: r.kind });
      this.hitStop = Math.max(this.hitStop, r.kind === 'prism' ? 0.12 : 0.05);
      return 'merge';
    }
    // swap positions
    this.grid[to] = a; this.grid[from] = b; this.recalcAura();
    this.events.push({ t: 'move', idx: to });
    return 'swap';
  }
  recalcAura() {
    this.hasteAura.fill(0);
    for (let i = 0; i < this.grid.length; i++) {
      const u = this.grid[i];
      if (!u || u.col !== 'W') continue;
      const c = i % COLS, r = Math.floor(i / COLS);
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= COLS || rr >= ROWS) continue;
        const j = rr * COLS + cc;
        this.hasteAura[j] = Math.max(this.hasteAura[j], 0.25 + 0.05 * u.tier);
      }
    }
  }

  // ---------------- waves ----------------
  hpBase(n: number) {
    let h = 16 * Math.pow(1.16, n - 1) * (1 + 0.035 * (n - 1));
    if (n > 25) h *= Math.pow(1.05, n - 25);
    return h;
  }
  startWave() {
    this.wave++;
    const n = this.wave;
    const boss = this.isBossWave(n);
    const q: EnemyKind[] = [];
    if (boss) {
      const esc = 5 + Math.floor(n / 5);
      for (let i = 0; i < esc; i++) q.push(i % 2 ? 'dart' : 'blot');
      q.splice(2, 0, 'king');
      if (n >= 15) q.splice(4, 0, 'brick', 'shell');
    } else {
      const count = Math.min(34, 10 + Math.floor(n * 0.9));
      const w: [EnemyKind, number][] = [['blot', 5]];
      if (n >= 2) w.push(['dart', 2 + n * 0.05]);
      if (n >= 3) w.push(['brick', 1.2 + n * 0.04]);
      if (n >= 4) w.push(['wisp', 1.3]);
      if (n >= 6) w.push(['shell', 1.4 + n * 0.04]);
      const tot = w.reduce((a, b) => a + b[1], 0);
      for (let i = 0; i < count; i++) {
        let r = this.rng() * tot;
        for (const [k, wt] of w) { r -= wt; if (r <= 0) { q.push(k); break; } }
        if (q.length <= i) q.push('blot');
      }
    }
    this.queue = q;
    this.spawnInt = Math.max(0.42, Math.min(1.0, 15 / q.length));
    this.spawnT = 0;
    this.phase = 'spawn';
    this.events.push({ t: 'wave', n, boss });
  }
  spawn(kind: EnemyKind) {
    const d = ENEMY[kind];
    const hp = Math.round(this.hpBase(this.wave) * d.hp);
    const e: Enemy = {
      id: this.nid++, kind, hp, maxHp: hp, s: -0.2, x: PATH[0][0], y: PATH[0][1],
      speed: d.speed * (1 + Math.min(0.35, this.wave * 0.007)), armor: d.armor, core: d.core,
      gold: d.gold + Math.floor(this.wave / 6), flying: !!d.flying, boss: !!d.boss, size: d.size,
      slowT: 0, slowAmt: 0, stunT: 0, poisonT: 0, poisonDps: 0, shredT: 0, shred: 0, pullT: 0,
      tint: null, tintAmt: 0, hitT: 0, acc: 0, accT: 0, accCol: 'R', accCrit: false, alive: true, phase: this.rng() * 6,
    };
    if (e.boss) { this.bossAlive = true; this.events.push({ t: 'bossspawn' }); }
    this.enemies.push(e);
  }
  skipBreak() { if (this.phase === 'break' && !this.pendingSkill && !this.over) this.phaseT = 0; }

  // ---------------- combat ----------------
  damage(e: Enemy, amt: number, col: Col, critable = true) {
    if (!e.alive) return;
    let crit = false;
    if (critable && this.lvl('crit') && this.rng() < 0.1 * this.lvl('crit')) { amt *= 2.5; crit = true; }
    const shred = e.shredT > 0 ? e.shred : 0;
    amt *= (1 - e.armor * (1 - Math.min(1, shred * 2))) * (1 + shred * 0.6);
    e.hp -= amt;
    e.hitT = 0.12;
    if (col !== 'J') {
      if (e.tint !== col) { e.tint = col; e.tintAmt = Math.max(0.35, e.tintAmt * 0.6); }
      e.tintAmt = Math.min(1, e.tintAmt + 0.22);
    }
    e.acc += amt; e.accCol = col; e.accCrit = e.accCrit || crit;
    if (e.hp <= 0) this.kill(e);
  }
  kill(e: Enemy) {
    if (!e.alive) return;
    e.alive = false;
    this.flushDmg(e);
    const g = Math.max(1, Math.round(e.gold * (1 + 0.2 * this.lvl('bounty'))));
    this.gold += g;
    this.stats.kills++;
    this.events.push({ t: 'kill', x: e.x, y: e.y, col: e.tint || 'W', kind: e.kind, gold: g });
    if (e.boss) {
      this.stats.bosses++;
      this.bossAlive = this.enemies.some(o => o.alive && o.boss);
      this.events.push({ t: 'bosskill', x: e.x, y: e.y });
      this.hitStop = Math.max(this.hitStop, 0.25);
    }
    if (e.poisonT > 0) {
      // acid spreads to nearby enemies
      const near = this.enemies.filter(o => o.alive && o !== e && Math.hypot(o.x - e.x, o.y - e.y) < 1.5)
        .sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y)).slice(0, 2);
      for (const o of near) { o.poisonT = Math.max(o.poisonT, 2); o.poisonDps = Math.max(o.poisonDps, e.poisonDps); }
    }
  }
  flushDmg(e: Enemy) {
    if (e.acc >= 1) this.events.push({ t: 'dmg', x: e.x, y: e.y - e.size, v: Math.round(e.acc), col: e.accCol, crit: e.accCrit });
    e.acc = 0; e.accT = 0; e.accCrit = false;
  }
  inRange(x: number, y: number, r: number) {
    return this.enemies.filter(e => e.alive && e.s > 0 && Math.hypot(e.x - x, e.y - y) <= r + e.size * 0.5);
  }
  fire(u: Unit, idx: number): boolean {
    const [ux, uy] = cellCenter(idx);
    const rng = this.unitRange(u);
    const dmg = this.unitDmg(u);
    const col = u.col;
    if (col === 'J') return false;
    if (col === 'W') {
      const all = this.enemies.filter(e => e.alive && e.s > 0);
      if (!all.length) return false;
      for (const e of all) this.damage(e, dmg, 'W');
      this.events.push({ t: 'laser', pts: all.map(e => [e.x, e.y] as [number, number]), idx });
      return true;
    }
    const cand = this.inRange(ux, uy, rng);
    if (!cand.length) return false;
    let target = cand[0];
    if (col === 'K') { for (const e of cand) if (e.hp > target.hp) target = e; }
    else { for (const e of cand) if (e.s > target.s) target = e; }
    u.aim = Math.atan2(target.y - uy, target.x - ux);
    u.kick = 1;
    this.events.push({ t: 'shoot', idx, col });
    switch (col) {
      case 'R': {
        this.projs.push({ x: ux, y: uy - 0.2, tx: target.x, ty: target.y, target: target.id, speed: 9, dmg, radius: 1.0 * (1 + 0.25 * this.lvl('inferno')), col: 'R', alive: true });
        break;
      }
      case 'B': {
        const dx = Math.cos(u.aim), dy = Math.sin(u.aim);
        const len = rng + 0.8;
        const x2 = ux + dx * len, y2 = uy + dy * len;
        const slow = Math.min(0.75, 0.35 + 0.1 * this.lvl('riptide')), dur = 1.2 + 0.5 * this.lvl('riptide');
        for (const e of this.enemies) {
          if (!e.alive || e.s <= 0) continue;
          const t = Math.max(0, Math.min(1, ((e.x - ux) * dx + (e.y - uy) * dy) / len));
          const d = Math.hypot(e.x - (ux + dx * len * t), e.y - (uy + dy * len * t));
          if (d < 0.36 + e.size * 0.5) {
            this.damage(e, dmg, 'B');
            if (!e.boss || this.rng() < 0.5) { e.slowT = Math.max(e.slowT, dur); e.slowAmt = Math.max(e.slowAmt, e.boss ? slow * 0.5 : slow); }
          }
        }
        this.events.push({ t: 'beam', x1: ux, y1: uy, x2, y2, w: 0.2 + 0.03 * u.tier });
        break;
      }
      case 'Y':
      case 'O': {
        const jumps = col === 'Y' ? 4 + 2 * this.lvl('overcharge') : 4;
        const hit: Enemy[] = [target];
        let cur = target;
        while (hit.length < jumps) {
          let best: Enemy | null = null, bd = 1.9;
          for (const e of this.enemies) {
            if (!e.alive || e.s <= 0 || hit.includes(e)) continue;
            const d = Math.hypot(e.x - cur.x, e.y - cur.y);
            if (d < bd) { bd = d; best = e; }
          }
          if (!best) break;
          hit.push(best); cur = best;
        }
        const pts: [number, number][] = [[ux, uy - 0.25], ...hit.map(e => [e.x, e.y] as [number, number])];
        this.events.push({ t: 'chain', pts, col });
        hit.forEach((e, i) => {
          const m = Math.pow(0.88, i);
          if (col === 'O') {
            const r = 0.75;
            const stun = 0.3 + 0.2 * this.lvl('magma');
            for (const o of this.inRange(e.x, e.y, r)) {
              this.damage(o, dmg * m * (o === e ? 1 : 0.5), 'O', o === e);
              o.stunT = Math.max(o.stunT, o.boss ? stun * 0.3 : stun);
            }
            this.events.push({ t: 'boom', x: e.x, y: e.y, r, col: 'O' });
          } else this.damage(e, dmg * m, 'Y');
        });
        break;
      }
      case 'G': {
        const r = 0.95;
        this.pools.push({ x: target.x, y: target.y, r, t: 3, t0: 3, dps: dmg, col: 'G', shred: 0.25 + 0.1 * this.lvl('corrode'), pull: 0 });
        this.events.push({ t: 'pool', x: target.x, y: target.y, r, col: 'G' });
        break;
      }
      case 'P': {
        const r = 1.05 * (1 + 0.3 * this.lvl('horizon'));
        const t = 1.7 + 0.5 * this.lvl('horizon');
        this.pools.push({ x: target.x, y: target.y, r, t, t0: t, dps: dmg, col: 'P', shred: 0, pull: 1.3 });
        this.events.push({ t: 'pool', x: target.x, y: target.y, r, col: 'P' });
        break;
      }
      case 'K': {
        const th = 0.18 + 0.03 * u.tier + 0.05 * this.lvl('voidhunger');
        if (!target.boss && target.hp / target.maxHp <= th) {
          this.events.push({ t: 'execute', x: target.x, y: target.y, boss: false });
          target.tint = 'K'; target.tintAmt = 1;
          this.damage(target, target.hp + 1e9, 'K', false);
        } else {
          const extra = target.boss ? target.hp * (0.04 + 0.01 * u.tier) : 0;
          this.events.push({ t: 'execute', x: target.x, y: target.y, boss: target.boss });
          this.damage(target, dmg + extra, 'K');
        }
        break;
      }
    }
    return true;
  }

  // ---------------- main update ----------------
  update(dtReal: number) {
    if (this.over || this.pendingSkill) return;
    if (this.hitStop > 0) { this.hitStop -= dtReal; return; }
    this.realTime += dtReal;
    let dt = Math.min(dtReal, 0.1) * this.speed;
    while (dt > 1e-6) {
      const h = Math.min(dt, 1 / 30);
      this.step(h);
      dt -= h;
      if (this.over || this.pendingSkill) break;
    }
  }
  step(dt: number) {
    this.time += dt;
    // wave flow
    if (this.phase === 'break') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) this.startWave();
    } else if (this.phase === 'spawn') {
      this.spawnT -= dt;
      if (this.spawnT <= 0 && this.queue.length) {
        this.spawn(this.queue.shift()!);
        this.spawnT = this.spawnInt;
      }
      if (!this.queue.length) this.phase = 'clear';
    } else if (this.phase === 'clear') {
      if (!this.enemies.some(e => e.alive)) this.waveCleared();
    }
    // units
    for (let i = 0; i < this.grid.length; i++) {
      const u = this.grid[i];
      if (!u) continue;
      u.flash = Math.max(0, u.flash - dt * 2.5);
      u.kick = Math.max(0, u.kick - dt * 6);
      u.cd -= dt;
      if (u.cd <= 0) {
        if (this.fire(u, i)) u.cd = this.unitInterval(u, i);
        else u.cd = 0.1;
      }
    }
    // projectiles
    for (const p of this.projs) {
      if (!p.alive) continue;
      const t = this.enemies.find(e => e.id === p.target && e.alive);
      if (t) { p.tx = t.x; p.ty = t.y; }
      const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
      const mv = p.speed * dt;
      if (d <= mv) {
        p.alive = false;
        for (const e of this.inRange(p.tx, p.ty, p.radius)) this.damage(e, p.dmg * (t && e === t ? 1 : 0.75), p.col, true);
        this.events.push({ t: 'boom', x: p.tx, y: p.ty, r: p.radius, col: p.col });
      } else { p.x += dx / d * mv; p.y += dy / d * mv; }
    }
    this.projs = this.projs.filter(p => p.alive);
    // pools
    for (const pl of this.pools) {
      pl.t -= dt;
      for (const e of this.enemies) {
        if (!e.alive || e.s <= 0 || e.flying) continue;
        if (Math.hypot(e.x - pl.x, e.y - pl.y) > pl.r + e.size * 0.4) continue;
        this.damage(e, pl.dps * dt, pl.col, false);
        if (pl.col === 'G') {
          e.shredT = 1; e.shred = Math.max(e.shred, pl.shred);
          e.poisonT = Math.max(e.poisonT, 2); e.poisonDps = Math.max(e.poisonDps, pl.dps * 0.35);
        } else if (pl.pull) {
          e.pullT = 0.15;
          e.s = Math.max(0.05, e.s - pl.pull * (e.boss ? 0.25 : 1) * dt);
        }
      }
    }
    this.pools = this.pools.filter(p => p.t > 0);
    // enemies
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.phase += dt * (e.flying ? 5 : 8);
      e.hitT = Math.max(0, e.hitT - dt);
      e.tintAmt = Math.max(0, e.tintAmt - dt * 0.05);
      if (e.poisonT > 0) { e.poisonT -= dt; this.damage(e, e.poisonDps * dt, 'G', false); if (!e.alive) continue; }
      if (e.shredT > 0) e.shredT -= dt; else e.shred = 0;
      e.accT += dt;
      if (e.accT > 0.35) this.flushDmg(e);
      let v = e.speed;
      if (e.stunT > 0) { e.stunT -= dt; v = 0; }
      if (e.slowT > 0) { e.slowT -= dt; v *= 1 - e.slowAmt; } else e.slowAmt = 0;
      if (e.pullT > 0) { e.pullT -= dt; v *= 0.3; }
      e.s += v * dt;
      const [x, y] = pathPos(e.s);
      e.x = x; e.y = y;
      if (e.s >= PATH_LEN) {
        e.alive = false;
        this.coreHp -= e.core;
        this.stats.leaks++;
        if (e.boss) this.bossAlive = this.enemies.some(o => o.alive && o.boss);
        this.events.push({ t: 'core', dmg: e.core });
        if (this.coreHp <= 0) {
          this.coreHp = 0;
          this.over = true;
          this.events.push({ t: 'over' });
          return;
        }
      }
    }
    if (this.enemies.length > 80 || this.enemies.some(e => !e.alive)) this.enemies = this.enemies.filter(e => e.alive);
  }
  waveCleared() {
    const n = this.wave;
    let bonus = 12 + 3 * n;
    const intr = this.lvl('interest');
    if (intr) bonus += Math.min(Math.floor(this.gold * 0.06 * intr), 40 * intr);
    this.gold += bonus;
    this.events.push({ t: 'waveclear', n, bonus });
    this.phase = 'break';
    this.phaseT = this.isBossWave(n) ? 4 : this.breakDur;
    if (this.isBossWave(n)) this.pendingSkill = true;
  }

  // ---------------- skill cards ----------------
  offerCards(count = 3): string[] {
    const present = new Set(this.grid.filter(Boolean).map(u => u!.col));
    const pool = CARDS.filter(c => this.lvl(c.id) < c.max).map(c => {
      let w = [3, 2, 1][c.rarity];
      if (typeof c.icon === 'string' && c.icon.length === 1 && present.has(c.icon as Col)) w *= 2.5;
      return { id: c.id, w };
    });
    const out: string[] = [];
    while (out.length < count && pool.length) {
      const tot = pool.reduce((a, b) => a + b.w, 0);
      let r = this.rng() * tot;
      let k = 0;
      for (; k < pool.length; k++) { r -= pool[k].w; if (r <= 0) break; }
      k = Math.min(k, pool.length - 1);
      out.push(pool[k].id);
      pool.splice(k, 1);
    }
    return out;
  }
  takeCard(id: string) {
    this.cards[id] = (this.cards[id] || 0) + 1;
    if (id === 'fortify') { this.coreMax += 6; this.coreHp = Math.min(this.coreMax, this.coreHp + 6); }
  }
  resumeAfterSkill() { this.pendingSkill = false; }

  // ---------------- rewarded: revive ----------------
  revive() {
    if (this.revived) return false;
    this.revived = true;
    this.over = false;
    this.coreHp = Math.max(1, Math.ceil(this.coreMax * 0.5));
    let k = 0;
    for (const e of this.enemies) if (e.alive) { e.s = -0.3 - 0.35 * k++; e.stunT = 0.8; }
    this.events.push({ t: 'revive' });
    return true;
  }
  shardsEarned(mult = 1) {
    const base = this.wave * 3 + this.stats.bosses * 10 + Math.floor(this.stats.kills / 12);
    return Math.round(base * (1 + 0.12 * (this.meta.shard || 0)) * mult);
  }
  hasMergeAvailable(): [number, number] | null {
    for (let i = 0; i < this.grid.length; i++) for (let j = 0; j < this.grid.length; j++) {
      if (i !== j && this.previewMerge(i, j)) return [i, j];
    }
    return null;
  }
}

export function isTier(col: Col) { return isPrimary(col) || isSecondary(col); }
export { MAX_TIER };
