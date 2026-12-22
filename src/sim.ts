// Pure game simulation (no DOM). Renderer/audio read state and drain `events`.
import {
  Col, PRIMARY, SECONDARY, TOWER, TIER_DMG, TIER_RATE, TIER_RANGE, ENEMY, EnemyKind, CARDS,
  mergeResult, MergeResult, isPrimary, isSecondary, MAX_TIER, Aff, AFFS, COMPLEMENT, WEAK_MUL, RESIST_MUL,
  MapDef, MAPS, BOSS_CYCLE, DailyMod, SUPPORTS, isSupport, isAttacker, ELEM, Elem, SUPPORT, UNLOCK_COSTS, UNLOCK_BONUS,
  BP_STEP, BP_MAX, isHidden, HIDDEN_SUMMON, HIDDEN_MARKET, HIDDEN_COLS,
} from './data';

/** v1.6: a regular wave ends after 60 s (a boss wave after 78 s) — the next one starts on top of it */
/** v1.7: waves that pay +1 gold per kill (fast first minute) */
export const EARLY_GOLD_WAVES = 2;
/** v1.7 Early Call bonus range (gold) */
export const EARLY_CALL_MIN = 3;
export const EARLY_CALL_MAX = 5;
export const WAVE_LIMIT = 60, BOSS_WAVE_LIMIT = 78;
/** v1.8 merge roulette: the first merges of a run spin an inline roulette over the tile (merge 1 always wins ★+1) */
export const ROULETTE_MERGES = 3;
/** v1.8 roulette win chance on merges 2..ROULETTE_MERGES (or the Lucky Merge chance, if higher) */
export const EARLY_LUCKY = 0.3;
/** v1.8 share of roulette wins (not the first merge) that turn the merged tower into a random hidden tower instead of ★+1 */
export const HIDDEN_JACKPOT = 0.15;
/** v1.8 merge combo: merges less than 5 s apart chain up; every chained merge gives 3 s of +15% attack speed */
export const COMBO_WINDOW = 5, COMBO_BUFF_T = 3, COMBO_BUFF = 0.15;
/** v1.8 continue: up to 2 revives a run, each followed by 4 s of +60% attack speed (counterattack) */
export const MAX_REVIVES = 2, COUNTER_T = 4, COUNTER_HASTE = 0.6;
/** v1.8 boss last hit: 0.2 s hit stop, then 0.6 s (real time) at 35% speed */
export const BOSS_HITSTOP = 0.2, BOSS_SLOWMO_T = 0.6, BOSS_SLOWMO = 0.35;
/** v1.6: alive-enemy cap; spawns wait while the board is this full (keeps 60 fps when waves stack) */
export const MAX_ALIVE = 90;
/** v1.6 Purple: total distance one foe can be pulled back over its life (bosses far less) */
export const PULL_CAP = 1.6, PULL_CAP_BOSS = 0.5;

export const COLS = 5, ROWS = 5;
export const WORLD_W = 7, WORLD_H = 7.35;
interface Seg { ax: number; ay: number; bx: number; by: number; len: number; s0: number }
export interface PathInfo { pts: [number, number][]; segs: Seg[]; len: number }
export function buildPath(pts: [number, number][]): PathInfo {
  const segs: Seg[] = [];
  let L = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    segs.push({ ax, ay, bx, by, len, s0: L });
    L += len;
  }
  return { pts, segs, len: L };
}
export function posOn(p: PathInfo, s: number): [number, number] {
  if (s <= 0) return [p.pts[0][0], p.pts[0][1]]; // waiting at the portal
  for (const g of p.segs) {
    if (s <= g.s0 + g.len) {
      const t = (s - g.s0) / g.len;
      return [g.ax + (g.bx - g.ax) * t, g.ay + (g.by - g.ay) * t];
    }
  }
  const last = p.pts[p.pts.length - 1];
  return [last[0], last[1]];
}
/** Classic single path (map "ring"), kept for compatibility. */
export const PATH: [number, number][] = MAPS[0].paths[0];
export function cellCenter(idx: number): [number, number] {
  const c = idx % COLS, r = Math.floor(idx / COLS);
  return [1 + c + 0.5, 1 + r + 0.5];
}

export interface Unit { id: number; col: Col; tier: number; cd: number; born: number; flash: number; kick: number; aim: number; /** v1.6 Nova: waves survived */ waves?: number }
export interface Enemy {
  id: number; kind: EnemyKind; hp: number; maxHp: number; s: number; x: number; y: number;
  speed: number; armor: number; core: number; gold: number; flying: boolean; boss: boolean; size: number;
  slowT: number; slowAmt: number; stunT: number; poisonT: number; poisonDps: number; shredT: number; shred: number;
  pullT: number; tint: Col | null; tintAmt: number; hitT: number; acc: number; accT: number; accCol: Col; accCrit: boolean;
  alive: boolean; phase: number;
  /** path index on multi-path maps */
  pi: number;
  /** color affinity crest (resists own color, weak to its complement) */
  aff: Aff | null;
  shield: number; shieldMax: number;
  burnT: number; burnDps: number;
  /** boss phase counter */
  bph: number;
  accFx: 0 | 1 | 2; shownWeak: boolean; shownResist: boolean; lastWeak: boolean;
  /** v1.6: distance already pulled back by Purple (capped), the step it was last pulled in */
  pulled: number; pullStep: number;
  /** v1.6 hidden towers: Hexer hex (extra damage taken), Midas mark (extra gold on death) */
  hexT: number; hexAmt: number; midasT: number; midasG: number;
}
export interface Spawn { kind: EnemyKind; aff: Aff | null; pi: number }
export interface RunOpts { map?: string; mods?: DailyMod[]; daily?: boolean; tideAff?: Aff; /** v1.6 hidden-tower deck */ hidden?: Col[] }
export interface Proj { x: number; y: number; tx: number; ty: number; target: number; speed: number; dmg: number; radius: number; col: Col; alive: boolean; tint?: number }
/** v1.3 Iron Grid */
export interface MarketItem { col: Col; tier: number; rare: boolean }
export interface RelayFx { el: Elem; p: number }
export interface Conduit { a: number; b: number; col: Col }
export interface Pool { x: number; y: number; r: number; t: number; t0: number; dps: number; col: 'G' | 'P'; shred: number; pull: number }
export type Ev =
  | { t: 'merge'; idx: number; col: Col; tier: number; kind: string; /** v1.8 inline roulette over the tile, with its outcome */ spin?: Spin }
  | { t: 'jackpot'; idx: number; col: Col; tier: number }
  | { t: 'mcombo'; idx: number; n: number }
  | { t: 'newcol'; idx: number; col: Col }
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
  | { t: 'dmg'; x: number; y: number; v: number; col: Col; crit: boolean; fx: 0 | 1 | 2; label: boolean }
  | { t: 'shieldbreak'; x: number; y: number }
  | { t: 'bossphase'; x: number; y: number; kind: 'summon' | 'shift' | 'shield'; col?: Col }
  | { t: 'split'; x: number; y: number }
  | { t: 'kill'; x: number; y: number; col: Col; kind: EnemyKind; gold: number }
  | { t: 'bosskill'; x: number; y: number }
  | { t: 'core'; dmg: number; guarded?: boolean }
  | { t: 'wave'; n: number; boss: boolean }
  | { t: 'waveclear'; n: number; bonus: number }
  | { t: 'bossspawn' }
  | { t: 'over' }
  | { t: 'revive' }
  | { t: 'gold'; v: number }
  | { t: 'earlycall'; v: number }
  | { t: 'timeout'; n: number }
  | { t: 'lucky'; idx: number; tier: number }
  | { t: 'unlock'; idx: number }
  | { t: 'mint'; idx: number; v: number }
  | { t: 'reroll' }
  | { t: 'buy'; idx: number; col: Col };

export interface Meta { [k: string]: number }
export type Spin = 'star' | 'hidden' | 'none';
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
  breakDur = 6;
  /** v1.6: seconds since the current wave started (game time) and the hidden-tower deck of this run */
  waveT = 0;
  hidden: Col[] = [];
  /** a boss wave ran out of time: its skill pick comes with the next wave clear */
  owedSkill = false;
  timeouts = 0;
  private stepN = 0;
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
  /** v1.8: revives used this run (max MAX_REVIVES) and the counterattack haste left after the last one */
  revivesUsed = 0;
  counterT = 0;
  /** v1.8 merge combo (game time of the last merge, chain length, haste left) and the boss-kill slow motion (real s) */
  lastMergeT = -99;
  comboN = 0;
  comboBuffT = 0;
  slowMoT = 0;
  /** v1.8: colors made this run (the first secondary / prism of each color gets a spotlight) */
  seenCols = new Set<Col>();
  /** v1.8: the one free skill pick after wave 3 for players without the Starter upgrade */
  firstCardGiven = false;
  pendingSkill = false;
  bossAlive = false;
  stats = {
    kills: 0, merges: 0, fusions: 0, prisms: 0, bosses: 0, summons: 0, maxTier: 1, leaks: 0, midasGold: 0, earlyCalls: 0, earlyGold: 0,
    weakKills: 0, whites: 0, blacks: 0, shields: 0, epics: 0, noLeakWave: 0,
    luckyMerges: 0, mintGold: 0, unlocks: 0, hiddenJackpots: 0, maxCombo: 0, revives: 0,
  };
  private nid = 1;
  hasteAura: number[] = new Array(COLS * ROWS).fill(0);
  map: MapDef;
  paths: PathInfo[];
  blocked: boolean[] = new Array(COLS * ROWS).fill(false);
  boost: boolean[] = new Array(COLS * ROWS).fill(false);
  mods: DailyMod[];
  daily: boolean;
  tideAff: Aff;
  /** the next wave, generated in advance so the break can preview it */
  next: Spawn[] = [];
  nextAff: Aff | null = null;
  waveAff: Aff | null = null;
  /** forced colors for the next summons (tutorial) */
  forced: Col[] = [];
  /** core damage taken per enemy type ("kind|aff") -> what killed you */
  coreDmgBy: Record<string, number> = {};
  leakedThisWave = false;
  chainCount = 0;
  pendingStarter = false;
  private splitAcc = 0;
  // ---- v1.3 Iron Grid ----
  /** outer prism tiles still locked this run */
  locked: boolean[] = new Array(COLS * ROWS).fill(false);
  /** tiles unlocked this run: mini prism, +15% damage */
  bonusTile: boolean[] = new Array(COLS * ROWS).fill(false);
  unlocks = 0;
  adUnlocks = 0;
  /** conduit cache (recomputed only when the board changes) */
  conduits: Conduit[] = [];
  tintMul: number[] = new Array(COLS * ROWS).fill(1);
  relay: (RelayFx[] | null)[] = new Array(COLS * ROWS).fill(null);
  mintAdj: number[] = new Array(COLS * ROWS).fill(0);
  conduitRecalcs = 0;
  /** tactical 3-slot market, refreshed every wave clear */
  market: (MarketItem | null)[] = [null, null, null];
  rerollsUsed = 0;
  marketBuys = 0;
  /** AUTO-WAVE off: from wave 3 the break waits for FIGHT WAVE */
  autoWave = true;
  prepPaused = false;
  /** v1.3.1 first-minute safety: the core is saved once during waves 1-2 (heal + 5 s shield) */
  coreGuardUsed = false;
  coreInvulnT = 0;
  private curTint = 1;

  constructor(meta: Meta = {}, rng: Rng = Math.random, opts: RunOpts = {}) {
    this.meta = meta;
    this.rng = rng;
    this.map = MAPS.find(m => m.id === opts.map) || MAPS[0];
    this.paths = this.map.paths.map(buildPath);
    for (const i of this.map.blocked) this.blocked[i] = true;
    for (const i of this.map.boost) this.boost[i] = true;
    for (const i of this.map.locked || []) if (!this.blocked[i]) this.locked[i] = true;
    this.mods = opts.mods || [];
    this.daily = !!opts.daily;
    this.tideAff = opts.tideAff || 'B';
    this.hidden = (opts.hidden || []).filter(isHidden).slice(0, 3);
    this.coreMax = 20 + 4 * (meta.core || 0);
    if (this.mod('glass')) this.coreMax = Math.ceil(this.coreMax / 2);
    this.coreHp = this.coreMax;
    this.gold = 60 + 25 * (meta.gold || 0) + (this.mod('rich') ? 80 : 0);
    // The instant-start hook: two Red towers ready to merge in the middle of the board.
    this.place(this.map.start[0], 'R', 1);
    this.place(this.map.start[1], 'R', 1);
    for (let i = 0; i < (meta.headstart || 0); i++) {
      const idx = this.randomEmpty();
      if (idx >= 0) this.place(idx, PRIMARY[Math.floor(this.rng() * 3)], 1);
    }
    this.phase = 'break';
    // v1.7: the first wave starts 1.2 s after boot (was 2 s) — the first minute has to move on mobile
    this.phaseT = 1.2;
    this.planWave(1);
    this.rollMarket();
    this.recomputeConduits();
  }
  mod(m: DailyMod) { return this.mods.includes(m); }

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
    return m * this.bpMul(col);
  }
  /** v1.3 blueprint level (1..10) of a tower / module, from meta `bp_<col>` */
  bpLv(col: Col) { return Math.max(1, Math.min(BP_MAX, this.meta['bp_' + col] || 1)); }
  bpMul(col: Col) { return col === 'J' ? 1 : 1 + BP_STEP * (this.bpLv(col) - 1); }
  luckyChance() { return 0.03 * (this.meta.luckyMerge || 0) + 0.05 * this.lvl('luckystar'); }
  fluxMul() { return 1 + 0.2 * this.lvl('flux'); }
  /** AMP attack-speed bonus, REL transfer power, MNT gold: per tier, with cards + blueprints */
  supportPower(col: Col, tier: number): number {
    if (!isSupport(col)) return 0;
    const base = SUPPORT[col as 'A' | 'L' | 'M'].tiers[Math.max(0, Math.min(4, tier - 1))];
    let m = this.fluxMul() * this.bpMul(col);
    if (col === 'L') m *= 1 + 0.3 * this.lvl('relayboost');
    return base * m;
  }
  summonCost() {
    const disc = (1 - 0.04 * (this.meta.discount || 0)) * (1 - 0.12 * this.lvl('bulk'));
    return Math.max(5, Math.round((20 + 6 * this.summons) * disc));
  }
  jokerCost() { return 180 + 120 * this.jokersBought; }
  secondChance() { return 0.04 + 0.04 * (this.meta.second || 0) + 0.08 * this.lvl('lucky') + (this.mod('lucky') ? 0.15 : 0); }
  unitRange(u: Unit, idx = -1) {
    const base = TOWER[u.col].range + TIER_RANGE * (u.tier - 1) + (idx >= 0 && this.boost[idx] ? 0.4 : 0);
    return base * (1 + 0.12 * this.lvl('scope'));
  }
  /** idx: grid cell (enables Prism-tile and Resonance bonuses) */
  unitDmg(u: Unit, idx = -1) {
    let d = TOWER[u.col].dmg * Math.pow(TIER_DMG, u.tier - 1) * this.dmgMul(u.col);
    if (idx >= 0) {
      if (this.boost[idx]) d *= 1.35;
      if (this.bonusTile[idx]) d *= 1 + UNLOCK_BONUS;
      const rs = this.lvl('resonance');
      if (rs) d *= 1 + 0.08 * rs * this.neighborColors(idx, u.col);
    }
    return d;
  }
  neighborColors(idx: number, col: Col) {
    const c = idx % COLS, r = Math.floor(idx / COLS);
    const seen = new Set<Col>();
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= COLS || rr >= ROWS) continue;
      const o = this.grid[rr * COLS + cc];
      if (o && o.col !== col && isAttacker(o.col)) seen.add(o.col);
    }
    return seen.size;
  }
  /** damage multiplier of a tower color against an affinity crest */
  affMul(col: Col, aff: Aff | null): number {
    if (!aff || col === 'W' || col === 'K' || col === 'J') return 1;
    if (col === aff) return this.lvl('adaptive') ? 1 : RESIST_MUL;
    if (COMPLEMENT[aff] === col) return WEAK_MUL + 0.5 * this.lvl('prismatic');
    return 1;
  }
  unitInterval(u: Unit, idx: number) {
    let iv = TOWER[u.col].interval * Math.pow(TIER_RATE, u.tier - 1);
    if (u.col === 'W') iv *= Math.pow(0.88, this.lvl('prismlight'));
    const buff = (this.comboBuffT > 0 ? COMBO_BUFF : 0) + (this.counterT > 0 ? COUNTER_HASTE : 0);
    return iv / (1 + 0.12 * this.lvl('haste') + this.hasteAura[idx] + buff);
  }
  isBossWave(n = this.wave) { return n > 0 && n % 5 === 0; }
  /** v1.2: the right-hand panel previews which boss is coming and when. */
  nextBossWave() { let n = Math.max(1, this.wave); while (n % 5 !== 0) n++; return n; }
  bossAt(n: number): EnemyKind | null { return n > 0 && n % 5 === 0 ? BOSS_CYCLE[(n / 5 - 1) % BOSS_CYCLE.length] : null; }
  /** foes still to come in this wave (queue + alive) */
  waveLeft() { return this.queue.length + this.enemies.filter(e => e.alive).length; }

  // ---------------- grid ops ----------------
  place(idx: number, col: Col, tier: number): Unit {
    const u: Unit = { id: this.nid++, col, tier, cd: 0.3 + this.rng() * 0.3, born: this.time, flash: 0, kick: 0, aim: -Math.PI / 2 };
    this.grid[idx] = u;
    if (tier > this.stats.maxTier && !isSupport(col)) this.stats.maxTier = tier;
    this.recomputeConduits();
    return u;
  }
  /** a cell a tower can stand on right now */
  open(i: number) { return i >= 0 && i < this.grid.length && !this.blocked[i] && !this.locked[i]; }
  randomEmpty(): number {
    const e: number[] = [];
    this.grid.forEach((u, i) => { if (!u && this.open(i)) e.push(i); });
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
    let tier = this.rng() < 0.1 * this.lvl('doubletap') ? 2 : 1;
    // v1.6: one of the run's hidden towers now and then (no rng draw without a deck: daily seeds stay the same)
    if (this.hidden.length && this.rng() < HIDDEN_SUMMON) { col = this.hidden[Math.floor(this.rng() * this.hidden.length)]; tier = 1; }
    if (this.forced.length) { col = this.forced.shift()!; tier = 1; }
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
  /** v1.3 rewarded Supply Drop: a primary tower at the board's average tier (max ★4), or a Prism Joker */
  supplyDrop(): number {
    const idx = this.randomEmpty();
    if (idx < 0) return -1;
    if (this.rng() < 0.35) return this.addJoker();
    const us = this.grid.filter(u => u && isAttacker(u.col)) as Unit[];
    const avg = us.length ? Math.round(us.reduce((a, u) => a + u.tier, 0) / us.length) : 1;
    const col = PRIMARY[Math.floor(this.rng() * 3)];
    this.place(idx, col, Math.max(1, Math.min(4, avg)));
    this.events.push({ t: 'summon', idx, col });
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
    if (from === to || from < 0 || to < 0 || this.blocked[to] || this.locked[to]) return 'none';
    const a = this.grid[from], b = this.grid[to];
    if (!a) return 'none';
    if (!b) {
      this.grid[to] = a; this.grid[from] = null; this.recomputeConduits();
      this.events.push({ t: 'move', idx: to });
      return 'move';
    }
    const r = mergeResult(a.col, a.tier, b.col, b.tier);
    if (r) {
      this.grid[from] = null;
      // v1.3 Lucky Merge / v1.8 merge roulette: the first merges of a run spin a roulette over the tile.
      // Merge 1 always lands on ★+1, merges 2-3 win at EARLY_LUCKY (or the Lucky Merge chance if higher),
      // later merges keep the plain Lucky Merge chance. A win other than the first can hit the hidden jackpot:
      // the merged tower turns into a random hidden tower (any of the five, owned or not) at the same tier.
      let tier = r.tier, col = r.col, lucky = false, spin: Spin | undefined;
      const n = this.stats.merges;
      if (r.kind !== 'prism' && tier < MAX_TIER) {
        const lc = this.luckyChance();
        let win = false;
        if (n === 0) win = true;
        else {
          const p = n < ROULETTE_MERGES ? Math.max(lc, EARLY_LUCKY) : lc;
          win = p > 0 && this.rng() < p;
        }
        if (win && n > 0 && !isSupport(col) && this.rng() < HIDDEN_JACKPOT) {
          col = isHidden(col) ? col : HIDDEN_COLS[Math.floor(this.rng() * HIDDEN_COLS.length)];
          spin = 'hidden';
          if (isHidden(r.col)) { tier++; spin = 'star'; lucky = true; } // a hidden tower already: plain ★+1
        } else if (win) { tier++; lucky = true; spin = 'star'; }
        if (!spin && n < ROULETTE_MERGES) spin = 'none';
      }
      const u = this.place(to, col, tier);
      u.flash = 1;
      if (col === 'N') u.waves = r.col === 'N' ? Math.max(a.waves || 0, b.waves || 0) : 0;
      this.stats.merges++;
      if (r.kind === 'fusion') {
        this.stats.fusions++;
        const ref = 8 * this.lvl('refund') * r.tier;
        if (ref > 0) { this.gold += ref; this.events.push({ t: 'gold', v: ref }); }
      }
      if (r.kind === 'prism') this.stats.prisms++;
      if (r.col === 'W' && a.col !== 'W') this.stats.whites++;
      if (r.col === 'K' && a.col !== 'K') this.stats.blacks++;
      this.events.push({ t: 'merge', idx: to, col, tier, kind: r.kind, spin });
      if (lucky) { this.stats.luckyMerges++; this.events.push({ t: 'lucky', idx: to, tier }); }
      if (spin === 'hidden') { this.stats.hiddenJackpots++; this.events.push({ t: 'jackpot', idx: to, col, tier }); }
      // v1.8 first secondary / prism of each color this run: spotlight
      if ((r.kind === 'fusion' || r.kind === 'prism') && !this.seenCols.has(r.col)) { this.seenCols.add(r.col); this.events.push({ t: 'newcol', idx: to, col: r.col }); }
      // v1.8 merge combo: chained merges (< 5 s apart) -> x2, x3 ... and a short attack-speed buff
      this.comboN = this.time - this.lastMergeT <= COMBO_WINDOW ? this.comboN + 1 : 1;
      this.lastMergeT = this.time;
      if (this.comboN >= 2) {
        this.comboBuffT = COMBO_BUFF_T;
        this.stats.maxCombo = Math.max(this.stats.maxCombo, this.comboN);
        this.events.push({ t: 'mcombo', idx: to, n: this.comboN });
      }
      this.hitStop = Math.max(this.hitStop, r.kind === 'prism' || lucky ? 0.12 : 0.05);
      return 'merge';
    }
    // swap positions
    this.grid[to] = a; this.grid[from] = b; this.recomputeConduits();
    this.events.push({ t: 'move', idx: to });
    return 'swap';
  }
  /** kept for older callers: the White haste aura is part of the conduit pass now */
  recalcAura() { this.recomputeConduits(); }
  /** grid neighbors: 4-way (up/down/left/right) or 8-way */
  neighbors(i: number, eight = false): number[] {
    const c = i % COLS, r = Math.floor(i / COLS), out: number[] = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      if (!eight && dr && dc) continue;
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= COLS || rr >= ROWS) continue;
      out.push(rr * COLS + cc);
    }
    return out;
  }
  /**
   * v1.3 Iron Grid conduits. Called only when the board changes (place / merge / move / unlock / card),
   * never per frame. White keeps its 8-way haste aura; AMP adds attack speed and 2x tint speed to its
   * 4 neighbors (8 with Wide Amplifier); REL copies each adjacent attack tower's element onto the other
   * adjacent towers' attacks (1 hop, attack towers only: two RELs never feed each other, so no loops);
   * MNT counts adjacent ★3+ towers for its wave-end payout.
   */
  recomputeConduits() {
    this.conduitRecalcs++;
    const N = this.grid.length;
    this.hasteAura.fill(0); this.tintMul.fill(1); this.mintAdj.fill(0);
    this.relay = new Array(N).fill(null);
    this.conduits = [];
    const amp = new Array(N).fill(0);
    for (let i = 0; i < N; i++) {
      const u = this.grid[i];
      if (!u) continue;
      if (u.col === 'W') {
        for (const j of this.neighbors(i, true)) this.hasteAura[j] = Math.max(this.hasteAura[j], 0.25 + 0.05 * u.tier);
        continue;
      }
      if (!isSupport(u.col)) continue;
      const nb = this.neighbors(i, u.col === 'A' && this.lvl('ampwide') > 0)
        .filter(j => { const o = this.grid[j]; return !!o && isAttacker(o.col); });
      const pw = this.supportPower(u.col, u.tier);
      for (const j of nb) this.conduits.push({ a: i, b: j, col: u.col });
      if (u.col === 'A') {
        for (const j of nb) { amp[j] = Math.max(amp[j], pw); this.tintMul[j] = 2; }
      } else if (u.col === 'L') {
        for (const b of nb) {
          const tb = this.grid[b]!;
          if (tb.col === 'W') continue; // the map-wide laser does not take relayed effects
          for (const a of nb) {
            if (a === b) continue;
            const el = ELEM[this.grid[a]!.col];
            if (!el || ELEM[tb.col] === el) continue;
            const list = this.relay[b] || (this.relay[b] = []);
            const cur = list.find(x => x.el === el);
            if (cur) cur.p = Math.max(cur.p, pw); else list.push({ el, p: pw });
          }
        }
      } else if (u.col === 'M') {
        this.mintAdj[i] = nb.filter(j => this.grid[j]!.tier >= 3).length;
      }
    }
    for (let j = 0; j < N; j++) this.hasteAura[j] += amp[j];
  }

  // ---------------- v1.3 locked prism tiles ----------------
  lockedLeft() { return this.locked.filter(Boolean).length; }
  unlockCost() { return UNLOCK_COSTS[Math.min(this.unlocks, UNLOCK_COSTS.length - 1)]; }
  /** how: 'gold' pays unlockCost(); 'ad' / 'free' (rewarded or a card) costs nothing */
  unlockTile(idx: number, how: 'gold' | 'ad' | 'free' = 'gold'): boolean {
    if (idx < 0 || !this.locked[idx]) return false;
    if (how === 'gold') {
      const c = this.unlockCost();
      if (this.gold < c) return false;
      this.gold -= c;
    }
    if (how === 'ad') this.adUnlocks++;
    this.locked[idx] = false;
    this.bonusTile[idx] = true;
    this.unlocks++;
    this.stats.unlocks++;
    this.events.push({ t: 'unlock', idx });
    this.recomputeConduits();
    return true;
  }

  // ---------------- v1.3 tactical market ----------------
  freeRerolls() { return 1 + (this.meta.marketSlot ? 1 : 0); }
  freeRerollsLeft() { return Math.max(0, this.freeRerolls() - this.rerollsUsed); }
  marketRerollCost() { return 15 + this.wave * 3; }
  /** live price: follows the quick-summon cost so the market never undercuts the summon economy */
  marketCost(it: MarketItem): number {
    if (it.col === 'J') return Math.round(this.jokerCost() * 0.6);
    const kind = isPrimary(it.col) ? 1 : isSecondary(it.col) ? 1.8 : isSupport(it.col) ? 1.8 : isHidden(it.col) ? 2.2 : 1;
    const tier = [1, 2.1, 4.4, 9, 18][Math.max(0, Math.min(4, it.tier - 1))];
    return Math.round(this.summonCost() * kind * tier * (it.rare ? 1.1 : 1));
  }
  private marketPick(w: number): MarketItem {
    if (this.hidden.length && w >= 3 && this.rng() < HIDDEN_MARKET) return { col: this.hidden[Math.floor(this.rng() * this.hidden.length)], tier: 1, rare: false };
    const r = this.rng();
    if (r < (w >= 2 ? 0.26 : 0.14)) return { col: SUPPORTS[Math.floor(this.rng() * 3)], tier: 1, rare: false };
    const sec = w >= 5 && this.rng() < Math.min(0.4, 0.1 + 0.012 * w);
    const col = sec ? SECONDARY[Math.floor(this.rng() * 3)] : PRIMARY[Math.floor(this.rng() * 3)];
    return { col, tier: this.rng() < Math.min(0.45, 0.05 * w) ? 2 : 1, rare: false };
  }
  /** slot 3: something that merges / fuses with the current board right away, or a Prism Joker */
  private marketRare(w: number): MarketItem {
    const r = this.rng();
    if (r < 0.2) return { col: 'J', tier: 1, rare: true };
    const units = this.grid.filter(u => u && u.col !== 'J' && u.tier < MAX_TIER && !isUltimate2(u.col)) as Unit[];
    if (units.length && r < 0.88) {
      const u = units[Math.floor(this.rng() * units.length)];
      if (isSupport(u.col) || this.rng() < 0.5) return { col: u.col, tier: u.tier, rare: true };
      if (isPrimary(u.col)) { const o = PRIMARY.filter(c => c !== u.col); return { col: o[Math.floor(this.rng() * 2)], tier: u.tier, rare: true }; }
      // secondary + its complementary primary = White
      const parts: Record<string, Col> = { O: 'B', G: 'R', P: 'Y' };
      return { col: parts[u.col] || 'R', tier: u.tier, rare: true };
    }
    return { col: SECONDARY[Math.floor(this.rng() * 3)], tier: Math.min(3, 1 + Math.floor(w / 10)), rare: true };
  }
  rollMarket() {
    const w = this.wave + 1; // the wave being prepared
    this.market = [this.marketPick(w), this.marketPick(w), this.marketRare(w)];
  }
  /** mode: 'free' (per-wave free reroll), 'gold' or 'ad' (rewarded) */
  rerollMarket(mode: 'free' | 'gold' | 'ad'): boolean {
    if (this.over) return false;
    if (mode === 'free') { if (this.freeRerollsLeft() <= 0) return false; this.rerollsUsed++; }
    else if (mode === 'gold') { const c = this.marketRerollCost(); if (this.gold < c) return false; this.gold -= c; }
    this.rollMarket();
    this.events.push({ t: 'reroll' });
    return true;
  }
  canBuy(i: number) { const it = this.market[i]; return !!it && !this.over && this.gold >= this.marketCost(it) && this.randomEmpty() >= 0; }
  /** buy slot i onto cell `at` (or a random free cell); returns the cell or -1 */
  buyMarketSlot(i: number, at = -1): number {
    const it = this.market[i];
    if (!it || this.over) return -1;
    const cost = this.marketCost(it);
    if (this.gold < cost) return -1;
    const idx = at >= 0 && !this.grid[at] && this.open(at) ? at : this.randomEmpty();
    if (idx < 0) return -1;
    this.gold -= cost;
    this.summons++; // market buys raise the summon price like a quick summon does
    this.marketBuys++;
    this.market[i] = null;
    this.place(idx, it.col, it.tier);
    this.events.push({ t: 'buy', idx, col: it.col });
    return idx;
  }
  setAutoWave(on: boolean) {
    this.autoWave = on;
    if (on && this.prepPaused) { this.prepPaused = false; this.phaseT = Math.min(Math.max(this.phaseT, 0), this.breakDur); }
  }

  // ---------------- waves ----------------
  hpBase(n: number) {
    let h = 16 * Math.pow(1.16, n - 1) * (1 + 0.035 * (n - 1));
    // the real pressure starts around waves 8-12
    if (n > 7) h *= Math.pow(1.03, n - 7);
    if (n > 25) h *= Math.pow(1.05, n - 25);
    // v1.8 12-minute pacing: waves 19-32 grow 8% a wave slower (a longer mid game with room for a comeback after
    // a revive), then a steep wall from wave 33 keeps good players dying in waves 20-40 (npm run balance)
    h *= Math.pow(0.92, Math.max(0, Math.min(n, 32) - 18));
    if (n > 32) h *= Math.pow(1.2, n - 32);
    return h * this.map.hp * (this.mod('frenzy') ? 0.8 : 1);
  }
  pickPath(): number {
    const sp = this.map.split;
    if (sp.length === 1) return 0;
    // deterministic interleave by share (no rng: keeps both lanes busy)
    this.splitAcc += sp[1];
    if (this.splitAcc >= 1) { this.splitAcc -= 1; return 1; }
    return 0;
  }
  /** Generate wave n in advance (the break shows it in the tray). */
  planWave(n: number) {
    const boss = this.isBossWave(n);
    const q: Spawn[] = [];
    // wave affinity: from wave 3, never the same color twice in a row
    let aff: Aff | null = null, frac = 0, aff2: Aff | null = null;
    if (n >= 3) {
      if (this.mod('tide')) aff = this.tideAff;
      else { const opts = AFFS.filter(a => a !== this.nextAff); aff = opts[Math.floor(this.rng() * opts.length)]; }
      frac = this.mod('tide') ? 0.85 : n < 6 ? 0.45 : n < 12 ? 0.65 : 0.72;
      if (n >= 12 && !this.mod('tide')) { const o2 = AFFS.filter(a => a !== aff); aff2 = o2[Math.floor(this.rng() * o2.length)]; }
    }
    const pickAff = (): Aff | null => {
      if (!aff) return null;
      const r = this.rng();
      if (r < frac) return aff;
      if (aff2 && r < frac + 0.2) return aff2;
      return null;
    };
    if (boss) {
      const bt = BOSS_CYCLE[(n / 5 - 1) % BOSS_CYCLE.length];
      const esc = 4 + Math.floor(n / 5);
      for (let i = 0; i < esc; i++) q.push({ kind: i % 2 ? 'dart' : 'blot', aff: pickAff(), pi: this.pickPath() });
      q.splice(2, 0, { kind: bt, aff: bt === 'shifter' ? (aff || 'R') : null, pi: 0 });
      if (n >= 15) q.splice(4, 0, { kind: 'brick', aff: pickAff(), pi: this.pickPath() }, { kind: 'bubble', aff: pickAff(), pi: this.pickPath() });
      if (n >= 25) q.push({ kind: 'splitter', aff: pickAff(), pi: this.pickPath() }, { kind: 'shell', aff: pickAff(), pi: this.pickPath() });
    } else {
      // short, fast early waves; bigger ones later
      // v1.2: a busy first screen. Wave 1 used to be 8 foes over 8 s — the first impression has to
      // read as "a horde", so it is 14 foes at a 0.57 s spawn gap now.
      let count = n === 1 ? 14 : n === 2 ? 13 : Math.min(34, 11 + Math.floor(n * 0.95));
      if (this.mod('frenzy')) count = Math.round(count * 1.3);
      const w: [EnemyKind, number][] = [['blot', 5]];
      if (n >= 2) w.push(['dart', 2 + n * 0.05]);
      if (n >= 3) w.push(['brick', 1.2 + n * 0.04]);
      if (n >= 4) w.push(['wisp', 1.3]);
      if (n >= 6) w.push(['splitter', 1.2 + n * 0.03]);
      if (n >= 7) w.push(['shell', 1.4 + n * 0.04]);
      if (n >= 8) w.push(['bubble', 1.3 + n * 0.04]);
      const tot = w.reduce((a, b) => a + b[1], 0);
      for (let i = 0; i < count; i++) {
        let r = this.rng() * tot;
        let kind: EnemyKind = 'blot';
        for (const [k, wt] of w) { r -= wt; if (r <= 0) { kind = k; break; } }
        q.push({ kind, aff: pickAff(), pi: this.pickPath() });
      }
      // signature waves teach one counter at a time
      if (n === 6) for (let i = 0; i < 4; i++) q[3 + i * 2] = { kind: 'splitter', aff: q[3 + i * 2].aff, pi: q[3 + i * 2].pi };
      if (n === 8) for (let i = 0; i < 5; i++) q[2 + i * 2] = { kind: 'bubble', aff: q[2 + i * 2].aff, pi: q[2 + i * 2].pi };
    }
    this.next = q;
    this.nextAff = aff;
    this.nextN = n;
  }
  nextN = 0;
  startWave() {
    this.wave++;
    const n = this.wave;
    const boss = this.isBossWave(n);
    if (!this.next.length || this.nextN !== n) this.planWave(n);
    this.queue = this.next.map(x => x.kind);
    this.spawnPlan = this.next;
    this.waveAff = this.nextAff;
    this.next = [];
    this.leakedThisWave = false;
    this.waveT = 0;
    // v1.2: tighter spawn gaps (0.5–0.9 s instead of 0.42–1.0 s from 15/len) so waves pour in
    this.spawnInt = Math.max(0.5, Math.min(0.9, 8 / this.queue.length));
    this.spawnT = 0;
    this.phase = 'spawn';
    // v1.2: the opening waves walk in as a group so the very first screen is never empty
    if (n <= 2) {
      const burst = Math.min(4, this.spawnPlan.length);
      // v1.3.1: portal -> core must stay >= 4 s on wave 1 (blot speed incl. the wave bonus), so the
      // walk-in burst can never put the first foe close enough to reach the core before they can react
      const v0 = ENEMY.blot.speed * (1 + Math.min(0.35, n * 0.007));
      const maxS = Math.max(0, this.paths[0].len - 4 * v0);
      for (let i = 0; i < burst; i++) {
        const sp = this.spawnPlan.shift(); this.queue.shift();
        if (!sp) break;
        const e = this.spawn(sp.kind, sp.aff, sp.pi);
        e.s = Math.min(maxS, 0.4 + i * 0.9);
        const [x, y] = posOn(this.paths[e.pi], e.s);
        e.x = x; e.y = y;
      }
      this.spawnT = this.spawnInt;
    }
    this.events.push({ t: 'wave', n, boss });
  }
  spawnPlan: Spawn[] = [];
  spawn(kind: EnemyKind, aff: Aff | null = null, pi = 0, s = -0.2, hpMul = 1): Enemy {
    const d = ENEMY[kind];
    let hp = this.hpBase(Math.max(1, this.wave)) * d.hp * hpMul;
    if (d.boss && this.mod('giants')) hp *= 1.4;
    hp = Math.max(1, Math.round(hp));
    const spd = d.speed * (1 + Math.min(0.35, this.wave * 0.007)) * (this.mod('swift') ? 1.2 : 1);
    const p = this.paths[Math.min(pi, this.paths.length - 1)];
    const [x, y] = posOn(p, s);
    const e: Enemy = {
      id: this.nid++, kind, hp, maxHp: hp, s, x, y,
      speed: spd, armor: Math.min(0.75, d.armor + (this.mod('armored') ? 0.15 : 0)), core: d.core,
      gold: d.gold + (d.gold ? Math.floor(this.wave / 6) : 0), flying: !!d.flying, boss: !!d.boss, size: d.size,
      slowT: 0, slowAmt: 0, stunT: 0, poisonT: 0, poisonDps: 0, shredT: 0, shred: 0, pullT: 0,
      tint: null, tintAmt: 0, hitT: 0, acc: 0, accT: 0, accCol: 'R', accCrit: false, alive: true, phase: this.rng() * 6,
      pi: Math.min(pi, this.paths.length - 1), aff, shield: 0, shieldMax: 0, burnT: 0, burnDps: 0, bph: 0,
      accFx: 0, shownWeak: false, shownResist: false, lastWeak: false,
      pulled: 0, pullStep: -1, hexT: 0, hexAmt: 0, midasT: 0, midasG: 0,
    };
    if (d.shield) { e.shield = e.shieldMax = Math.round(hp * d.shield); }
    if (e.boss) { this.bossAlive = true; this.events.push({ t: 'bossspawn' }); }
    this.enemies.push(e);
    return e;
  }
  /**
   * v1.7 Early Call: gold paid for starting the next wave before the break runs out (+3..+5, shown on the
   * button). More time left = more gold; a held prep break (AUTO-WAVE off) pays the full +5. 0 when not callable.
   */
  earlyCallGold(): number {
    if (this.phase !== 'break' || this.wave < 1 || this.pendingSkill || this.over) return 0;
    if (this.prepPaused) return EARLY_CALL_MAX;
    // an already-called (or expiring) break pays nothing: no double pay from a double tap
    if (this.phaseT <= 0) return 0;
    return Math.min(EARLY_CALL_MAX, EARLY_CALL_MIN + (this.phaseT >= 2 ? 1 : 0) + (this.phaseT >= 4 ? 1 : 0));
  }
  skipBreak() {
    if (this.phase === 'break' && !this.pendingSkill && !this.over) {
      const g = this.earlyCallGold();
      if (g > 0) {
        this.gold += g;
        this.stats.earlyCalls++;
        this.stats.earlyGold += g;
        this.events.push({ t: 'earlycall', v: g });
      }
      this.phaseT = 0; this.prepPaused = false;
    }
  }

  // ---------------- combat ----------------
  damage(e: Enemy, amt: number, col: Col, critable = true) {
    if (!e.alive) return;
    let crit = false;
    if (critable && this.lvl('crit') && this.rng() < 0.1 * this.lvl('crit')) { amt *= 2.5; crit = true; }
    const shred = e.shredT > 0 ? e.shred : 0;
    amt *= (1 - e.armor * (1 - Math.min(1, shred * 2))) * (1 + shred * 0.6);
    const fb = this.lvl('frostbite');
    if (fb && (e.slowT > 0 || e.stunT > 0)) amt *= 1 + 0.15 * fb;
    if (e.hexT > 0) amt *= 1 + e.hexAmt;
    const am = this.affMul(col, e.aff);
    amt *= am;
    const fx: 0 | 1 | 2 = am > 1 ? 1 : am < 1 ? 2 : 0;
    if (fx) e.accFx = fx;
    e.lastWeak = fx === 1;
    if (e.shield > 0) {
      // lightning shatters shields
      const k = col === 'Y' || col === 'O' ? 3 : 1;
      const absorbed = Math.min(e.shield, amt * k);
      e.shield -= absorbed;
      amt -= absorbed / k;
      if (e.shield <= 0.5) {
        e.shield = 0;
        this.stats.shields++;
        this.events.push({ t: 'shieldbreak', x: e.x, y: e.y });
      }
    }
    e.hp -= amt;
    e.hitT = 0.12;
    if (col !== 'J') {
      if (e.tint !== col) { e.tint = col; e.tintAmt = Math.max(0.35, e.tintAmt * 0.6); }
      e.tintAmt = Math.min(1, e.tintAmt + 0.22 * this.curTint);
    }
    e.acc += amt; e.accCol = col; e.accCrit = e.accCrit || crit;
    if (e.hp <= 0) this.kill(e);
    else if (e.boss) this.bossTick(e);
  }
  /** Boss phases: King summons, Shifter changes color, Bulwark re-shields. */
  bossTick(e: Enemy) {
    const f = e.hp / e.maxHp;
    const th = e.kind === 'shifter' ? [0.75, 0.5, 0.25] : e.kind === 'bulwark' ? [0.66, 0.33] : [0.6, 0.3];
    if (e.bph >= th.length || f > th[e.bph]) return;
    e.bph++;
    if (e.kind === 'king') {
      const n = 3 + Math.floor(this.wave / 15);
      for (let i = 0; i < n; i++) {
        const m = this.spawn(i % 2 ? 'dart' : 'blot', this.waveAff, e.pi, Math.max(0.05, e.s - 0.35 - i * 0.3), 1.2);
        m.stunT = 0.3;
      }
      e.stunT = 0; e.slowT = 0;
      this.events.push({ t: 'bossphase', x: e.x, y: e.y, kind: 'summon' });
    } else if (e.kind === 'shifter') {
      const cur = e.aff || 'R';
      const nx = AFFS[(AFFS.indexOf(cur) + 1) % 3];
      e.aff = nx; e.tint = nx; e.tintAmt = 1;
      e.shownWeak = false; e.shownResist = false;
      this.events.push({ t: 'bossphase', x: e.x, y: e.y, kind: 'shift', col: nx });
    } else if (e.kind === 'bulwark') {
      e.shield = e.shieldMax;
      for (let i = 0; i < 2; i++) this.spawn('shell', this.waveAff, e.pi, Math.max(0.05, e.s - 0.4 - i * 0.4));
      this.events.push({ t: 'bossphase', x: e.x, y: e.y, kind: 'shield' });
    }
  }
  kill(e: Enemy) {
    if (!e.alive) return;
    e.alive = false;
    this.flushDmg(e);
    // v1.7: waves 1-2 pay +1 gold a kill, so the first upgrade bought with earned gold comes mid-wave 1
    const g = Math.max(1, Math.round(e.gold * (1 + 0.2 * this.lvl('bounty')))) + (this.wave <= EARLY_GOLD_WAVES ? 1 : 0);
    this.gold += g;
    if (e.midasT > 0 && e.midasG > 0) { this.gold += e.midasG; this.stats.midasGold += e.midasG; this.events.push({ t: 'gold', v: e.midasG }); }
    this.stats.kills++;
    if (e.lastWeak) this.stats.weakKills++;
    this.events.push({ t: 'kill', x: e.x, y: e.y, col: e.tint || 'W', kind: e.kind, gold: g });
    if (e.boss) {
      this.stats.bosses++;
      this.bossAlive = this.enemies.some(o => o.alive && o.boss);
      this.events.push({ t: 'bosskill', x: e.x, y: e.y });
      // v1.8 boss last hit: hit stop, then slow motion
      this.hitStop = Math.max(this.hitStop, BOSS_HITSTOP);
      this.slowMoT = BOSS_SLOWMO_T;
    }
    if (e.kind === 'splitter') {
      for (const k of [-0.18, 0.18]) {
        const m = this.spawn('mini', e.aff, e.pi, Math.max(0.05, e.s + k), 1.3);
        m.stunT = 0.25;
      }
      this.events.push({ t: 'split', x: e.x, y: e.y });
    }
    if (e.burnT > 0 && this.lvl('wildfire')) {
      const dmg = e.burnDps * 3 + e.maxHp * 0.08;
      this.events.push({ t: 'boom', x: e.x, y: e.y, r: 1.0, col: 'R' });
      for (const o of this.inRange(e.x, e.y, 1.0)) if (o !== e) { this.damage(o, dmg, 'R', false); o.burnT = Math.max(o.burnT, 1.5); o.burnDps = Math.max(o.burnDps, e.burnDps * 0.6); }
    }
    if (e.poisonT > 0) {
      // acid spreads to nearby enemies
      const near = this.enemies.filter(o => o.alive && o !== e && Math.hypot(o.x - e.x, o.y - e.y) < 1.5)
        .sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y)).slice(0, 2);
      for (const o of near) { o.poisonT = Math.max(o.poisonT, 2); o.poisonDps = Math.max(o.poisonDps, e.poisonDps); }
    }
  }
  /**
   * v1.2 readability: damage is merged per foe over a longer window and small chip damage (acid ticks,
   * splash falloff, burn) is folded into the running total instead of printing its own number, so
   * dozens of floating numbers no longer cover the towers and the road.
   * WEAK!/RESIST is still shown once per foe (it is the colour lesson), and boss hits always print.
   */
  flushDmg(e: Enemy) {
    const needLabel = (e.accFx === 1 && !e.shownWeak) || (e.accFx === 2 && !e.shownResist);
    const minShow = e.boss ? 1 : Math.max(3, e.maxHp * 0.06);
    if (e.acc >= 1 && (e.acc >= minShow || needLabel)) {
      let label = false;
      if (needLabel) {
        if (e.accFx === 1) e.shownWeak = true; else e.shownResist = true;
        label = true;
      }
      this.events.push({ t: 'dmg', x: e.x, y: e.y - e.size, v: Math.round(e.acc), col: e.accCol, crit: e.accCrit, fx: e.accFx, label });
      e.acc = 0;
    }
    // below the threshold the total is kept (the next window adds to it)
    e.accT = 0; e.accCrit = false; e.accFx = 0;
  }
  inRange(x: number, y: number, r: number) {
    return this.enemies.filter(e => e.alive && e.s > 0 && Math.hypot(e.x - x, e.y - y) <= r + e.size * 0.5);
  }
  fire(u: Unit, idx: number): boolean {
    if (!isAttacker(u.col)) return false;
    this.curTint = this.tintMul[idx];
    try { return this.fireInner(u, idx); } finally { this.curTint = 1; }
  }
  /** v1.3 Spectrum Relay: copied element effects ride on this tower's shot (1 hop) */
  applyRelay(idx: number, target: Enemy, dmg: number) {
    const fx = this.relay[idx];
    if (!fx || !target.alive && !fx.some(f => f.el === 'splash' || f.el === 'chain')) return;
    for (const { el, p } of fx) {
      switch (el) {
        case 'slow': if (target.alive) { target.slowT = Math.max(target.slowT, 1.2); target.slowAmt = Math.max(target.slowAmt, Math.min(0.75, 0.45 * p) * (target.boss ? 0.5 : 1)); } break;
        case 'stun': if (target.alive) target.stunT = Math.max(target.stunT, 0.4 * p * (target.boss ? 0.3 : 1)); break;
        case 'shred': if (target.alive) { target.shredT = Math.max(target.shredT, 1.2); target.shred = Math.max(target.shred, 0.3 * p); } break;
        case 'pull': if (target.alive) this.pullBack(target, 0.3 * p); break;
        case 'burn': if (target.alive) { target.burnT = Math.max(target.burnT, 1.5); target.burnDps = Math.max(target.burnDps, dmg * 0.15 * p); } break;
        case 'splash': {
          const r = 0.8;
          for (const o of this.inRange(target.x, target.y, r)) if (o !== target) this.damage(o, dmg * 0.5 * p, 'R', false);
          this.events.push({ t: 'boom', x: target.x, y: target.y, r: r * 0.8, col: 'R' });
          break;
        }
        case 'chain': {
          const near = this.enemies.filter(o => o.alive && o.s > 0 && o !== target && Math.hypot(o.x - target.x, o.y - target.y) < 1.9)
            .sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y)).slice(0, 2);
          if (!near.length) break;
          this.events.push({ t: 'chain', pts: [[target.x, target.y], ...near.map(o => [o.x, o.y] as [number, number])], col: 'Y' });
          for (const o of near) this.damage(o, dmg * 0.45 * p, 'Y', false);
          break;
        }
      }
    }
  }
  private fireInner(u: Unit, idx: number): boolean {
    const [ux, uy] = cellCenter(idx);
    const rng = this.unitRange(u, idx);
    const dmg = this.unitDmg(u, idx);
    const col = u.col;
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
        this.projs.push({ x: ux, y: uy - 0.2, tx: target.x, ty: target.y, target: target.id, speed: 9, dmg, radius: 0.85 * (1 + 0.25 * this.lvl('inferno')), col: 'R', alive: true, tint: this.curTint });
        break;
      }
      case 'B': {
        const dx = Math.cos(u.aim), dy = Math.sin(u.aim);
        const len = rng + 0.8;
        const x2 = ux + dx * len, y2 = uy + dy * len;
        const slow = Math.min(0.75, 0.4 + 0.1 * this.lvl('riptide')), dur = 1.3 + 0.5 * this.lvl('riptide');
        for (const e of this.enemies) {
          if (!e.alive || e.s <= 0) continue;
          const t = Math.max(0, Math.min(1, ((e.x - ux) * dx + (e.y - uy) * dy) / len));
          const d = Math.hypot(e.x - (ux + dx * len * t), e.y - (uy + dy * len * t));
          if (d < 0.36 + e.size * 0.5) {
            if (!e.boss || this.rng() < 0.5) { e.slowT = Math.max(e.slowT, dur); e.slowAmt = Math.max(e.slowAmt, e.boss ? slow * 0.5 : slow); }
            if (!e.boss && this.lvl('deepfreeze') && this.rng() < 0.2) e.stunT = Math.max(e.stunT, 0.8);
            this.damage(e, dmg, 'B');
          }
        }
        this.events.push({ t: 'beam', x1: ux, y1: uy, x2, y2, w: 0.2 + 0.03 * u.tier });
        break;
      }
      case 'Y':
      case 'O': {
        const cd = this.lvl('conductor');
        let jumps = (col === 'Y' ? 4 + 2 * this.lvl('overcharge') : 4) + cd;
        let mul = 1;
        if (this.lvl('supercell') && ++this.chainCount % 4 === 0) { jumps += 4; mul = 2; }
        const decay = 0.88 + 0.04 * cd;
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
          const m = Math.pow(decay, i) * mul;
          if (col === 'O') {
            // v1.6: fire multi-hit — every blast also sets its foes burning (no stun any more)
            const r = 0.75;
            const mg = this.lvl('magma');
            for (const o of this.inRange(e.x, e.y, r)) {
              const d = dmg * m * (o === e ? 1 : 0.5);
              this.damage(o, d, 'O', o === e);
              o.burnT = Math.max(o.burnT, 2.5 + 0.6 * mg);
              o.burnDps = Math.max(o.burnDps, d * (0.24 + 0.05 * mg));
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
        this.pools.push({ x: target.x, y: target.y, r, t, t0: t, dps: dmg, col: 'P', shred: 0, pull: 0.5 });
        this.events.push({ t: 'pool', x: target.x, y: target.y, r, col: 'P' });
        break;
      }
      // ---- v1.6 hidden towers ----
      case 'Z': { // Midas: a gold bolt; a marked foe that dies within 1.5 s pays +1 gold per tier
        target.midasT = 1.5; target.midasG = Math.max(target.midasG, u.tier);
        this.damage(target, dmg, 'Z');
        this.events.push({ t: 'chain', pts: [[ux, uy - 0.25], [target.x, target.y]], col: 'Z' });
        break;
      }
      case 'Q': { // Hexer: hexes every foe around the target, they take +12% (+3%/tier) damage for 2.5 s
        const r = 1.0, amt = 0.12 + 0.03 * u.tier;
        for (const o of this.inRange(target.x, target.y, r)) {
          o.hexT = 2.5; o.hexAmt = Math.max(o.hexT > 0 ? o.hexAmt : 0, amt);
          this.damage(o, o === target ? dmg : dmg * 0.5, 'Q', o === target);
        }
        this.events.push({ t: 'boom', x: target.x, y: target.y, r, col: 'Q' });
        break;
      }
      case 'U': { // Sunlance: a long piercing lance at the toughest foe in range, +35% against bosses
        let tough = target;
        for (const e of cand) if (e.maxHp > tough.maxHp) tough = e;
        u.aim = Math.atan2(tough.y - uy, tough.x - ux);
        const dx = Math.cos(u.aim), dy = Math.sin(u.aim), len = rng + 1;
        for (const e of this.enemies) {
          if (!e.alive || e.s <= 0) continue;
          const tt = Math.max(0, Math.min(1, ((e.x - ux) * dx + (e.y - uy) * dy) / len));
          if (Math.hypot(e.x - (ux + dx * len * tt), e.y - (uy + dy * len * tt)) < 0.3 + e.size * 0.5) this.damage(e, dmg * (e.boss ? 1.35 : 1), 'U');
        }
        this.events.push({ t: 'beam', x1: ux, y1: uy, x2: ux + dx * len, y2: uy + dy * len, w: 0.14 + 0.03 * u.tier });
        target = tough;
        break;
      }
      case 'T': { // Chrono: a time-stop pulse — every foe in range freezes 0.6 s (bosses 0.18 s)
        for (const e of cand) {
          e.stunT = Math.max(e.stunT, (e.boss ? 0.18 : 0.6) + 0.05 * u.tier);
          this.damage(e, dmg, 'T', false);
        }
        this.events.push({ t: 'boom', x: ux, y: uy, r: rng, col: 'T' });
        break;
      }
      case 'N': { // Nova: a growing star bolt, +5% per wave on the board (max +60%)
        this.projs.push({ x: ux, y: uy - 0.2, tx: target.x, ty: target.y, target: target.id, speed: 10, dmg: dmg * (1 + 0.05 * Math.min(12, u.waves || 0)), radius: 0.35, col: 'N', alive: true, tint: this.curTint });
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
    if (this.relay[idx]) this.applyRelay(idx, target, dmg);
    return true;
  }

  // ---------------- main update ----------------
  update(dtReal: number) {
    if (this.over || this.pendingSkill) return;
    if (this.hitStop > 0) { this.hitStop -= dtReal; return; }
    this.realTime += dtReal;
    let dt = Math.min(dtReal, 0.1) * this.speed;
    // v1.8 boss last hit: a short slow motion after the hit stop
    if (this.slowMoT > 0) { this.slowMoT = Math.max(0, this.slowMoT - dtReal); dt *= BOSS_SLOWMO; }
    while (dt > 1e-6) {
      const h = Math.min(dt, 1 / 30);
      this.step(h);
      dt -= h;
      if (this.over || this.pendingSkill) break;
    }
  }
  /** v1.6 Purple: pull a foe back by up to `d`, scaled down as its lifetime pull budget runs out */
  pullBack(e: Enemy, d: number) {
    const cap = e.boss ? PULL_CAP_BOSS : PULL_CAP;
    const left = Math.max(0, cap - e.pulled);
    const k = left / cap;                    // the more it has been pulled, the weaker the next pull
    const mv = Math.min(left, d * k, e.s - 0.05);
    if (mv <= 0) return;
    e.s -= mv; e.pulled += mv;
  }
  waveLimit(n = this.wave) { return this.isBossWave(n) ? BOSS_WAVE_LIMIT : WAVE_LIMIT; }
  /** seconds left before the next wave is forced in (null outside a wave) */
  waveTimeLeft(): number | null { return this.phase === 'break' || this.wave < 1 ? null : Math.max(0, this.waveLimit() - this.waveT); }
  /** v1.6: time is up — the next wave starts while this one's foes are still on the board */
  forceNextWave() {
    const n = this.wave;
    if (this.isBossWave(n)) this.owedSkill = true;
    this.timeouts++;
    const leftKinds = this.queue.slice(), leftPlan = this.spawnPlan.slice();
    this.events.push({ t: 'timeout', n });
    this.startWave();
    this.queue = leftKinds.concat(this.queue);
    this.spawnPlan = leftPlan.concat(this.spawnPlan);
  }
  step(dt: number) {
    this.time += dt;
    this.stepN++;
    if (this.coreInvulnT > 0) this.coreInvulnT = Math.max(0, this.coreInvulnT - dt);
    if (this.comboBuffT > 0) this.comboBuffT = Math.max(0, this.comboBuffT - dt);
    if (this.counterT > 0) this.counterT = Math.max(0, this.counterT - dt);
    // wave flow
    if (this.phase === 'break') {
      if (!this.prepPaused) this.phaseT -= dt;
      if (this.phaseT <= 0) this.startWave();
    } else if (this.phase === 'spawn') {
      this.spawnT -= dt;
      if (this.spawnT <= 0 && this.queue.length && this.enemies.length >= MAX_ALIVE && this.enemies.filter(e => e.alive).length >= MAX_ALIVE) this.spawnT = 0.25;
      if (this.spawnT <= 0 && this.queue.length) {
        this.queue.shift();
        const sp = this.spawnPlan.shift();
        if (sp) this.spawn(sp.kind, sp.aff, sp.pi); else this.spawn('blot');
        this.spawnT = this.spawnInt;
      }
      if (!this.queue.length) this.phase = 'clear';
    } else if (this.phase === 'clear') {
      if (!this.enemies.some(e => e.alive)) this.waveCleared();
    }
    if (this.phase === 'spawn' || this.phase === 'clear') {
      this.waveT += dt;
      if (this.waveT >= this.waveLimit()) this.forceNextWave();
    }
    // units
    for (let i = 0; i < this.grid.length; i++) {
      const u = this.grid[i];
      if (!u) continue;
      u.flash = Math.max(0, u.flash - dt * 2.5);
      u.kick = Math.max(0, u.kick - dt * 6);
      if (!isAttacker(u.col)) continue;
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
        this.curTint = p.tint || 1;
        const ig = this.lvl('ignite');
        for (const e of this.inRange(p.tx, p.ty, p.radius)) {
          const d = p.dmg * (t && e === t ? 1 : 0.75);
          if (p.col === 'R') {
            // v1.6: every fireball leaves a small burn that stacks a little (up to 3 hits' worth)
            e.burnT = Math.max(e.burnT, 2);
            e.burnDps = Math.min(e.burnDps + d * 0.05, Math.max(e.burnDps, d * 0.15));
          }
          if (ig) { e.burnT = 3; e.burnDps = Math.max(e.burnDps, d * 0.2 * ig); }
          this.damage(e, d, p.col, true);
        }
        this.events.push({ t: 'boom', x: p.tx, y: p.ty, r: p.radius, col: p.col });
        this.curTint = 1;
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
        } else if (pl.pull && e.pullStep !== this.stepN) {
          // v1.6: overlapping wells do not stack (one pull per foe per step) and the pull fades with use
          e.pullStep = this.stepN;
          e.pullT = 0.15;
          this.pullBack(e, pl.pull * (e.boss ? 0.25 : 1) * dt);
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
      if (e.burnT > 0) { e.burnT -= dt; this.damage(e, e.burnDps * dt, 'R', false); if (!e.alive) continue; if (e.burnT <= 0) e.burnDps = 0; }
      if (e.shredT > 0) e.shredT -= dt; else e.shred = 0;
      if (e.hexT > 0) { e.hexT -= dt; if (e.hexT <= 0) e.hexAmt = 0; }
      if (e.midasT > 0) { e.midasT -= dt; if (e.midasT <= 0) e.midasG = 0; }
      e.accT += dt;
      if (e.accT > 0.55) this.flushDmg(e);
      let v = e.speed;
      if (e.stunT > 0) { e.stunT -= dt; v = 0; }
      if (e.slowT > 0) { e.slowT -= dt; v *= 1 - e.slowAmt; } else e.slowAmt = 0;
      if (e.pullT > 0) { e.pullT -= dt; v *= 0.55; }
      e.s += v * dt;
      const p = this.paths[e.pi];
      const [x, y] = posOn(p, e.s);
      e.x = x; e.y = y;
      if (e.s >= p.len) {
        e.alive = false;
        this.stats.leaks++;
        this.leakedThisWave = true;
        if (e.boss) this.bossAlive = this.enemies.some(o => o.alive && o.boss);
        const shielded = this.coreInvulnT > 0;
        if (!shielded && this.wave <= 2 && !this.coreGuardUsed && this.coreHp - e.core < 1) {
          // v1.3.1 first-minute safety: waves 1-2 teach the game, they must not end it. The core is
          // saved once, healed back to 25% and shielded for 5 s so the player can see what happened.
          this.coreGuardUsed = true;
          this.coreInvulnT = 5;
          this.coreHp = Math.max(1, Math.ceil(this.coreMax * 0.25));
          this.events.push({ t: 'core', dmg: 0, guarded: true });
        } else if (!shielded) {
          this.coreHp -= e.core;
          const key = e.kind + '|' + (e.aff || '');
          this.coreDmgBy[key] = (this.coreDmgBy[key] || 0) + e.core;
          this.events.push({ t: 'core', dmg: e.core });
          if (this.coreHp <= 0) {
            this.coreHp = 0;
            this.over = true;
            this.events.push({ t: 'over' });
            return;
          }
        }
      }
    }
    if (this.enemies.length > 80 || this.enemies.some(e => !e.alive)) this.enemies = this.enemies.filter(e => e.alive);
  }
  waveCleared() {
    const n = this.wave;
    let bonus = Math.round((12 + 3 * n) * (1 + 0.35 * this.lvl('prospector')));
    const intr = this.lvl('interest');
    if (intr) bonus += Math.min(Math.floor(this.gold * 0.06 * intr), 40 * intr);
    // v1.3 Chroma Mint payouts (+15% per adjacent ★3+ tower; Critical Interest can double one)
    for (let i = 0; i < this.grid.length; i++) {
      const u = this.grid[i];
      if (!u || u.col !== 'M') continue;
      let v = this.supportPower('M', u.tier) * (1 + 0.15 * this.mintAdj[i]);
      const mc = this.lvl('mintcrit');
      if (mc && this.rng() < 0.15 * mc) v *= 2;
      const g = Math.round(v);
      bonus += g;
      this.stats.mintGold += g;
      this.events.push({ t: 'mint', idx: i, v: g });
    }
    this.gold += bonus;
    for (const u of this.grid) if (u && u.col === 'N') u.waves = (u.waves || 0) + 1;
    if (!this.leakedThisWave && n >= 8) this.stats.noLeakWave = Math.max(this.stats.noLeakWave, n);
    this.events.push({ t: 'waveclear', n, bonus });
    this.phase = 'break';
    // early breaks are short so the first minutes move fast
    this.phaseT = this.isBossWave(n) ? 4 : n < 4 ? 3 : this.breakDur;
    // v1.3 smart prep: with AUTO-WAVE off, the break before wave 3+ waits for FIGHT WAVE
    this.prepPaused = !this.autoWave && n >= 2;
    this.planWave(n + 1);
    this.rerollsUsed = 0;
    this.rollMarket();
    if (this.isBossWave(n) || this.owedSkill) { this.pendingSkill = true; this.owedSkill = false; }
    else if (n === 2 && this.meta.starter) { this.pendingSkill = true; this.pendingStarter = true; }
    // v1.8: without the Starter upgrade the first skill pick (3 cards, no ad) opens after wave 3, once a run
    else if (n === 3 && !this.meta.starter && !this.firstCardGiven) { this.firstCardGiven = true; this.pendingSkill = true; this.pendingStarter = true; }
  }

  // ---------------- skill cards ----------------
  offerCards(count = 3): string[] {
    const present = new Set(this.grid.filter(Boolean).map(u => u!.col));
    const tags: Record<string, number> = {};
    for (const id in this.cards) { const c = CARDS.find(x => x.id === id); if (c) tags[c.tag] = (tags[c.tag] || 0) + this.cards[id]; }
    const pool = CARDS.filter(c => this.lvl(c.id) < c.max && (c.id !== 'locksmith' || this.lockedLeft() > 0)).map(c => {
      let w = [6, 3, 1.2][c.rarity];
      if (typeof c.icon === 'string' && c.icon.length === 1 && present.has(c.icon as Col)) w *= 2.5;
      // build momentum: cards of an archetype you already invested in show up more
      if (tags[c.tag]) w *= 1 + Math.min(1.5, 0.5 * tags[c.tag]);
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
    if (CARDS.find(c => c.id === id)?.rarity === 2) this.stats.epics++;
    if (id === 'fortify') { this.coreMax += 6; this.coreHp = Math.min(this.coreMax, this.coreHp + 6); }
    if (id === 'locksmith') { const i = this.locked.findIndex(Boolean); if (i >= 0) this.unlockTile(i, 'free'); }
    if (id === 'ampwide' || id === 'flux' || id === 'relayboost') this.recomputeConduits();
  }
  resumeAfterSkill() { this.pendingSkill = false; this.pendingStarter = false; }

  // ---------------- rewarded: revive ----------------
  /** v1.8: a revive is still available this run */
  canRevive() { return this.revivesUsed < MAX_REVIVES; }
  revive() {
    if (!this.canRevive()) return false;
    this.revivesUsed++;
    this.stats.revives++;
    this.revived = true;
    this.over = false;
    // v1.8 counterattack: 4 s of +60% attack speed on top of the push-back and the stun
    this.counterT = COUNTER_T;
    // v1.8: a revive restores the whole core (was 50%), pushes every foe back to the portal and stuns it
    this.coreHp = this.coreMax;
    let k = 0;
    for (const e of this.enemies) if (e.alive) { e.s = -0.3 - 0.35 * k++; e.stunT = 0.8; }
    this.events.push({ t: 'revive' });
    return true;
  }
  shardsEarned(mult = 1) {
    const base = this.wave * 3 + this.stats.bosses * 10 + Math.floor(this.stats.kills / 12);
    return Math.round(base * (1 + 0.12 * (this.meta.shard || 0)) * this.map.shard * mult);
  }
  /** what dealt the most core damage this run, as "kind|aff" */
  killer(): string | null {
    let best: string | null = null, v = 0;
    for (const k in this.coreDmgBy) if (this.coreDmgBy[k] > v) { v = this.coreDmgBy[k]; best = k; }
    return best;
  }
  hasMergeAvailable(): [number, number] | null {
    for (let i = 0; i < this.grid.length; i++) for (let j = 0; j < this.grid.length; j++) {
      if (i !== j && this.previewMerge(i, j)) return [i, j];
    }
    return null;
  }
}

export function isTier(col: Col) { return isPrimary(col) || isSecondary(col); }
function isUltimate2(col: Col) { return col === 'W' || col === 'K'; }
export { MAX_TIER };
