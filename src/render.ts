// Canvas 2D renderer: board, towers, enemies (greyscale -> tinted by hit color), effects, juice.
import { Game, Ev, cellCenter, COLS, ROWS, WORLD_W, WORLD_H, PathInfo, posOn, Enemy, Spin } from './sim';
import { Col, HEX, SPRITE, ENEMY, EnemyKind, ENEMY_KINDS, mergeResult, COMPLEMENT, Aff, isSupport, isAttacker, SUPPORT, isHidden } from './data';
import { IMG, FX_ROWS, FX_SIZE, UNIT_W, UNIT_H, unitIndex } from './assets';

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; size: number; g: number }
interface Anim { kind: string; x: number; y: number; scale: number; t: number; dur: number; rot: number; alpha?: number }
interface Line { pts: [number, number][]; col: string; w: number; t: number; dur: number; jag: boolean }
interface Txt { x: number; y: number; s: string; col: string; t: number; dur: number; size: number; glow?: string; num?: number }
interface Decal { x: number; y: number; col: string; r: number; rot: number; t: number }
interface Banner { s: string; col: string; size: number; dur: number; t: number; glow?: string }
/** v1.8 inline merge roulette over a tile (combat keeps running underneath) */
export interface Roulette { idx: number; uid: number; t: number; dur: number; spin: Spin; col: Col; tier: number; done: boolean }
/** v1.8 procedural shock-wave ring (gold or rainbow) and light pillar */
interface Ring { x: number; y: number; t: number; dur: number; r: number; col: string; rainbow: boolean; w: number; delay: number }
interface Pillar { x: number; y: number; t: number; dur: number; col: string }
const RAINBOW = ['#ff4b4b', '#ff9630', '#ffd23c', '#36d36a', '#3c8cff', '#a65cff'];
/** v1.8 roulette length (s) */
export const ROULETTE_T = 1.3;
/** cap on the canvas backing store (px) so big foldables / tablets don't exhaust GPU memory */
const MAX_BACKING_PX = 4.2e6;

export interface DragInfo { from: number; sx: number; sy: number; over: number }
export interface ViewState {
  drag: DragInfo | null;
  selected: number;
  /** v1.4 desktop: cell under the mouse (-1 = none); shows its range and, with a tower selected, the merge preview */
  hover?: number;
  finger: { a: number; b: number } | null;
  /** v1.8 drag guide: dotted arrow from a tower to its merge partner + destination highlight */
  guide?: { a: number; b: number } | null;
  fingerPt: { x: number; y: number } | null;
  paused: boolean;
}

const ENEMY_SPR = 96; // offscreen sprite size

export class Renderer {
  cv: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  dpr = 1; W = 0; H = 0;
  bx = 0; by = 0; cs = 40; // board origin & px per world unit
  parts: Particle[] = []; anims: Anim[] = []; lines: Line[] = []; txts: Txt[] = []; decals: Decal[] = [];
  shakeA = 0; flashA = 0; flashCol = '#fff'; vignette = 0;
  t = 0;
  bg: HTMLCanvasElement | null = null;
  bgMap = '';
  /** v1.5.1 holiday skin: winter palette, snow layer and frost accents (set by main.ts; reset bg on change) */
  winter = false;
  /** v1.5.1 holiday reward: the candy-cane board frame + wreath around the core */
  holidayFrame = false;
  /** snow pool: x, y (px), speed (px/s), size (px), phase; reused every frame (no per-frame allocation) */
  private snow = new Float32Array(0);
  /** flakes drawn in the last frame (tests / diagnostics) */
  snowCount = 0;
  /** center-screen announcements (wave start, BOSS DOWN...): shown one at a time, never overlapping */
  banners: Banner[] = [];
  /** v1.8 merge roulettes, shock-wave rings and light pillars; onRoulette fires when a roulette lands */
  roulettes: Roulette[] = [];
  rings: Ring[] = [];
  pillars: Pillar[] = [];
  onRoulette: ((r: Roulette) => void) | null = null;
  /** set when any cached canvas may have lost its pixels (GPU context loss, tab hidden, resize) */
  cachesDirty = false;
  private frameN = 0;
  private sentinelAt = 0;
  /** how many times the offscreen caches were rebuilt after a loss (diagnostics / tests) */
  rebuilds = 0;
  enemySpr: Record<string, HTMLCanvasElement> = {};
  paths: PathInfo[] = [];
  /** localized short labels for weakness / resistance pop-ups */
  labels = { weak: 'WEAK!', resist: 'RESIST', shift: 'SHIFT!', shield: 'SHIELD UP', summon: 'SUMMONS!', lucky: '✨ LUCKY ★+1!', slain: '💥 BOSS SLAIN!' };

  constructor(cv: HTMLCanvasElement) {
    this.cv = cv;
    this.g = cv.getContext('2d')!;
    this.buildEnemySprites();
    // Android Chrome drops 2D canvas GPU backings under memory pressure (fold/unfold, ads, tab switch).
    // The visible canvas comes back blank and every offscreen cache comes back transparent: rebuild them.
    cv.addEventListener('contextlost', (e) => { e.preventDefault(); this.cachesDirty = true; });
    cv.addEventListener('contextrestored', () => { this.cachesDirty = true; });
  }
  resize(W: number, H: number, board: { x: number; y: number; cs: number }) {
    if (W < 1 || H < 1) return; // hidden / collapsed iframe: keep the last good size (a 0px canvas makes drawImage throw)
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    if (W * H * dpr * dpr > MAX_BACKING_PX) dpr = Math.max(1, Math.sqrt(MAX_BACKING_PX / (W * H)));
    this.dpr = dpr;
    this.W = W; this.H = H;
    const bw = Math.round(W * dpr), bh = Math.round(H * dpr);
    if (this.cv.width !== bw) this.cv.width = bw;
    if (this.cv.height !== bh) this.cv.height = bh;
    this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px';
    this.bx = board.x; this.by = board.y; this.cs = board.cs;
    this.bg = null;
  }
  /** Every cached canvas must still hold its pixels; if the GPU dropped any of them, rebuild all. */
  private checkCaches() {
    this.frameN++;
    // isContextLost() is free; the 1px read-back sentinel (catches silent losses) runs every 300 ms of
    // wall time (v1.5.1: was every 45 frames, which took well over a second on a slow, large canvas)
    const now = performance.now();
    if (!this.cachesDirty && now - this.sentinelAt < 300 && !ctxLost(this.bg)) return;
    this.sentinelAt = now;
    let lost = this.cachesDirty || ctxLost(this.bg) || ctxLost(this.enemySpr['blot']);
    if (!lost) lost = !opaqueAt(this.bg, 2, 2) || !opaqueAt(this.enemySpr['blot'], ENEMY_SPR / 2, ENEMY_SPR / 2);
    if (!lost) return;
    this.cachesDirty = false;
    this.rebuilds++;
    this.enemySpr = {};
    this.buildEnemySprites();
    this.bg = null;
  }
  /** test hook: wipe every offscreen cache the way a GPU context loss does */
  debugLoseCaches() {
    for (const c of [this.bg, ...Object.values(this.enemySpr)]) c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }
  wx(x: number) { return this.bx + x * this.cs; }
  wy(y: number) { return this.by + y * this.cs; }
  /** screen -> grid index (or -1) */
  pick(sx: number, sy: number): number {
    const x = (sx - this.bx) / this.cs - 1, y = (sy - this.by) / this.cs - 1;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return -1;
    return Math.floor(y) * COLS + Math.floor(x);
  }
  cellScreen(idx: number): [number, number] { const [x, y] = cellCenter(idx); return [this.wx(x), this.wy(y)]; }

  // ---------------- enemy sprites ----------------
  buildEnemySprites() {
    const kinds: EnemyKind[] = ENEMY_KINDS;
    // v1.6.1 fix: hidden towers paint the foes they hit too (a missing tint sprite froze the frame loop)
    const cols: Col[] = ['R', 'B', 'Y', 'O', 'G', 'P', 'W', 'K', 'Z', 'Q', 'U', 'T', 'N'];
    for (const k of kinds) {
      const grey = document.createElement('canvas'); grey.width = grey.height = ENEMY_SPR;
      drawEnemyShape(grey.getContext('2d')!, k, ENEMY_SPR);
      this.enemySpr[k] = grey;
      for (const c of cols) {
        const tc = document.createElement('canvas'); tc.width = tc.height = ENEMY_SPR;
        const g = tc.getContext('2d')!;
        g.drawImage(grey, 0, 0);
        g.globalCompositeOperation = 'multiply';
        g.fillStyle = c === 'W' ? '#fff6c8' : c === 'K' ? '#7b45c4' : HEX[c];
        g.fillRect(0, 0, ENEMY_SPR, ENEMY_SPR);
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(grey, 0, 0);
        this.enemySpr[k + c] = tc;
      }
    }
  }

  // ---------------- events -> visuals ----------------
  consume(ev: Ev, game: Game) {
    switch (ev.t) {
      case 'boom':
        this.anim('burst', ev.x, ev.y, ev.r * 2.1, 0.32);
        this.burst(ev.x, ev.y, HEX[ev.col], 6, 2.2);
        this.shake(ev.col === 'R' ? 1.2 : 0.8);
        break;
      case 'beam':
        this.lines.push({ pts: [[ev.x1, ev.y1 - 0.2], [ev.x2, ev.y2]], col: '#7cc4ff', w: ev.w, t: 0, dur: 0.18, jag: false });
        this.anim('splash', ev.x2, ev.y2, 0.9, 0.25);
        break;
      case 'chain':
        this.lines.push({ pts: ev.pts, col: ev.col === 'O' ? '#ffb347' : '#fff07a', w: 0.08, t: 0, dur: 0.2, jag: true });
        for (const p of ev.pts.slice(1)) this.anim('zap', p[0], p[1], 0.8, 0.2);
        break;
      case 'pool': this.anim(ev.col === 'P' ? 'void' : 'splash', ev.x, ev.y, ev.r * 2, 0.4); break;
      case 'laser':
        for (const p of ev.pts) {
          this.lines.push({ pts: [[p[0], -1], [p[0], p[1]]], col: '#fffbe0', w: 0.16, t: 0, dur: 0.3, jag: false });
          this.anim('holy', p[0], p[1], 1.0, 0.35);
        }
        this.flash('#fffbe8', 0.12);
        break;
      case 'execute':
        this.anim('void', ev.x, ev.y, ev.boss ? 1.6 : 1.1, 0.35);
        if (!ev.boss) this.text(ev.x, ev.y - 0.4, '✕', '#c79bff', 0.8, 0.6);
        break;
      case 'dmg': {
        const base = ev.col === 'W' ? '#fffbe0' : ev.col === 'K' ? '#d4b0ff' : HEX[ev.col];
        const x = ev.x + (Math.random() - 0.5) * 0.16;
        // v1.2: numbers merge with a neighbour instead of stacking, and weakness hits give a small
        // gold spark + micro-shake so a hit still *feels* like a hit without covering the board.
        if (ev.fx === 1) {
          this.textNum(x, ev.y, ev.v, base, ev.crit ? 0.66 : 0.5, 0.8, '#fff4a8');
          if (ev.label) this.text(ev.x, ev.y - 0.42, this.labels.weak, '#ffe14d', 0.42, 0.9);
          this.burst(ev.x, ev.y, '#ffe14d', 3, 1.6);
          this.shake(0.9);
        } else if (ev.fx === 2) {
          this.textNum(x, ev.y, ev.v, '#8f94b8', 0.3, 0.55);
          if (ev.label) this.text(ev.x, ev.y - 0.38, this.labels.resist, '#aab0d8', 0.32, 0.8);
        } else this.textNum(x, ev.y, ev.v, base, ev.crit ? 0.56 : 0.34, 0.65);
        break;
      }
      case 'shieldbreak':
        this.anim('ring', ev.x, ev.y, 1.4, 0.35);
        this.burst(ev.x, ev.y, '#bff3ff', 16, 3.2);
        this.shake(2);
        break;
      case 'split':
        this.anim('splash', ev.x, ev.y, 1.1, 0.3);
        break;
      case 'bossphase': {
        const txt = ev.kind === 'shift' ? this.labels.shift : ev.kind === 'shield' ? this.labels.shield : this.labels.summon;
        const c = ev.col ? HEX[ev.col] : ev.kind === 'shield' ? '#9fe8ff' : '#ff7aa0';
        this.anim('ring', ev.x, ev.y, 3, 0.5);
        this.flash(c, 0.25); this.shake(5);
        if (ev.col) for (let i = 0; i < 3; i++) this.burst(ev.x, ev.y, c, 14, 4);
        this.banner(txt, c, 0.75, 1.3);
        break;
      }
      case 'kill': {
        const c = HEX[ev.col];
        this.burst(ev.x, ev.y, c, ev.kind === 'king' ? 40 : 12, 3.2);
        // v1.2 gold coin sparks on every kill: a killed foe pays out, so show it
        this.burst(ev.x, ev.y - 0.1, '#ffd84a', ENEMY[ev.kind].boss ? 10 : 4, 2.4);
        this.anim('splash', ev.x, ev.y, 0.9, 0.3);
        if (this.decals.length > 70) this.decals.shift();
        this.decals.push({ x: ev.x + (Math.random() - 0.5) * 0.2, y: ev.y + (Math.random() - 0.5) * 0.2, col: c, r: 0.22 + Math.random() * 0.16, rot: Math.random() * 6, t: 0 });
        break;
      }
      case 'bosskill':
        this.shake(10); this.flash('#ffffff', 0.55);
        this.anim('ring', ev.x, ev.y, 4, 0.6);
        for (const c of ['R', 'B', 'Y', 'O', 'G', 'P'] as Col[]) this.burst(ev.x, ev.y, HEX[c], 14, 5);
        // v1.8 last hit: gold + rainbow shock waves and a gold / shard shower over the whole board
        this.ring(ev.x, ev.y, 3.4, '#ffd84a', false, 0.7, 0.22);
        this.ring(ev.x, ev.y, 4.6, '', true, 0.9, 0.16, 0.12);
        this.shower(46);
        // center-of-board banner, queued so it never overlaps the next wave's banner and never clips
        this.banner(this.labels.slain, '#ffe14d', 0.9, 1.7, '#ff7a2a');
        break;
      case 'merge': {
        const [x, y] = cellCenter(ev.idx);
        const big = ev.kind === 'prism';
        if (ev.spin) {
          // v1.8 the result is revealed by the roulette (a light pop now, the big moment when it lands)
          this.roulettes = this.roulettes.filter(r => r.idx !== ev.idx);
          this.roulettes.push({ idx: ev.idx, uid: game.grid[ev.idx]?.id ?? -1, t: 0, dur: ROULETTE_T, spin: ev.spin, col: ev.col, tier: ev.tier, done: false });
          this.anim('ring', x, y, 1.6, 0.35);
          this.burst(x, y, HEX[ev.col], 10, 2.4);
          this.shake(2);
          break;
        }
        this.anim('ring', x, y, big ? 3.2 : 1.8, big ? 0.6 : 0.4);
        this.anim('sparkle', x, y - 0.2, big ? 2 : 1.3, 0.45);
        this.burst(x, y, HEX[ev.col], big ? 40 : 16, big ? 5 : 3);
        this.text(x, y - 0.6, '★' + ev.tier, '#ffe14d', big ? 0.7 : 0.5, 0.9);
        this.shake(big ? 8 : 3);
        this.flash(big ? '#ffffff' : HEX[ev.col], big ? 0.45 : 0.15);
        break;
      }
      case 'summon': {
        const [x, y] = cellCenter(ev.idx);
        this.anim('sparkle', x, y, 1.2, 0.35);
        this.burst(x, y, HEX[ev.col], 8, 2);
        break;
      }
      case 'invalid': break;
      case 'core':
        if (ev.guarded) {
          // v1.3.1 safety net: a bright shield pulse instead of the damage shake
          const [gx, gy] = this.corePos();
          this.flash('#8cf0ff', 0.35);
          this.anim('ring', gx, gy + 0.15, 4.6, 0.8);
          break;
        }
        this.shake(6); this.vignette = 1;
        { const [x, y] = this.corePos(); this.burst(x, y, '#ff5a5a', 14, 3); }
        break;
      case 'revive':
        this.flash('#bff7ff', 0.6); this.shake(6);
        { const [x, y] = this.corePos(); this.anim('ring', x, y, 5, 0.7); }
        break;
      case 'gold': break;
      case 'lucky': {
        // golden shock wave: the merge jumped one extra tier (v1.8: when a roulette spins, it waits for it to land)
        if (this.roulettes.some(r => r.idx === ev.idx && !r.done)) break;
        const [x, y] = cellCenter(ev.idx);
        this.luckyFx(x, y, ev.tier);
        break;
      }
      case 'jackpot': {
        if (this.roulettes.some(r => r.idx === ev.idx && !r.done)) break;
        const [x, y] = cellCenter(ev.idx);
        this.jackpotFx(x, y, ev.col);
        break;
      }
      case 'newcol': {
        // v1.8 first secondary / prism of a color this run: a light pillar over the tile
        const [x, y] = cellCenter(ev.idx);
        const c = ev.col === 'W' ? '#fffbe0' : ev.col === 'K' ? '#b07cff' : HEX[ev.col];
        this.pillars.push({ x, y, t: 0, dur: 1.5, col: c });
        this.ring(x, y, 2.6, c, false, 0.7, 0.16);
        this.burst(x, y - 0.4, c, 22, 3.6);
        break;
      }
      case 'unlock': {
        const [x, y] = cellCenter(ev.idx);
        this.anim('ring', x, y, 2.6, 0.5);
        this.anim('sparkle', x, y, 1.6, 0.5);
        this.burst(x, y, '#ffe9a0', 28, 3.5);
        this.burst(x, y, '#7fe9ff', 14, 2.5);
        this.shake(4);
        break;
      }
      case 'mint': {
        const [x, y] = cellCenter(ev.idx);
        this.text(x, y - 0.55, `+${ev.v}`, '#ffd84a', 0.46, 1.2, '#a86b00');
        this.burst(x, y - 0.1, '#ffd84a', 12, 2.6);
        break;
      }
      case 'buy': {
        const [x, y] = cellCenter(ev.idx);
        this.anim('sparkle', x, y, 1.4, 0.4);
        this.anim('ring', x, y, 1.4, 0.35);
        this.burst(x, y, HEX[ev.col], 12, 2.4);
        break;
      }
      case 'reroll': break;
    }
    void game;
  }
  anim(kind: string, x: number, y: number, scale: number, dur: number) {
    if (this.anims.length > 120) this.anims.shift();
    this.anims.push({ kind, x, y, scale, t: 0, dur, rot: Math.random() * 6.28 });
  }
  burst(x: number, y: number, col: string, n: number, spd: number) {
    for (let i = 0; i < n; i++) {
      if (this.parts.length > 500) this.parts.shift();
      const a = Math.random() * Math.PI * 2, v = spd * (0.3 + Math.random() * 0.7);
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 0, max: 0.35 + Math.random() * 0.4, col, size: 0.05 + Math.random() * 0.07, g: 6 });
    }
  }
  text(x: number, y: number, s: string, col: string, size: number, dur: number, glow?: string) {
    if (this.txts.length > 80) this.txts.shift();
    this.txts.push({ x, y, s, col, t: 0, dur, size, glow });
  }
  /** same as text() but a number that folds into a very young, nearby number of the same colour */
  textNum(x: number, y: number, v: number, col: string, size: number, dur: number, glow?: string) {
    for (const tx of this.txts) {
      if (tx.num === undefined || tx.col !== col || tx.t > 0.24) continue;
      if (Math.abs(tx.x - x) > 0.5 || Math.abs(tx.y - y) > 0.5) continue;
      tx.num += v; tx.s = String(tx.num); tx.t = 0; tx.dur = Math.max(tx.dur, dur); tx.size = Math.max(tx.size, size);
      return;
    }
    if (this.txts.length > 60) this.txts.shift();
    this.txts.push({ x, y, s: String(v), col, t: 0, dur, size, glow, num: v });
  }
  corePos(): [number, number] { const p = this.paths[0]?.pts; if (!p) return [6.5, 6.75]; const l = p[p.length - 1]; return [l[0], l[1]]; }
  shake(a: number) { this.shakeA = Math.min(14, Math.max(this.shakeA, a)); }
  /** v1.8 expanding shock-wave ring (world units); rainbow = six colored arcs */
  ring(x: number, y: number, r: number, col: string, rainbow: boolean, dur: number, w: number, delay = 0) {
    if (this.rings.length > 24) this.rings.shift();
    this.rings.push({ x, y, r, col, rainbow, dur, w, t: -delay, delay });
  }
  /** v1.8 gold coins + cyan shards raining over the board */
  shower(n: number) {
    for (let i = 0; i < n; i++) {
      if (this.parts.length > 500) this.parts.shift();
      const shard = i % 3 === 0;
      this.parts.push({ x: 0.6 + Math.random() * (WORLD_W - 1.2), y: -0.2 - Math.random() * 1.2, vx: (Math.random() - 0.5) * 0.8, vy: 1 + Math.random() * 2, life: 0, max: 1.3 + Math.random() * 0.8, col: shard ? '#7fe9ff' : '#ffd84a', size: shard ? 0.1 : 0.12, g: 3.2 });
    }
  }
  /** v1.8 Lucky Merge result: hit flash, gold + rainbow double shock wave, star / spark shards, a light shake, big banner */
  luckyFx(x: number, y: number, tier: number) {
    this.ring(x, y, 3.2, '#ffd84a', false, 0.6, 0.2);
    this.ring(x, y, 4.4, '', true, 0.8, 0.14, 0.1);
    this.anim('holy', x, y, 2.2, 0.5);
    this.anim('sparkle', x, y - 0.2, 2, 0.5);
    this.burst(x, y, '#ffd84a', 40, 5.5);
    this.burst(x, y, '#fff6c0', 16, 3);
    for (const c of RAINBOW) this.burst(x, y, c, 4, 4.5);
    this.flash('#ffe9a0', 0.4); this.shake(6);
    this.text(x, y - 0.65, '★' + tier, '#ffe14d', 0.6, 1.0);
    this.banner(this.labels.lucky, '#ffd84a', 0.85, 1.4, '#ff9a2a');
  }
  /** v1.8 hidden jackpot: the merged tower turned into a hidden tower (the banner text comes from main.ts) */
  jackpotFx(x: number, y: number, col: Col) {
    this.ring(x, y, 3.6, HEX[col], false, 0.7, 0.22);
    this.ring(x, y, 5, '', true, 1, 0.16, 0.12);
    this.pillars.push({ x, y, t: 0, dur: 1.4, col: HEX[col] });
    for (const c of RAINBOW) this.burst(x, y, c, 8, 5);
    this.burst(x, y, '#ffffff', 20, 3.5);
    this.flash('#ffffff', 0.5); this.shake(8);
  }
  flash(col: string, a: number) { this.flashCol = col; this.flashA = Math.max(this.flashA, a); }

  // ---------------- background ----------------
  buildBg(game: Game) {
    this.paths = game.paths;
    this.bgMap = game.map.id;
    const c = document.createElement('canvas');
    c.width = this.cv.width; c.height = this.cv.height;
    c.addEventListener('contextlost', () => { this.cachesDirty = true; });
    const g = c.getContext('2d')!;
    g.scale(this.dpr, this.dpr);
    const grd = g.createLinearGradient(0, 0, 0, this.H);
    // v1.5.1 holiday: a winter night sky (deep navy -> ice blue) instead of the violet dusk
    if (this.winter) { grd.addColorStop(0, '#0a1432'); grd.addColorStop(0.6, '#173a66'); grd.addColorStop(1, '#2f6596'); }
    else { grd.addColorStop(0, '#1b1838'); grd.addColorStop(1, '#2a1f4a'); }
    g.fillStyle = grd; g.fillRect(0, 0, this.W, this.H);
    // soft paint blobs
    const cols = ['#ff4b4b', '#3c8cff', '#ffd23c', '#36d36a', '#a65cff', '#ff9630'];
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26; i++) {
      const x = rnd() * this.W, y = rnd() * this.H, r = 30 + rnd() * 140;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      const bc = this.winter ? (i % 3 ? '#bfe8ff' : cols[i % cols.length]) : cols[i % cols.length];
      rg.addColorStop(0, bc + (this.winter ? '16' : '22')); rg.addColorStop(1, bc + '00');
      g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const cs = this.cs;
    // board slab
    g.save();
    g.shadowColor = '#0008'; g.shadowBlur = cs * 0.4; g.shadowOffsetY = cs * 0.12;
    rr(g, this.wx(0.05), this.wy(0.05), cs * (WORLD_W - 0.1), cs * (WORLD_H - 0.1), cs * 0.4);
    g.fillStyle = this.winter ? '#29304e' : '#2b2d4a'; g.fill();
    g.restore();
    if (this.winter) {
      // frost rim on the slab
      rr(g, this.wx(0.05), this.wy(0.05), cs * (WORLD_W - 0.1), cs * (WORLD_H - 0.1), cs * 0.4);
      g.lineWidth = Math.max(1.5, cs * 0.05); g.strokeStyle = '#dff4ff55'; g.stroke();
    }
    if (this.holidayFrame) {
      // reward: candy-cane frame around the board (red / white dashes + a thin gold line)
      rr(g, this.wx(0.02), this.wy(0.02), cs * (WORLD_W - 0.04), cs * (WORLD_H - 0.04), cs * 0.42);
      g.lineWidth = Math.max(3, cs * 0.09); g.strokeStyle = '#f4f8ff'; g.stroke();
      g.setLineDash([cs * 0.28, cs * 0.28]); g.strokeStyle = '#e8344a'; g.stroke(); g.setLineDash([]);
      g.lineWidth = Math.max(1, cs * 0.02); g.strokeStyle = '#ffd84a'; g.stroke();
    }
    // path lanes
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const [lw, col] of [[0.92, '#1d1e33'], [0.78, '#4b4f72'], [0.5, '#575c84']] as [number, string][]) {
      for (const p of game.paths) {
        g.beginPath();
        p.pts.forEach(([x, y], i) => i ? g.lineTo(this.wx(x), this.wy(y)) : g.moveTo(this.wx(x), this.wy(y)));
        g.strokeStyle = col; g.lineWidth = cs * lw; g.stroke();
      }
    }
    // tiles (cells under a path are lane, not buildable)
    for (let i = 0; i < COLS * ROWS; i++) {
      if (game.blocked[i]) continue;
      const [x, y] = cellCenter(i);
      const c0 = (i % COLS + Math.floor(i / COLS)) % 2;
      rr(g, this.wx(x - 0.46), this.wy(y - 0.46), cs * 0.92, cs * 0.92, cs * 0.16);
      if (game.boost[i]) {
        const lg = g.createLinearGradient(this.wx(x - 0.46), this.wy(y - 0.46), this.wx(x + 0.46), this.wy(y + 0.46));
        lg.addColorStop(0, '#6a4fb0'); lg.addColorStop(0.5, '#3e6fb8'); lg.addColorStop(1, '#2f9a8a');
        g.fillStyle = lg; g.fill();
        g.lineWidth = Math.max(2, cs * 0.05); g.strokeStyle = '#ffe9a0'; g.stroke();
        // prism diamond mark in the tile corner
        const dx = this.wx(x + 0.3), dy = this.wy(y - 0.3), ds = cs * 0.1;
        g.beginPath(); g.moveTo(dx, dy - ds); g.lineTo(dx + ds * 0.75, dy); g.lineTo(dx, dy + ds); g.lineTo(dx - ds * 0.75, dy); g.closePath();
        g.fillStyle = '#fff6cf'; g.fill();
      } else { g.fillStyle = this.winter ? (c0 ? '#3c486c' : '#445178') : (c0 ? '#3d4166' : '#434870'); g.fill(); }
      rr(g, this.wx(x - 0.46), this.wy(y - 0.46), cs * 0.92, cs * 0.22, cs * 0.16);
      g.fillStyle = this.winter ? '#e6f6ff1f' : '#ffffff10'; g.fill();
      if (this.winter && !game.boost[i]) {
        // a frosted corner (thin, stays out of the tower's way)
        g.beginPath(); g.moveTo(this.wx(x - 0.4), this.wy(y + 0.26)); g.quadraticCurveTo(this.wx(x - 0.4), this.wy(y + 0.4), this.wx(x - 0.26), this.wy(y + 0.4));
        g.lineWidth = Math.max(1, cs * 0.03); g.strokeStyle = '#e6f6ff40'; g.stroke();
      }
    }
    this.bg = c;
  }

  // ---------------- frame ----------------
  draw(game: Game, vs: ViewState, dt: number) {
    this.t += dt;
    const g = this.g, cs = this.cs;
    if ((g as unknown as { isContextLost?: () => boolean }).isContextLost?.()) { this.cachesDirty = true; return; }
    if (this.W < 1 || this.H < 1) return;
    this.checkCaches();
    if (!this.bg || this.bgMap !== game.map.id || this.bg.width !== this.cv.width || this.bg.height !== this.cv.height) this.buildBg(game);
    // Always start from a clean, opaque frame. (v1.1.0 relied on the cached background to overwrite the
    // previous frame; when that cache lost its pixels nothing was ever cleared and frames piled up:
    // white-out from the boss flash, black trays and blobs behind text, smeared towers.)
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.shadowBlur = 0; g.shadowColor = 'transparent';
    g.fillStyle = '#1b1838'; g.fillRect(0, 0, this.cv.width, this.cv.height);
    g.drawImage(this.bg!, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // shake
    this.shakeA = Math.max(0, this.shakeA - dt * 30);
    if (this.shakeA > 0.2) g.translate((Math.random() - 0.5) * this.shakeA, (Math.random() - 0.5) * this.shakeA);

    // path direction chevrons
    g.save();
    g.globalAlpha = 0.35;
    g.fillStyle = '#9aa0d0';
    for (const p of game.paths) for (let s = (this.t * 0.8) % 1; s < p.len; s += 1) {
      const [x, y, a] = pathAt(p, s);
      g.save(); g.translate(this.wx(x), this.wy(y)); g.rotate(a);
      g.beginPath(); g.moveTo(cs * 0.1, 0); g.lineTo(-cs * 0.06, -cs * 0.1); g.lineTo(-cs * 0.06, cs * 0.1); g.closePath(); g.fill();
      g.restore();
    }
    g.restore();

    // paint decals on the path
    for (const d of this.decals) {
      d.t += dt;
      const a = Math.max(0, 1 - d.t / 40);
      if (a <= 0) continue;
      g.globalAlpha = 0.55 * a;
      g.fillStyle = d.col;
      splat(g, this.wx(d.x), this.wy(d.y), d.r * cs, d.rot);
    }
    this.decals = this.decals.filter(d => d.t < 40);
    g.globalAlpha = 1;

    // tile tints under towers
    for (let i = 0; i < game.grid.length; i++) {
      const u = game.grid[i]; if (!u) continue;
      const [x, y] = cellCenter(i);
      g.globalAlpha = 0.28 + 0.06 * u.tier;
      rr(g, this.wx(x - 0.46), this.wy(y - 0.46), cs * 0.92, cs * 0.92, cs * 0.16);
      g.fillStyle = u.col === 'J' ? `hsl(${(this.t * 120) % 360},80%,60%)` : HEX[u.col]; g.fill();
      g.globalAlpha = 1;
    }

    // v1.3 locked prism tiles (live, so unlocking needs no background rebuild) and unlocked bonus tiles
    this.drawLockedTiles(game);
    // v1.3 conduit beams between support modules and the towers they feed
    this.drawConduits(game, vs);

    // Prism tiles shimmer
    for (const i of game.map.boost) {
      const [x, y] = cellCenter(i);
      const k = (this.t * 0.6 + i * 0.37) % 1;
      g.save();
      rr(g, this.wx(x - 0.46), this.wy(y - 0.46), cs * 0.92, cs * 0.92, cs * 0.16); g.clip();
      g.globalAlpha = 0.35; g.strokeStyle = '#ffffff'; g.lineWidth = cs * 0.12;
      const ox = this.wx(x - 0.9 + k * 1.8);
      g.beginPath(); g.moveTo(ox, this.wy(y + 0.6)); g.lineTo(ox + cs * 0.6, this.wy(y - 0.6)); g.stroke();
      g.restore();
    }
    // tray: upcoming enemies of this wave
    this.drawTray(game);
    // portal & core
    for (const p of game.paths) this.drawPortal(p);
    this.drawCore(game);

    // pools
    for (const p of game.pools) {
      const a = Math.min(1, p.t / 0.4, (p.t0 - p.t) / 0.15 + 0.2);
      g.globalAlpha = 0.45 * a;
      g.beginPath(); g.arc(this.wx(p.x), this.wy(p.y), p.r * cs, 0, Math.PI * 2);
      g.fillStyle = p.col === 'G' ? '#36d36a' : '#5b2a9a'; g.fill();
      g.globalAlpha = 0.9 * a;
      g.lineWidth = 2; g.strokeStyle = p.col === 'G' ? '#a6ffbf' : '#c79bff'; g.stroke();
      if (p.col === 'P') {
        const f = FX_ROWS.void; const fr = Math.floor(this.t * 14) % f.frames;
        g.save(); g.translate(this.wx(p.x), this.wy(p.y)); g.rotate(-this.t * 4);
        const s = p.r * cs * 1.6;
        g.drawImage(IMG.fx, fr * FX_SIZE, f.row * FX_SIZE, FX_SIZE, FX_SIZE, -s / 2, -s / 2, s, s);
        g.restore();
      } else {
        for (let k = 0; k < 4; k++) {
          const ang = k * 1.6 + this.t * 2, rr2 = ((this.t * 0.7 + k * 0.25) % 1);
          g.beginPath(); g.arc(this.wx(p.x + Math.cos(ang) * p.r * 0.5), this.wy(p.y + Math.sin(ang) * p.r * 0.5) - rr2 * cs * 0.3, cs * 0.05 * (1 - rr2), 0, 7);
          g.fillStyle = '#d6ffe0'; g.fill();
        }
      }
      g.globalAlpha = 1;
    }

    // selected range (v1.4: plus the hovered tower's range on desktop, drawn lighter)
    const hov = vs.hover ?? -1;
    const rangeAt = (idx: number, strong: boolean) => {
      const u = game.grid[idx]; if (!u) return;
      const [x, y] = cellCenter(idx);
      const r = Math.min(game.unitRange(u, idx), 12);
      const c = u.col === 'J' ? '#ffffff' : HEX[u.col];
      g.beginPath(); g.arc(this.wx(x), this.wy(y), r * cs, 0, 7);
      g.fillStyle = c + (strong ? '22' : '14'); g.fill();
      g.setLineDash([6, 6]); g.lineWidth = strong ? 2 : 1.5; g.strokeStyle = c + (strong ? 'aa' : '77'); g.stroke(); g.setLineDash([]);
    };
    if (vs.selected >= 0 && game.grid[vs.selected]) rangeAt(vs.selected, true);
    if (!vs.drag && hov >= 0 && hov !== vs.selected && game.grid[hov] && vs.selected < 0) rangeAt(hov, false);

    // drag target highlights (v1.4: a selected tower previews its drop on the hovered cell the same way)
    const pv: { from: number; over: number } | null = vs.drag
      ? { from: vs.drag.from, over: vs.drag.over }
      : vs.selected >= 0 && game.grid[vs.selected] && hov >= 0 && hov !== vs.selected ? { from: vs.selected, over: hov } : null;
    if (pv) {
      const a = game.grid[pv.from];
      for (let i = 0; i < game.grid.length; i++) {
        if (i === pv.from) continue;
        const b = game.grid[i];
        const [x, y] = cellCenter(i);
        const res = a && b ? mergeResult(a.col, a.tier, b.col, b.tier) : null;
        if (res) {
          const pulse = 0.6 + 0.4 * Math.sin(this.t * 10);
          rr(g, this.wx(x - 0.48), this.wy(y - 0.48), cs * 0.96, cs * 0.96, cs * 0.18);
          g.lineWidth = 3 + (i === pv.over ? 3 : 0); g.strokeStyle = res.col === 'W' || res.col === 'J' ? '#ffffff' : HEX[res.col];
          g.globalAlpha = pulse; g.stroke(); g.globalAlpha = 1;
        } else if (i === pv.over) {
          rr(g, this.wx(x - 0.48), this.wy(y - 0.48), cs * 0.96, cs * 0.96, cs * 0.18);
          g.lineWidth = 2; g.strokeStyle = game.locked[i] || game.blocked[i] ? '#ff6b6b88' : '#ffffff66'; g.stroke();
        }
      }
      if (a && pv.over >= 0 && pv.over !== pv.from && !game.locked[pv.over] && !game.blocked[pv.over]) {
        const b = game.grid[pv.over];
        if (!b || !mergeResult(a.col, a.tier, b.col, b.tier)) this.drawSynergyPreview(game, a.col, a.tier, pv.from, pv.over);
      }
    }

    // units (row order for overlap)
    for (let i = 0; i < game.grid.length; i++) {
      const u = game.grid[i]; if (!u) continue;
      if (vs.drag && vs.drag.from === i) {
        const [x, y] = cellCenter(i);
        g.globalAlpha = 0.25; this.drawUnit(u.col, u.tier, this.wx(x), this.wy(y), cs, 0, 0, u.id); g.globalAlpha = 1;
        continue;
      }
      const [x, y] = cellCenter(i);
      const bornK = Math.min(1, (game.time - u.born) / 0.25);
      const pop = bornK < 1 ? 0.6 + 0.4 * easeOutBack(bornK) : 1;
      this.drawUnit(u.col, u.tier, this.wx(x), this.wy(y), cs * pop, u.kick, u.flash, u.id, game.hasteAura[i] > 0 || game.comboBuffT > 0 || game.counterT > 0, u.col === 'J' ? 1 : game.bpLv(u.col));
    }

    // v1.8 light pillars (first color of a run, hidden jackpot) and merge roulettes over their tiles
    this.drawPillars(dt);

    // projectiles
    for (const p of game.projs) {
      const x = this.wx(p.x), y = this.wy(p.y);
      const rg = g.createRadialGradient(x, y, 0, x, y, cs * 0.25);
      rg.addColorStop(0, '#fff6c0'); rg.addColorStop(0.4, '#ff8a3c'); rg.addColorStop(1, '#ff3b3b00');
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, cs * 0.25, 0, 7); g.fill();
      if (Math.random() < 0.5) this.parts.push({ x: p.x, y: p.y, vx: 0, vy: -0.3, life: 0, max: 0.25, col: '#ff9a3c', size: 0.06, g: 0 });
    }

    // enemies
    const es = game.enemies.filter(e => e.alive && e.s > 0).sort((a, b) => a.y - b.y);
    for (const e of es) this.drawEnemy(e);

    // lines (beams / chains / lasers)
    g.lineCap = 'round';
    for (const l of this.lines) {
      l.t += dt;
      const a = 1 - l.t / l.dur;
      if (a <= 0) continue;
      const pts = l.jag ? jagged(l.pts) : l.pts;
      for (const pass of [0, 1]) {
        g.beginPath();
        pts.forEach(([x, y], i) => i ? g.lineTo(this.wx(x), this.wy(y)) : g.moveTo(this.wx(x), this.wy(y)));
        g.globalAlpha = a * (pass ? 1 : 0.4);
        g.strokeStyle = pass ? '#ffffff' : l.col;
        g.lineWidth = l.w * cs * (pass ? 0.35 : 1.6);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
    this.lines = this.lines.filter(l => l.t < l.dur);

    // sprite anims
    for (const a of this.anims) {
      a.t += dt;
      const f = FX_ROWS[a.kind];
      const k = a.t / a.dur;
      if (k >= 1 || !f) continue;
      const fr = Math.min(f.frames - 1, Math.floor(k * f.frames));
      const s = a.scale * cs;
      g.save(); g.translate(this.wx(a.x), this.wy(a.y)); g.rotate(a.rot);
      g.globalAlpha = 1 - k * 0.3;
      g.drawImage(IMG.fx, fr * FX_SIZE, f.row * FX_SIZE, FX_SIZE, FX_SIZE, -s / 2, -s / 2, s, s);
      g.restore();
    }
    this.anims = this.anims.filter(a => a.t < a.dur);
    this.drawRings(dt);

    // particles
    for (const p of this.parts) {
      p.life += dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      const k = 1 - p.life / p.max;
      if (k <= 0) continue;
      g.globalAlpha = k; g.fillStyle = p.col;
      g.fillRect(this.wx(p.x) - p.size * cs / 2, this.wy(p.y) - p.size * cs / 2, p.size * cs * k + 1, p.size * cs * k + 1);
    }
    g.globalAlpha = 1;
    this.parts = this.parts.filter(p => p.life < p.max);

    // floating texts
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineJoin = 'round'; g.miterLimit = 2;
    for (const tx of this.txts) {
      tx.t += dt;
      const k = tx.t / tx.dur; if (k >= 1) continue;
      const sz = tx.size * cs * (k < 0.15 ? 0.6 + k / 0.15 * 0.5 : 1.1 - (k - 0.15) * 0.15);
      g.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      this.outlinedText(tx.s, this.wx(tx.x), this.wy(tx.y - k * 0.6), sz, tx.col, tx.glow);
    }
    g.globalAlpha = 1;
    this.txts = this.txts.filter(t => t.t < t.dur);
    this.drawBanner(dt);
    // v1.8 roulettes on top of texts and banners: the reel is the moment to watch
    this.drawRoulettes(game, dt);

    // dragged unit on top (v1.4: the merge / fusion preview also follows a click-selected tower)
    if (vs.drag) {
      const u = game.grid[vs.drag.from];
      if (u) this.drawUnit(u.col, u.tier, vs.drag.sx, vs.drag.sy + cs * 0.2, cs * 1.2, 0, 0, u.id);
    }
    if (pv) {
      const u = game.grid[pv.from];
      if (u && pv.over >= 0 && game.grid[pv.over]) {
        const b = game.grid[pv.over]!;
        const res = mergeResult(u.col, u.tier, b.col, b.tier);
        if (res) {
          const [x, y] = this.cellScreen(pv.over);
          g.globalAlpha = 0.85;
          this.drawUnit(res.col, res.tier, x + cs * 0.55, y - cs * 0.55, cs * 0.55, 0, 0.6, 0);
          g.globalAlpha = 1;
          // v1.3 merge / fusion preview label: "R + Y → O", "★2 + ★2 → ★3"
          const code = (c: Col) => isSupport(c) ? SUPPORT[c as 'A' | 'L' | 'M'].code : c === 'J' ? '◆' : c;
          const lbl = res.kind === 'tier' || u.col === b.col
            ? `★${u.tier} + ★${b.tier} → ★${res.tier}`
            : `${code(u.col)}${u.col === 'J' ? '' : '★' + u.tier} + ${code(b.col)}${b.col === 'J' ? '' : '★' + b.tier} → ${code(res.col)}★${res.tier}`;
          g.textAlign = 'center'; g.textBaseline = 'middle';
          this.outlinedText(lbl, x, y - cs * 1.08, cs * 0.3, res.col === 'W' || res.col === 'J' || res.col === 'K' ? '#ffffff' : HEX[res.col]);
        }
      }
    }

    // v1.8 drag guide: dotted arrow to the merge partner + destination highlight (tutorial and idle early waves)
    const gd = vs.finger || vs.guide;
    if (gd && game.grid[gd.a] && game.grid[gd.b]) this.drawMergeGuide(gd.a, gd.b);
    // tutorial finger
    if (vs.finger) {
      const [ax, ay] = this.cellScreen(vs.finger.a);
      const [bx, by] = this.cellScreen(vs.finger.b);
      const k = (this.t % 1.8) / 1.8;
      const m = k < 0.15 ? 0 : k > 0.75 ? 1 : easeInOut((k - 0.15) / 0.6);
      const x = ax + (bx - ax) * m, y = ay + (by - ay) * m;
      if (k > 0.1 && k < 0.85) { g.globalAlpha = 0.5; this.drawGhostTrail(ax, ay, x, y); g.globalAlpha = 1; }
      this.drawFinger(x, y, k < 0.12 || k > 0.8);
    }
    // vs.fingerPt (pointing at a DOM button) is drawn as a DOM overlay above the button by main.ts

    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // core hit vignette
    if (this.vignette > 0) {
      this.vignette = Math.max(0, this.vignette - dt * 2);
      const rg = g.createRadialGradient(this.W / 2, this.H / 2, Math.min(this.W, this.H) * 0.3, this.W / 2, this.H / 2, Math.max(this.W, this.H) * 0.75);
      rg.addColorStop(0, '#ff000000'); rg.addColorStop(1, `rgba(255,40,40,${0.45 * this.vignette})`);
      g.fillStyle = rg; g.fillRect(0, 0, this.W, this.H);
    }
    if (this.flashA > 0) {
      g.globalAlpha = this.flashA; g.fillStyle = this.flashCol; g.fillRect(0, 0, this.W, this.H); g.globalAlpha = 1;
      this.flashA = Math.max(0, this.flashA - dt * 2.5);
    }
    this.drawSnow(dt);
  }

  /**
   * v1.5.1 holiday snow: a screen-fixed layer separate from `parts`, one pass at the end of draw().
   * 40-60 flakes by screen width (30 on phones), kept in one Float32Array that is only rebuilt on resize.
   */
  private drawSnow(dt: number) {
    if (!this.winter) { this.snowCount = 0; return; }
    const W = this.W, H = this.H;
    const n = W < 700 || Math.min(W, H) < 500 ? 30 : Math.max(40, Math.min(60, Math.round(W / 24)));
    const S = 5;
    if (this.snow.length !== n * S) {
      this.snow = new Float32Array(n * S);
      for (let i = 0; i < n; i++) {
        const o = i * S;
        this.snow[o] = Math.random() * W; this.snow[o + 1] = Math.random() * H;
        this.snow[o + 2] = 14 + Math.random() * 26; this.snow[o + 3] = 1.2 + Math.random() * 2.3; this.snow[o + 4] = Math.random() * 6.28;
      }
    }
    const g = this.g, sn = this.snow;
    g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff'; g.lineWidth = 1;
    for (let i = 0; i < n; i++) {
      const o = i * S;
      sn[o + 1] += sn[o + 2] * dt;
      sn[o + 4] += dt * 0.9;
      if (sn[o + 1] > H + 6) { sn[o + 1] = -6; sn[o] = Math.random() * W; }
      const x = sn[o] + Math.sin(sn[o + 4]) * 8, y = sn[o + 1], r = sn[o + 3];
      g.globalAlpha = 0.35 + 0.1 * (r - 1.2);
      if (i % 5 === 0) {
        // a small six-pointed crystal
        g.beginPath();
        for (let k = 0; k < 3; k++) { const a = sn[o + 4] * 0.3 + k * Math.PI / 3, dx = Math.cos(a) * r * 1.6, dy = Math.sin(a) * r * 1.6; g.moveTo(x - dx, y - dy); g.lineTo(x + dx, y + dy); }
        g.stroke();
      } else g.fillRect(x - r / 2, y - r / 2, r, r);
    }
    g.globalAlpha = 1;
    this.snowCount = n;
  }

  /** outlined label kept fully inside the board horizontally (shrinks if it would not fit) */
  outlinedText(s: string, x: number, y: number, sz: number, col: string, glow?: string) {
    const g = this.g;
    const maxW = this.cs * (WORLD_W - 0.3);
    g.font = `${Math.round(sz)}px Jua, sans-serif`;
    let w = g.measureText(s).width;
    if (w > maxW) { sz *= maxW / w; g.font = `${Math.round(sz)}px Jua, sans-serif`; w = maxW; }
    const lo = this.wx(0.15) + w / 2, hi = this.wx(WORLD_W - 0.15) - w / 2;
    x = lo <= hi ? Math.max(lo, Math.min(hi, x)) : this.wx(WORLD_W / 2);
    g.lineJoin = 'round'; g.miterLimit = 2;
    g.lineWidth = Math.max(2, sz * 0.16); g.strokeStyle = '#1a1530';
    if (glow) { g.save(); g.shadowColor = glow; g.shadowBlur = sz * 0.6; g.strokeText(s, x, y); g.restore(); }
    g.strokeText(s, x, y);
    g.fillStyle = col; g.fillText(s, x, y);
  }
  /** queue a center-of-board announcement; a newer one makes the current one fade out quickly instead of overlapping */
  banner(s: string, col: string, size: number, dur: number, glow?: string) {
    const last = this.banners[this.banners.length - 1];
    if (last && last.s === s && last.t < 0.2) return;
    if (this.banners.length >= 4) this.banners.splice(1, 1);
    this.banners.push({ s, col, size, dur, t: 0, glow });
  }
  private drawBanner(dt: number) {
    const b = this.banners[0];
    if (!b) return;
    // something is waiting: let this one finish its pop-in, then fade it out fast
    if (this.banners.length > 1) b.dur = Math.min(b.dur, Math.max(b.t + 0.18, 0.55));
    b.t += dt;
    const k = b.t / b.dur;
    if (k >= 1) { this.banners.shift(); return; }
    const g = this.g;
    const sz = b.size * this.cs * (k < 0.12 ? 0.6 + k / 0.12 * 0.5 : 1.1 - (k - 0.12) * 0.12);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.globalAlpha = k > 0.75 ? (1 - k) / 0.25 : 1;
    this.outlinedText(b.s, this.wx(WORLD_W / 2), this.wy(3.6 - k * 0.3), sz, b.col, b.glow);
    g.globalAlpha = 1;
  }

  /** v1.8 curved dotted arrow from tower a to its merge partner b, a ring on a and a pulsing highlight on b */
  drawMergeGuide(a: number, b: number) {
    const g = this.g, cs = this.cs;
    const [ax, ay] = this.cellScreen(a), [bx, by] = this.cellScreen(b);
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 6);
    // destination: glowing frame + soft fill
    g.save();
    rr(g, bx - cs * 0.5, by - cs * 0.5, cs, cs, cs * 0.18);
    g.fillStyle = `rgba(255,225,77,${0.12 + 0.12 * pulse})`; g.fill();
    g.shadowColor = '#ffe14d'; g.shadowBlur = cs * 0.35 * (0.6 + 0.4 * pulse);
    g.lineWidth = Math.max(2.5, cs * 0.07); g.strokeStyle = '#ffe14d'; g.stroke();
    g.restore();
    // source: a thin ring
    g.beginPath(); g.arc(ax, ay, cs * 0.46, 0, 7); g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,0.7)'; g.stroke();
    // the arrow: a quadratic curve bowed upward, dashes flowing toward the target
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1;
    const bow = Math.min(cs * 0.9, d * 0.35);
    const cx = mx + (dy / d) * bow * (dx >= 0 ? -1 : 1), cy = my - Math.abs(dx / d) * bow;
    const end = 0.42 * cs; // stop short of the target center
    const tx = bx - (bx - cx) / Math.hypot(bx - cx, by - cy) * end, ty = by - (by - cy) / Math.hypot(bx - cx, by - cy) * end;
    g.save();
    g.lineCap = 'round';
    g.setLineDash([cs * 0.16, cs * 0.12]); g.lineDashOffset = -this.t * cs * 1.2;
    g.beginPath(); g.moveTo(ax, ay); g.quadraticCurveTo(cx, cy, tx, ty);
    g.lineWidth = Math.max(5, cs * 0.13); g.strokeStyle = 'rgba(26,21,48,0.75)'; g.stroke();
    g.lineWidth = Math.max(3, cs * 0.075); g.strokeStyle = '#ffe14d'; g.stroke();
    g.setLineDash([]);
    // arrowhead along the curve's end tangent
    const ang = Math.atan2(ty - cy, tx - cx), h = cs * 0.3;
    g.beginPath();
    g.moveTo(tx + Math.cos(ang) * h * 0.35, ty + Math.sin(ang) * h * 0.35);
    g.lineTo(tx + Math.cos(ang + 2.5) * h, ty + Math.sin(ang + 2.5) * h);
    g.lineTo(tx + Math.cos(ang - 2.5) * h, ty + Math.sin(ang - 2.5) * h);
    g.closePath();
    g.fillStyle = '#ffe14d'; g.strokeStyle = '#1a1530'; g.lineWidth = 2; g.fill(); g.stroke();
    g.restore();
  }
  /** v1.8 roulette: a slot window over the tile cycling ★+1 / hidden silhouettes / ★, slowing down onto the result */
  private drawRoulettes(game: Game, dt: number) {
    if (!this.roulettes.length) return;
    const g = this.g, cs = this.cs;
    const SYMS: ('star' | 'plain' | Col)[] = ['star', 'Z', 'plain', 'Q', 'star', 'U', 'plain', 'T', 'star', 'N'];
    for (const r of this.roulettes) {
      r.t += dt;
      const u = game.grid[r.idx];
      if (!u || u.id !== r.uid) r.t = Math.max(r.t, r.dur); // merged again / moved: land at once
      const k = Math.min(1, r.t / r.dur);
      if (k >= 1 && !r.done) { r.done = true; this.landRoulette(r); continue; }
      if (r.done) continue;
      const [x, y] = this.cellScreen(r.idx);
      const w = cs * 1.05, h = cs * 0.62, top = y - cs * 0.78;
      // the final symbol for the outcome; the reel decelerates onto it (ease-out cubic)
      const fin = r.spin === 'star' ? 0 : r.spin === 'hidden' ? Math.max(1, SYMS.indexOf(r.col)) : 2;
      const steps = 18 + fin;
      const pos = steps * (1 - Math.pow(1 - k, 3));
      const i0 = Math.floor(pos), frac = pos - i0;
      g.save();
      rr(g, x - w / 2, top, w, h, h * 0.3);
      g.fillStyle = '#140f2ee8'; g.fill();
      g.lineWidth = Math.max(2, cs * 0.05); g.strokeStyle = `hsl(${(this.t * 300) % 360},90%,65%)`; g.stroke();
      g.clip();
      for (let j = -1; j <= 1; j++) {
        const sym = SYMS[(((i0 + j) % SYMS.length) + SYMS.length) % SYMS.length];
        const sy = top + h / 2 + (j - frac) * h * 0.9;
        this.drawRouletteSym(sym, x, sy, h * 0.78);
      }
      g.restore();
      // little pointer arrows on both sides
      g.fillStyle = '#ffe14d';
      for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(x + sx * (w / 2 + cs * 0.02), top + h / 2); g.lineTo(x + sx * (w / 2 + cs * 0.12), top + h / 2 - cs * 0.07); g.lineTo(x + sx * (w / 2 + cs * 0.12), top + h / 2 + cs * 0.07); g.closePath(); g.fill(); }
    }
    this.roulettes = this.roulettes.filter(r => !r.done);
  }
  private drawRouletteSym(sym: 'star' | 'plain' | Col, x: number, y: number, s: number) {
    const g = this.g;
    if (sym === 'star') {
      star(g, x - s * 0.28, y, s * 0.3, '#ffd84a');
      g.font = `${Math.round(s * 0.5)}px Jua, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 3; g.strokeStyle = '#1a1530'; g.strokeText('+1', x + s * 0.22, y); g.fillStyle = '#ffe14d'; g.fillText('+1', x + s * 0.22, y);
    } else if (sym === 'plain') {
      star(g, x, y, s * 0.3, '#c9c4e8');
    } else {
      // a hidden tower's silhouette with a light glint
      g.save(); g.globalAlpha = 0.9;
      drawHidden(g, sym, 1, x, y + s * 0.06, s * 1.05, this.t);
      g.restore();
      g.fillStyle = '#ffffffcc'; g.beginPath(); g.arc(x + s * 0.26, y - s * 0.22, s * 0.05, 0, 7); g.fill();
    }
  }
  private landRoulette(r: Roulette) {
    const [x, y] = cellCenter(r.idx);
    if (r.spin === 'star') this.luckyFx(x, y, r.tier);
    else if (r.spin === 'hidden') this.jackpotFx(x, y, r.col);
    else { this.anim('sparkle', x, y - 0.2, 1.3, 0.4); this.text(x, y - 0.6, '★' + r.tier, '#ffe14d', 0.5, 0.9); }
    this.onRoulette?.(r);
  }
  private drawRings(dt: number) {
    if (!this.rings.length) return;
    const g = this.g, cs = this.cs;
    for (const r of this.rings) {
      r.t += dt;
      if (r.t < 0) continue;
      const k = r.t / r.dur; if (k >= 1) continue;
      const rad = r.r * (1 - Math.pow(1 - k, 3)) * cs * 0.5;
      g.globalAlpha = 1 - k;
      g.lineWidth = Math.max(1.5, r.w * cs * (1 - k * 0.7));
      if (r.rainbow) RAINBOW.forEach((c, i) => { g.beginPath(); g.strokeStyle = c; g.arc(this.wx(r.x), this.wy(r.y), rad, i * Math.PI / 3 + k * 2, (i + 1) * Math.PI / 3 + k * 2); g.stroke(); });
      else { g.beginPath(); g.strokeStyle = r.col; g.arc(this.wx(r.x), this.wy(r.y), rad, 0, 7); g.stroke(); }
    }
    g.globalAlpha = 1;
    this.rings = this.rings.filter(r => r.t < r.dur);
  }
  private drawPillars(dt: number) {
    if (!this.pillars.length) return;
    const g = this.g, cs = this.cs;
    for (const p of this.pillars) {
      p.t += dt;
      const k = p.t / p.dur; if (k >= 1) continue;
      const a = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
      const x = this.wx(p.x), yb = this.wy(p.y + 0.4), yt = this.wy(-0.2);
      const w = cs * (0.5 + 0.3 * Math.sin(k * Math.PI));
      const lg = g.createLinearGradient(0, yb, 0, yt);
      lg.addColorStop(0, hexA(p.col, 0.7 * a)); lg.addColorStop(1, hexA(p.col, 0));
      g.save(); g.globalCompositeOperation = 'lighter';
      g.fillStyle = lg; g.fillRect(x - w / 2, yt, w, yb - yt);
      g.fillStyle = `rgba(255,255,255,${0.5 * a})`; g.fillRect(x - w * 0.12, yt, w * 0.24, yb - yt);
      g.restore();
    }
    this.pillars = this.pillars.filter(p => p.t < p.dur);
  }
  /** v1.8 hidden-tower halo: two breathing radial auras, a counter-rotating rune ring and orbiting twinkles (stronger per tier) */
  private hiddenHalo(col: Col, tier: number, x: number, y: number, size: number, id: number) {
    const g = this.g, c = HEX[col], t = this.t + id * 0.37;
    const br = 0.5 + 0.5 * Math.sin(t * 2.2);
    const R = size * (0.62 + 0.05 * tier + 0.04 * br);
    const rg = g.createRadialGradient(x, y, size * 0.1, x, y, R);
    rg.addColorStop(0, hexA(c, 0.32 + 0.05 * tier)); rg.addColorStop(0.55, hexA(c, 0.12 + 0.03 * tier)); rg.addColorStop(1, hexA(c, 0));
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, R, 0, 7); g.fill();
    // second, wider aura: a pale gold glow breathing out of phase with the first
    const br2 = 0.5 + 0.5 * Math.sin(t * 2.2 + Math.PI);
    const R2 = size * (0.74 + 0.06 * tier + 0.06 * br2);
    const rg2 = g.createRadialGradient(x, y, size * 0.35, x, y, R2);
    rg2.addColorStop(0, 'rgba(255,240,190,0)'); rg2.addColorStop(0.7, `rgba(255,236,170,${(0.08 + 0.025 * tier) * (0.6 + 0.4 * br2)})`); rg2.addColorStop(1, 'rgba(255,236,170,0)');
    g.fillStyle = rg2; g.beginPath(); g.arc(x, y, R2, 0, 7); g.fill();
    g.save(); g.translate(x, y); g.rotate(-t * 0.6);
    g.setLineDash([size * 0.05, size * 0.09]); g.lineWidth = Math.max(1, size * 0.022); g.strokeStyle = hexA(c, 0.55 + 0.06 * tier);
    g.beginPath(); g.arc(0, 0, size * (0.53 + 0.02 * tier), 0, 7); g.stroke(); g.setLineDash([]);
    // counter-rotating rune ticks (6 + tier marks) just outside the dashed ring
    g.rotate(t * 1.3); g.strokeStyle = hexA(c, 0.35 + 0.08 * tier); g.lineWidth = Math.max(1, size * 0.03);
    const m = 6 + tier, r1 = size * (0.6 + 0.02 * tier), r2 = r1 + size * 0.05;
    g.beginPath();
    for (let i = 0; i < m; i++) { const a = i * Math.PI * 2 / m; g.moveTo(Math.cos(a) * r1, Math.sin(a) * r1); g.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); }
    g.stroke();
    g.restore();
    const n = 2 + tier;
    for (let i = 0; i < n; i++) {
      const a = t * 1.1 + i * Math.PI * 2 / n, rad = size * (0.5 + 0.06 * Math.sin(t * 3 + i));
      const tw = Math.max(0, Math.sin(t * 4 + i * 1.7));
      if (tw < 0.15) continue;
      const sx = x + Math.cos(a) * rad, sy = y + Math.sin(a) * rad * 0.8, r = size * 0.05 * tw;
      g.globalAlpha = 0.9 * tw; g.fillStyle = '#ffffff';
      g.beginPath(); g.moveTo(sx, sy - r * 2); g.lineTo(sx + r * 0.5, sy); g.lineTo(sx, sy + r * 2); g.lineTo(sx - r * 0.5, sy); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(sx - r * 2, sy); g.lineTo(sx, sy + r * 0.5); g.lineTo(sx + r * 2, sy); g.lineTo(sx, sy - r * 0.5); g.closePath(); g.fill();
    }
    g.globalAlpha = 1;
  }

  drawGhostTrail(ax: number, ay: number, x: number, y: number) {
    const g = this.g;
    g.setLineDash([8, 8]); g.lineWidth = 4; g.strokeStyle = '#ffffff';
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(x, y); g.stroke(); g.setLineDash([]);
  }
  drawFinger(x: number, y: number, press: boolean) {
    const s = this.cs * 0.9 * (press ? 0.9 : 1);
    this.g.drawImage(IMG.finger, x - s * 0.3, y - s * 0.05, s, s);
  }

  drawUnit(col: Col, tier: number, x: number, y: number, size: number, kick: number, flash: number, id: number, hasted = false, bp = 1) {
    const g = this.g;
    // v1.3 blueprint glow: Lv.5 a golden halo, Lv.10 a rotating prism halo
    if (bp >= 5) {
      g.save(); g.translate(x, y); g.rotate(this.t * (bp >= 10 ? 1.6 : 0.8));
      g.lineWidth = Math.max(2, size * 0.045);
      if (bp >= 10) {
        const cols = ['#ff4b4b', '#ff9630', '#ffd23c', '#36d36a', '#3c8cff', '#a65cff'];
        cols.forEach((c, i) => { g.beginPath(); g.strokeStyle = c; g.arc(0, 0, size * 0.5, i * Math.PI / 3, (i + 0.8) * Math.PI / 3); g.stroke(); });
      } else {
        g.setLineDash([size * 0.12, size * 0.09]); g.strokeStyle = '#ffd84acc';
        g.beginPath(); g.arc(0, 0, size * 0.49, 0, 7); g.stroke(); g.setLineDash([]);
      }
      g.restore();
    }
    if (isHidden(col)) {
      // v1.6 hidden towers: procedural sigil plates (original art), same tier stars as everyone else
      const bob = Math.sin(this.t * 3 + id) * size * 0.025;
      if (hasted) { g.beginPath(); g.arc(x, y + size * 0.3, size * 0.32, 0, 7); g.strokeStyle = '#fffbe088'; g.lineWidth = 2; g.stroke(); }
      if (this.winter) this.snowPile(x, y + size * 0.27, size * 0.24, size * 0.05);
      this.hiddenHalo(col, tier, x, y + bob, size, id);
      drawHidden(g, col, tier, x, y + bob, size * (1 - kick * 0.06), this.t + id * 0.37);
      if (flash > 0) {
        g.globalAlpha = flash * 0.6; g.fillStyle = '#ffffff';
        g.beginPath(); g.arc(x, y + bob, size * 0.36, 0, 7); g.fill(); g.globalAlpha = 1;
      }
      const ps = size * 0.15, total = tier * ps * 1.15;
      for (let i = 0; i < tier; i++) star(g, x - total / 2 + ps * 0.575 + i * ps * 1.15, y + size * 0.37, ps * 0.6, tier >= 5 ? '#ff7ad9' : '#ffd84a');
      return;
    }
    if (isSupport(col)) {
      const bob = Math.sin(this.t * 3 + id) * size * 0.02;
      if (hasted) { g.beginPath(); g.arc(x, y + size * 0.3, size * 0.32, 0, 7); g.strokeStyle = '#fffbe088'; g.lineWidth = 2; g.stroke(); }
      if (this.winter) this.snowPile(x, y + size * 0.27, size * 0.24, size * 0.05);
      drawSupport(g, col, tier, x, y + bob, size * (1 - kick * 0.05), this.t + id * 0.37);
      if (flash > 0) {
        g.globalAlpha = flash * 0.6; g.fillStyle = '#ffffff';
        g.beginPath(); g.arc(x, y + bob, size * 0.38, 0, 7); g.fill(); g.globalAlpha = 1;
      }
      const ps = size * 0.15, total = tier * ps * 1.15;
      for (let i = 0; i < tier; i++) star(g, x - total / 2 + ps * 0.575 + i * ps * 1.15, y + size * 0.37, ps * 0.6, tier >= 5 ? '#ff7ad9' : '#ffd84a');
      return;
    }
    const key = SPRITE[col];
    const idx = unitIndex(key);
    const bob = Math.sin(this.t * 3 + id) * size * 0.025;
    const sc = (0.74 + 0.045 * tier) * (1 - kick * 0.08);
    const w = size * sc, h = w * UNIT_H / UNIT_W;
    // aura for high tiers / ultimates
    if (tier >= 3 || col === 'W' || col === 'K' || col === 'J') {
      const rg = g.createRadialGradient(x, y, 0, x, y, size * 0.6);
      const c = col === 'J' ? `hsl(${(this.t * 200) % 360},90%,65%)` : col === 'K' ? '#b07cff' : HEX[col];
      rg.addColorStop(0, hexA(c, 0.55)); rg.addColorStop(1, hexA(c, 0));
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, size * 0.6, 0, 7); g.fill();
    }
    if (col === 'J') {
      g.save(); g.translate(x, y); g.rotate(this.t * 2);
      const cols = ['#ff4b4b', '#ff9630', '#ffd23c', '#36d36a', '#3c8cff', '#a65cff'];
      g.lineWidth = size * 0.06;
      cols.forEach((c, i) => { g.beginPath(); g.strokeStyle = c; g.arc(0, 0, size * 0.4, i * Math.PI / 3, (i + 1) * Math.PI / 3); g.stroke(); });
      g.restore();
    }
    if (hasted) {
      g.beginPath(); g.arc(x, y + size * 0.3, size * 0.32, 0, 7);
      g.strokeStyle = '#fffbe088'; g.lineWidth = 2; g.stroke();
    }
    if (this.winter) this.snowPile(x, y + size * 0.27, w * 0.3, size * 0.06);
    g.drawImage(IMG.units, idx * UNIT_W, 0, UNIT_W, UNIT_H, x - w / 2, y - h * 0.62 + bob, w, h);
    if (this.winter) this.sparkle(x + w * 0.36, y - h * 0.42 + bob, size * 0.055, this.t * 2.2 + id);
    if (flash > 0) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = flash * 0.8;
      g.drawImage(IMG.units, idx * UNIT_W, 0, UNIT_W, UNIT_H, x - w / 2, y - h * 0.62 + bob, w, h);
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
    // tier pips
    if (col !== 'J') {
      const ps = size * 0.15, total = tier * ps * 1.15;
      for (let i = 0; i < tier; i++) star(g, x - total / 2 + ps * 0.575 + i * ps * 1.15, y + size * 0.37, ps * 0.6, tier >= 5 ? '#ff7ad9' : '#ffd84a');
    }
  }

  /** v1.5.1 holiday: a soft snow pile at a unit's feet (drawn behind the sprite and the tier stars) */
  private snowPile(x: number, y: number, rx: number, ry: number) {
    const g = this.g;
    g.globalAlpha = 0.6; g.fillStyle = '#eef8ff';
    g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill();
    g.globalAlpha = 0.5; g.beginPath(); g.ellipse(x - rx * 0.45, y - ry * 0.5, rx * 0.4, ry * 0.8, 0, 0, 7); g.fill();
    g.globalAlpha = 1;
  }
  /** v1.5.1 holiday: a tiny 4-point twinkle that fades in and out */
  private sparkle(x: number, y: number, r: number, ph: number) {
    const k = Math.max(0, Math.sin(ph));
    if (k < 0.05) return;
    const g = this.g;
    g.globalAlpha = 0.8 * k; g.fillStyle = '#ffffff';
    g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r * 0.25, y); g.lineTo(x, y + r); g.lineTo(x - r * 0.25, y); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(x - r, y); g.lineTo(x, y + r * 0.25); g.lineTo(x + r, y); g.lineTo(x, y - r * 0.25); g.closePath(); g.fill();
    g.globalAlpha = 1;
  }

  /** v1.3 locked outer tiles: dimmed slab + padlock + gold price; unlocked ones get a small prism mark */
  drawLockedTiles(game: Game) {
    const g = this.g, cs = this.cs;
    const cost = game.unlockCost();
    for (let i = 0; i < game.grid.length; i++) {
      if (game.bonusTile[i]) {
        const [x, y] = cellCenter(i);
        const k = 0.55 + 0.25 * Math.sin(this.t * 2.5 + i);
        g.globalAlpha = k; g.lineWidth = Math.max(1.5, cs * 0.035); g.strokeStyle = '#7fe9ff';
        rr(g, this.wx(x - 0.44), this.wy(y - 0.44), cs * 0.88, cs * 0.88, cs * 0.15); g.stroke();
        g.globalAlpha = 1;
        const dx = this.wx(x - 0.3), dy = this.wy(y - 0.3), ds = cs * 0.08;
        g.beginPath(); g.moveTo(dx, dy - ds); g.lineTo(dx + ds * 0.75, dy); g.lineTo(dx, dy + ds); g.lineTo(dx - ds * 0.75, dy); g.closePath();
        g.fillStyle = '#bff7ff'; g.fill();
        continue;
      }
      if (!game.locked[i]) continue;
      const [x, y] = cellCenter(i);
      g.save();
      rr(g, this.wx(x - 0.46), this.wy(y - 0.46), cs * 0.92, cs * 0.92, cs * 0.16);
      g.globalAlpha = 0.34; g.fillStyle = '#16142c'; g.fill();
      g.globalAlpha = 0.7; g.setLineDash([cs * 0.08, cs * 0.06]); g.lineWidth = Math.max(1.5, cs * 0.03); g.strokeStyle = '#9aa0d0'; g.stroke(); g.setLineDash([]);
      g.globalAlpha = 1;
      // padlock
      const lx = this.wx(x), ly = this.wy(y - 0.08), w = cs * 0.3, h = cs * 0.22;
      g.beginPath(); g.arc(lx, ly - h * 0.4, w * 0.32, Math.PI, 0); g.lineWidth = Math.max(2, cs * 0.05); g.strokeStyle = '#d8dcf5'; g.stroke();
      rr(g, lx - w / 2, ly - h * 0.4, w, h, cs * 0.04); g.fillStyle = '#d8dcf5'; g.fill();
      g.beginPath(); g.arc(lx, ly - h * 0.4 + h * 0.45, cs * 0.025, 0, 7); g.fillStyle = '#3d4166'; g.fill();
      // price
      g.font = `${Math.round(cs * 0.2)}px Jua, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = Math.max(2, cs * 0.04); g.strokeStyle = '#1a1530';
      g.strokeText(String(cost), this.wx(x), this.wy(y + 0.27)); g.fillStyle = '#ffd84a'; g.fillText(String(cost), this.wx(x), this.wy(y + 0.27));
      g.restore();
    }
  }
  /** animated energy beams along every conduit (support module -> fed tower) */
  drawConduits(game: Game, vs: ViewState) {
    if (!game.conduits.length) return;
    const g = this.g, cs = this.cs;
    g.save(); g.lineCap = 'round';
    for (const c of game.conduits) {
      if (vs.drag && (vs.drag.from === c.a || vs.drag.from === c.b)) continue;
      const [ax, ay] = cellCenter(c.a), [bx, by] = cellCenter(c.b);
      this.beam(ax, ay, bx, by, HEX[c.col], 1);
    }
    g.restore();
    void cs;
  }
  private beam(ax: number, ay: number, bx: number, by: number, col: string, alpha: number, dashed = false) {
    const g = this.g, cs = this.cs;
    const x1 = this.wx(ax), y1 = this.wy(ay), x2 = this.wx(bx), y2 = this.wy(by);
    const pulse = 0.6 + 0.4 * Math.sin(this.t * 6 + ax * 3 + by * 2);
    if (dashed) { g.setLineDash([cs * 0.1, cs * 0.08]); g.lineDashOffset = -this.t * cs * 0.6; }
    g.globalAlpha = 0.28 * alpha * pulse; g.strokeStyle = col; g.lineWidth = cs * 0.16;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.globalAlpha = 0.85 * alpha; g.lineWidth = Math.max(1.5, cs * 0.04); g.strokeStyle = '#ffffff';
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.setLineDash([]);
    // energy motes flowing from the module to the tower
    for (let k = 0; k < 2; k++) {
      const f = (this.t * 1.3 + k * 0.5 + (ax + ay) * 0.17) % 1;
      g.globalAlpha = alpha * (1 - Math.abs(f - 0.5));
      g.fillStyle = col;
      g.beginPath(); g.arc(x1 + (x2 - x1) * f, y1 + (y2 - y1) * f, cs * 0.07, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
  }
  /** dragging over a free tile / swap: dashed preview of the conduits the unit would join there */
  drawSynergyPreview(game: Game, col: Col, tier: number, from: number, to: number) {
    const at = (j: number) => j === from ? (game.grid[to] || null) : j === to ? null : game.grid[j];
    if (isSupport(col)) {
      for (const j of game.neighbors(to, col === 'A' && game.lvl('ampwide') > 0)) {
        const o = at(j);
        if (o && isAttacker(o.col)) { const [ax, ay] = cellCenter(to), [bx, by] = cellCenter(j); this.beam(ax, ay, bx, by, HEX[col], 0.9, true); }
      }
    } else if (isAttacker(col)) {
      for (const j of game.neighbors(to, true)) {
        const o = at(j);
        if (!o || !isSupport(o.col)) continue;
        const c = j % COLS, r = Math.floor(j / COLS), tc = to % COLS, tr = Math.floor(to / COLS);
        const diag = c !== tc && r !== tr;
        if (diag && !(o.col === 'A' && game.lvl('ampwide') > 0)) continue;
        const [ax, ay] = cellCenter(j), [bx, by] = cellCenter(to);
        this.beam(ax, ay, bx, by, HEX[o.col], 0.9, true);
      }
    }
    void tier;
  }

  drawEnemy(e: Enemy) {
    const g = this.g, cs = this.cs;
    const d = ENEMY[e.kind];
    const x = this.wx(e.x), y0 = this.wy(e.y);
    const hop = e.flying ? Math.sin(e.phase) * cs * 0.06 - cs * 0.25 : -Math.abs(Math.sin(e.phase)) * cs * 0.06;
    // v1.2: foes read bigger on the board (the benchmark games run 40–90 px sprites)
    const size = d.size * 2 * cs * 1.05 * 1.1;
    // shadow
    g.globalAlpha = 0.35; g.fillStyle = '#000';
    g.beginPath(); g.ellipse(x, y0 + size * 0.3, size * 0.36, size * 0.12, 0, 0, 7); g.fill(); g.globalAlpha = 1;
    const y = y0 + hop;
    const sq = e.hitT > 0 ? 1 + e.hitT * 0.8 : 1;
    const wv = size * sq, hv = size / sq;
    if (e.kind === 'shifter' && e.aff) {
      // the Shifter wears its current color: hit it with the complement
      const rg = g.createRadialGradient(x, y - hv * 0.1, 0, x, y - hv * 0.1, size * 0.8);
      rg.addColorStop(0, hexA(HEX[e.aff], 0.55)); rg.addColorStop(1, hexA(HEX[e.aff], 0));
      g.fillStyle = rg; g.beginPath(); g.arc(x, y - hv * 0.1, size * 0.8, 0, 7); g.fill();
      g.drawImage(this.enemySpr[e.kind + e.aff], x - wv / 2, y - hv * 0.6, wv, hv);
    } else g.drawImage(this.enemySpr[e.kind], x - wv / 2, y - hv * 0.6, wv, hv);
    const tintSpr = e.tint ? this.enemySpr[e.kind + e.tint] : undefined;
    if (tintSpr && e.tintAmt > 0.02 && e.kind !== 'shifter') {
      g.globalAlpha = Math.min(1, e.tintAmt);
      g.drawImage(tintSpr, x - wv / 2, y - hv * 0.6, wv, hv);
      g.globalAlpha = 1;
    }
    if (e.hitT > 0.02) {
      // v1.2: a stronger, whiter hit flash so a hit registers instantly at 250 px thumbnails too
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25 + 0.6 * (e.hitT / 0.12);
      g.drawImage(this.enemySpr[e.kind], x - wv / 2, y - hv * 0.6, wv, hv);
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
    // status
    if (e.slowT > 0) { g.strokeStyle = '#7cc4ff'; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y0 + size * 0.28, size * 0.42, size * 0.14, 0, 0, 7); g.stroke(); }
    if (e.stunT > 0) for (let k = 0; k < 3; k++) { const a = this.t * 6 + k * 2.1; star(g, x + Math.cos(a) * size * 0.3, y - size * 0.55 + Math.sin(a) * size * 0.08, size * 0.08, '#ffe14d'); }
    if (e.burnT > 0 && Math.random() < 0.35) this.parts.push({ x: e.x + (Math.random() - 0.5) * e.size, y: e.y - e.size * 0.6, vx: 0, vy: -0.8, life: 0, max: 0.35, col: Math.random() < 0.5 ? '#ff7a2a' : '#ffd23c', size: 0.07, g: -1 });
    if (e.shield > 0) {
      const k = e.shield / Math.max(1, e.shieldMax);
      const r = size * 0.62;
      g.save();
      g.globalAlpha = 0.25 + 0.35 * k;
      const rg = g.createRadialGradient(x - r * 0.3, y - hv * 0.15 - r * 0.3, r * 0.1, x, y - hv * 0.15, r);
      rg.addColorStop(0, '#ffffffcc'); rg.addColorStop(0.6, '#9fe8ff55'); rg.addColorStop(1, '#6fd0ffcc');
      g.fillStyle = rg; g.beginPath(); g.arc(x, y - hv * 0.15, r, 0, 7); g.fill();
      g.globalAlpha = 0.7 + 0.3 * k; g.lineWidth = 2; g.strokeStyle = '#d8f8ff'; g.stroke();
      g.restore();
    }
    if (e.aff && e.kind !== 'shifter') this.drawCrest(e.aff, x, y - hv * 0.62 - size * 0.1, size * 0.17);
    if (e.kind === 'shifter' && e.aff) this.drawCrest(e.aff, x, y - hv * 0.7 - size * 0.12, size * 0.16);
    if (e.poisonT > 0) { g.fillStyle = '#7dff9e'; g.beginPath(); g.arc(x + Math.sin(this.t * 5 + e.id) * size * 0.2, y - size * 0.5 - ((this.t + e.id) % 1) * size * 0.3, size * 0.06, 0, 7); g.fill(); }
    // hp bar
    if (e.hp < e.maxHp || e.boss) {
      const bw = e.boss ? cs * 1.6 : size * 0.8, bh = e.boss ? 7 : 4;
      const by = y - hv * 0.65 - bh - 2;
      g.fillStyle = '#000a'; g.fillRect(x - bw / 2 - 1, by - 1, bw + 2, bh + 2);
      g.fillStyle = e.boss ? '#ff4d7a' : '#ff6b6b'; g.fillRect(x - bw / 2, by, bw * Math.max(0, e.hp / e.maxHp), bh);
      if (e.shield > 0) { g.fillStyle = '#9fe8ff'; g.fillRect(x - bw / 2, by - 3, bw * Math.min(1, e.shield / e.shieldMax), 3); }
      if (e.boss) {
        // phase ticks
        const th = e.kind === 'shifter' ? [0.75, 0.5, 0.25] : e.kind === 'bulwark' ? [0.66, 0.33] : [0.6, 0.3];
        g.fillStyle = '#ffffffcc';
        for (const t of th) g.fillRect(x - bw / 2 + bw * t - 1, by - 1, 2, bh + 2);
      }
    }
    void cs;
  }

  /** colored affinity crest: a gem with a dark outline */
  drawCrest(aff: Aff, x: number, y: number, r: number) {
    const g = this.g;
    g.beginPath(); g.moveTo(x, y - r * 1.25); g.lineTo(x + r, y); g.lineTo(x, y + r * 1.05); g.lineTo(x - r, y); g.closePath();
    g.fillStyle = HEX[aff]; g.fill();
    g.lineWidth = Math.max(1.5, r * 0.35); g.strokeStyle = '#1a1530'; g.stroke();
    g.beginPath(); g.moveTo(x - r * 0.35, y - r * 0.2); g.lineTo(x, y - r * 0.8); g.lineTo(x + r * 0.1, y - r * 0.35); g.closePath();
    g.fillStyle = '#ffffffaa'; g.fill();
  }
  drawTray(game: Game) {
    const g = this.g, cs = this.cs;
    const x0 = this.wx(1.25), y0 = this.wy(6.2), w = cs * 4.5, h = cs * 0.95;
    // during the break the tray previews the NEXT wave so you can prepare the right colors
    const preview = game.phase === 'break';
    const plan = preview ? game.next : game.spawnPlan;
    const shifter = preview ? undefined : game.enemies.find(e => e.alive && e.kind === 'shifter');
    const aff = preview ? game.nextAff : (shifter?.aff || game.waveAff);
    rr(g, x0, y0, w, h, cs * 0.25); g.fillStyle = preview ? '#ffffff14' : '#00000033'; g.fill();
    let ox = x0 + cs * 0.15;
    if (aff) {
      // weakness hint: [crest] -> [complement tower]
      const bx = x0 + cs * 0.08, bw = cs * 1.42;
      rr(g, bx, y0 + cs * 0.08, bw, h - cs * 0.16, cs * 0.2); g.fillStyle = '#0d0b1fcc'; g.fill();
      g.lineWidth = 2; g.strokeStyle = hexA(HEX[aff], 0.9); g.stroke();
      this.drawCrest(aff, bx + cs * 0.3, y0 + h / 2, cs * 0.16);
      g.fillStyle = '#ffe14d'; g.font = `${Math.round(cs * 0.3)}px Jua, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('◀', bx + cs * 0.66, y0 + h / 2);
      const comp = COMPLEMENT[aff];
      const iw = cs * 0.5, ih = iw * UNIT_H / UNIT_W;
      g.drawImage(IMG.units, unitIndex(SPRITE[comp]) * UNIT_W, 0, UNIT_W, UNIT_H, bx + cs * 1.08 - iw / 2, y0 + h / 2 - ih * 0.55, iw, ih);
      ox = bx + bw + cs * 0.1;
    }
    const maxN = Math.max(3, Math.floor((x0 + w - ox - cs * 0.4) / (cs * 0.48)));
    const q = plan.slice(0, maxN);
    const sz = cs * 0.5;
    q.forEach((sp, i) => {
      const spr = sp.kind === 'shifter' && sp.aff ? this.enemySpr['shifter' + sp.aff] : this.enemySpr[sp.kind];
      const big = ENEMY[sp.kind].boss ? 1.35 : 1;
      const ex = ox + i * sz * 0.95 - (big - 1) * sz / 2, ey = y0 + h / 2 - sz * big * 0.55;
      g.globalAlpha = Math.max(0.35, 0.95 - i * 0.06);
      g.drawImage(spr, ex, ey, sz * big, sz * big);
      if (sp.aff && sp.kind !== 'shifter') this.drawCrest(sp.aff, ex + sz * big * 0.5, ey + sz * 0.08, sz * 0.14);
    });
    g.globalAlpha = 1;
    if (plan.length > maxN) {
      g.font = `${Math.round(cs * 0.3)}px Jua, sans-serif`; g.fillStyle = '#ffffffaa'; g.textAlign = 'right'; g.textBaseline = 'middle';
      g.fillText('+' + (plan.length - maxN), x0 + w - cs * 0.12, y0 + h / 2);
    }
  }
  drawPortal(p: PathInfo) {
    const g = this.g, cs = this.cs;
    // a little inside the path start, in the walking direction
    const [ax, ay] = p.pts[0], [bx, by] = p.pts[1];
    const d = Math.hypot(bx - ax, by - ay) || 1;
    const vertical = Math.abs(by - ay) > Math.abs(bx - ax);
    const off = vertical ? 0 : 0.35;
    const x = this.wx(ax + (bx - ax) / d * off), y = this.wy(vertical ? ay - 0.4 : ay + (by - ay) / d * off);
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      g.ellipse(x, y, cs * (0.48 - i * 0.09), cs * (0.24 - i * 0.045), 0, this.t * (2 + i), this.t * (2 + i) + 4.5);
      g.strokeStyle = ['#8a8aa0', '#b0b0c8', '#d0d0e0', '#ffffff'][i]; g.lineWidth = 3; g.stroke();
    }
  }
  drawCore(game: Game) {
    const g = this.g, cs = this.cs;
    const [px, py] = this.corePos();
    const x = this.wx(px), y = this.wy(py + 0.15);
    const k = game.coreHp / game.coreMax;
    const rg = g.createRadialGradient(x, y, 0, x, y, cs * 0.9);
    rg.addColorStop(0, `rgba(200,240,255,${0.35 + 0.15 * Math.sin(this.t * 3)})`); rg.addColorStop(1, 'rgba(200,240,255,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, cs * 0.9, 0, 7); g.fill();
    const idx = unitIndex('white');
    const w = cs * 0.95, h = w * UNIT_H / UNIT_W;
    // v1.3.1 safety shield: the core is invulnerable for the first seconds after the guard fires
    if (game.coreInvulnT > 0) {
      const a = 0.35 + 0.3 * Math.sin(this.t * 9);
      g.save();
      g.globalAlpha = Math.min(1, 0.4 + game.coreInvulnT * 0.1);
      g.beginPath(); g.arc(x, y - cs * 0.1, cs * 0.72, 0, 7);
      g.strokeStyle = `rgba(140,240,255,${a + 0.4})`; g.lineWidth = 4; g.stroke();
      g.beginPath(); g.arc(x, y - cs * 0.1, cs * 0.62, 0, 7);
      g.strokeStyle = `rgba(200,250,255,${a})`; g.lineWidth = 2; g.stroke();
      g.restore();
    }
    if (this.winter) this.snowPile(x, y + cs * 0.22, cs * 0.34, cs * 0.07);
    g.drawImage(IMG.units, idx * UNIT_W, 0, UNIT_W, UNIT_H, x - w / 2, y - h * 0.7 + Math.sin(this.t * 2) * 3, w, h);
    if (this.winter) {
      // thin frost ring outside the HP ring (never on top of it)
      g.save(); g.globalAlpha = 0.5; g.setLineDash([cs * 0.08, cs * 0.06]);
      g.beginPath(); g.arc(x, y - cs * 0.1, cs * 0.7, 0, 7); g.strokeStyle = '#dff4ff'; g.lineWidth = 1.5; g.stroke();
      g.restore();
      this.sparkle(x - cs * 0.42, y - cs * 0.62, cs * 0.07, this.t * 1.7);
    }
    if (this.holidayFrame) {
      // reward: a small wreath of berries + holly dots around the core
      for (let i = 0; i < 14; i++) {
        const a = i / 14 * Math.PI * 2 + this.t * 0.15;
        g.beginPath(); g.arc(x + Math.cos(a) * cs * 0.8, y - cs * 0.1 + Math.sin(a) * cs * 0.8, cs * (i % 2 ? 0.045 : 0.06), 0, 7);
        g.fillStyle = i % 2 ? '#e8344a' : '#2fb36a'; g.fill();
      }
    }
    // hp ring
    g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.arc(x, y - cs * 0.1, cs * 0.58, Math.PI * 0.75, Math.PI * 2.25); g.strokeStyle = '#0007'; g.stroke();
    g.beginPath(); g.arc(x, y - cs * 0.1, cs * 0.58, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * k));
    g.strokeStyle = k > 0.5 ? '#6dffb0' : k > 0.25 ? '#ffd23c' : '#ff4b4b'; g.stroke();
  }
}

// ---------------- v1.3 support modules (procedural, original art) ----------------
/** AMP: orange core with a lightning bolt; REL: cyan prism with relay arrows; MNT: gold coin press */
export function drawSupport(g: CanvasRenderingContext2D, col: Col, tier: number, x: number, y: number, size: number, t: number) {
  const s = size * (0.72 + 0.04 * tier);
  const c = HEX[col];
  g.save();
  g.translate(x, y - s * 0.08);
  // glow
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.62);
  rg.addColorStop(0, hexA(c, 0.45 + 0.15 * Math.sin(t * 4))); rg.addColorStop(1, hexA(c, 0));
  g.fillStyle = rg; g.beginPath(); g.arc(0, 0, s * 0.62, 0, 7); g.fill();
  // hex plate
  g.beginPath();
  for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; g.lineTo(Math.cos(a) * s * 0.42, Math.sin(a) * s * 0.42); }
  g.closePath();
  const pg = g.createLinearGradient(0, -s * 0.42, 0, s * 0.42);
  pg.addColorStop(0, '#4a4f7c'); pg.addColorStop(1, '#23264a');
  g.fillStyle = pg; g.fill();
  g.lineWidth = Math.max(2, s * 0.06); g.strokeStyle = c; g.stroke();
  g.lineWidth = Math.max(1, s * 0.025); g.strokeStyle = '#1a1530';
  g.beginPath();
  for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; g.lineTo(Math.cos(a) * s * 0.47, Math.sin(a) * s * 0.47); }
  g.closePath(); g.stroke();
  // rotating ring of tier notches
  g.save(); g.rotate(t * (col === 'L' ? -1.2 : 0.9));
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    g.fillStyle = i < tier + 1 ? c : '#ffffff33';
    g.beginPath(); g.arc(Math.cos(a) * s * 0.33, Math.sin(a) * s * 0.33, s * 0.035, 0, 7); g.fill();
  }
  g.restore();
  // glyph
  g.lineJoin = 'round';
  if (col === 'A') {
    g.beginPath(); g.arc(0, 0, s * 0.22, 0, 7); g.fillStyle = '#ffcf9a'; g.fill();
    g.beginPath();
    g.moveTo(s * 0.05, -s * 0.2); g.lineTo(-s * 0.1, s * 0.03); g.lineTo(s * 0.01, s * 0.03); g.lineTo(-s * 0.05, s * 0.21); g.lineTo(s * 0.11, -s * 0.04); g.lineTo(0, -s * 0.04); g.closePath();
    g.fillStyle = '#c4410e'; g.fill();
  } else if (col === 'L') {
    g.beginPath(); g.moveTo(0, -s * 0.24); g.lineTo(s * 0.18, 0); g.lineTo(0, s * 0.24); g.lineTo(-s * 0.18, 0); g.closePath();
    const dg = g.createLinearGradient(-s * 0.18, -s * 0.24, s * 0.18, s * 0.24);
    dg.addColorStop(0, '#ffffff'); dg.addColorStop(0.5, '#5ff0ff'); dg.addColorStop(1, '#3c8cff');
    g.fillStyle = dg; g.fill(); g.lineWidth = Math.max(1, s * 0.03); g.strokeStyle = '#1a1530'; g.stroke();
    g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(1.2, s * 0.035);
    for (const sx of [-1, 1]) {
      g.beginPath(); g.moveTo(sx * s * 0.24, -s * 0.06); g.lineTo(sx * s * 0.32, 0); g.lineTo(sx * s * 0.24, s * 0.06); g.stroke();
    }
  } else {
    g.beginPath(); g.arc(0, 0, s * 0.21, 0, 7); g.fillStyle = '#ffcf3a'; g.fill();
    g.lineWidth = Math.max(1.2, s * 0.035); g.strokeStyle = '#a86b00'; g.stroke();
    g.beginPath(); g.arc(0, 0, s * 0.13, 0, 7); g.strokeStyle = '#e09a00'; g.stroke();
    g.beginPath(); g.moveTo(0, -s * 0.08); g.lineTo(s * 0.06, 0); g.lineTo(0, s * 0.08); g.lineTo(-s * 0.06, 0); g.closePath();
    g.fillStyle = '#fff6cf'; g.fill();
  }
  g.restore();
}
const supIconCache: Record<string, string> = {};
/** a support module as a standalone data URL (DOM icons: market, cards, blueprints) */
export function supportIconURL(col: Col, size = 96): string {
  const k = col + size;
  if (supIconCache[k]) return supIconCache[k];
  const c = document.createElement('canvas'); c.width = c.height = size;
  drawSupport(c.getContext('2d')!, col, 2, size / 2, size * 0.55, size * 1.15, 0.3);
  return (supIconCache[k] = c.toDataURL());
}

// ---------------- v1.6 hidden towers (procedural, original art) ----------------
/** Midas coin · Hexer eye sigil · Sunlance sun · Chrono hourglass · Nova star — on a round crystal plate */
export function drawHidden(g: CanvasRenderingContext2D, col: Col, tier: number, x: number, y: number, size: number, t: number) {
  const s = size * (0.7 + 0.04 * tier);
  const c = HEX[col];
  g.save();
  g.translate(x, y - s * 0.08);
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.62);
  rg.addColorStop(0, hexA(c, 0.5 + 0.15 * Math.sin(t * 3))); rg.addColorStop(1, hexA(c, 0));
  g.fillStyle = rg; g.beginPath(); g.arc(0, 0, s * 0.62, 0, 7); g.fill();
  // crystal plate
  const pg = g.createLinearGradient(0, -s * 0.42, 0, s * 0.42);
  pg.addColorStop(0, '#3a2f6e'); pg.addColorStop(1, '#17123a');
  g.beginPath(); g.arc(0, 0, s * 0.4, 0, 7); g.fillStyle = pg; g.fill();
  g.lineWidth = Math.max(2, s * 0.06); g.strokeStyle = c; g.stroke();
  // rotating rune ring
  g.save(); g.rotate(t * 0.8);
  g.setLineDash([s * 0.07, s * 0.06]); g.lineWidth = Math.max(1, s * 0.025); g.strokeStyle = hexA(c, 0.8);
  g.beginPath(); g.arc(0, 0, s * 0.47, 0, 7); g.stroke(); g.setLineDash([]);
  g.restore();
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.fillStyle = c; g.strokeStyle = c; g.lineWidth = Math.max(1.5, s * 0.05);
  if (col === 'Z') {
    g.beginPath(); g.arc(0, 0, s * 0.22, 0, 7); g.fillStyle = '#ffd95a'; g.fill();
    g.lineWidth = Math.max(1, s * 0.03); g.strokeStyle = '#a8740a'; g.stroke();
    g.beginPath(); g.arc(0, 0, s * 0.14, 0, 7); g.stroke();
    g.fillStyle = '#a8740a'; g.fillRect(-s * 0.025, -s * 0.11, s * 0.05, s * 0.22);
  } else if (col === 'Q') {
    g.beginPath();
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + t * 0.4; g.lineTo(Math.cos(a) * s * 0.25, Math.sin(a) * s * 0.25); }
    g.closePath(); g.stroke();
    g.beginPath(); g.ellipse(0, 0, s * 0.17, s * 0.09, 0, 0, 7); g.fillStyle = '#ffd0e6'; g.fill();
    g.beginPath(); g.arc(0, 0, s * 0.06, 0, 7); g.fillStyle = '#7a1048'; g.fill();
  } else if (col === 'U') {
    g.save(); g.rotate(t * 0.5);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.beginPath(); g.moveTo(Math.cos(a) * s * 0.18, Math.sin(a) * s * 0.18); g.lineTo(Math.cos(a) * s * 0.3, Math.sin(a) * s * 0.3); g.stroke(); }
    g.restore();
    g.beginPath(); g.arc(0, 0, s * 0.14, 0, 7); g.fillStyle = '#fff3c4'; g.fill();
  } else if (col === 'T') {
    g.beginPath(); g.moveTo(-s * 0.15, -s * 0.24); g.lineTo(s * 0.15, -s * 0.24); g.lineTo(-s * 0.15, s * 0.24); g.lineTo(s * 0.15, s * 0.24); g.closePath(); g.stroke();
    const k = (t * 0.4) % 1;
    g.fillStyle = '#c9fff4';
    g.beginPath(); g.moveTo(-s * 0.1 * (1 - k), -s * 0.2 + s * 0.18 * k); g.lineTo(s * 0.1 * (1 - k), -s * 0.2 + s * 0.18 * k); g.lineTo(0, 0); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(-s * 0.12 * k, s * 0.22); g.lineTo(s * 0.12 * k, s * 0.22); g.lineTo(0, s * 0.22 - s * 0.16 * k); g.closePath(); g.fill();
  } else if (col === 'N') {
    const r1 = s * 0.27, r2 = s * 0.08;
    g.save(); g.rotate(t * 0.6);
    g.beginPath();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r = i % 2 ? r2 : r1; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    g.closePath(); g.fillStyle = '#e4ddff'; g.fill(); g.stroke();
    g.restore();
  }
  g.restore();
}
const hidIconCache: Record<string, string> = {};
export function hiddenIconURL(col: Col, size = 96): string {
  const k = col + size;
  if (hidIconCache[k]) return hidIconCache[k];
  const c = document.createElement('canvas'); c.width = c.height = size;
  drawHidden(c.getContext('2d')!, col, 2, size / 2, size * 0.55, size * 1.15, 0.3);
  return (hidIconCache[k] = c.toDataURL());
}

// ---------------- helpers ----------------
/** false when a cached canvas lost its pixels (GPU context loss returns a fully transparent canvas) */
function ctxLost(c: HTMLCanvasElement | null | undefined): boolean {
  const g = c?.getContext('2d') as unknown as { isContextLost?: () => boolean } | null | undefined;
  return !!g?.isContextLost?.();
}
function opaqueAt(c: HTMLCanvasElement | null | undefined, x: number, y: number): boolean {
  if (!c || c.width < 1) return false;
  try {
    const g = c.getContext('2d');
    if (!g || (g as unknown as { isContextLost?: () => boolean }).isContextLost?.()) return false;
    return g.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3] > 0;
  } catch { return true; }
}
function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function star(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: string) {
  g.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr2 = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2); }
  g.closePath(); g.fillStyle = col; g.fill(); g.lineWidth = Math.max(1, r * 0.25); g.strokeStyle = '#3a2a10'; g.stroke();
}
function splat(g: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) {
  g.beginPath();
  g.ellipse(x, y, r, r * 0.7, rot, 0, 7); g.fill();
  for (let i = 0; i < 5; i++) {
    const a = rot * 3 + i * 1.3, d = r * (1.1 + (i % 3) * 0.25);
    g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7, r * (0.18 + (i % 2) * 0.1), 0, 7); g.fill();
  }
}
function hexA(c: string, a: number) {
  if (c.startsWith('hsl')) return c.replace('hsl(', 'hsla(').replace(')', `,${a})`);
  const n = parseInt(c.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
function jagged(pts: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    out.push([ax, ay]);
    for (let k = 1; k < 4; k++) {
      const t = k / 4;
      out.push([ax + (bx - ax) * t + (Math.random() - 0.5) * 0.25, ay + (by - ay) * t + (Math.random() - 0.5) * 0.25]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function pathAt(p: PathInfo, s: number): [number, number, number] {
  for (const g of p.segs) {
    if (s <= g.s0 + g.len) { const [x, y] = posOn(p, s); return [x, y, Math.atan2(g.by - g.ay, g.bx - g.ax)]; }
  }
  const l = p.pts[p.pts.length - 1];
  return [l[0], l[1], 0];
}
const easeOutBack = (k: number) => 1 + 2.7 * Math.pow(k - 1, 3) + 1.7 * Math.pow(k - 1, 2);
const easeInOut = (k: number) => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;

/** Greyscale enemy art, drawn procedurally (original). */
export function drawEnemyShape(g: CanvasRenderingContext2D, kind: EnemyKind, S: number) {
  const c = S / 2;
  g.lineJoin = 'round';
  const outline = '#1e1e28';
  const body = (path: () => void, fill: string | CanvasGradient) => {
    path(); g.fillStyle = fill; g.fill(); g.lineWidth = S * 0.045; g.strokeStyle = outline; g.stroke();
  };
  const shade = (x: number, y: number, r: number) => {
    const rg = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.1);
    rg.addColorStop(0, '#ffffff'); rg.addColorStop(0.55, '#c9c9d2'); rg.addColorStop(1, '#7c7c8a');
    return rg;
  };
  const eyes = (x: number, y: number, sp: number, r: number, angry = false) => {
    for (const s of [-1, 1]) {
      g.beginPath(); g.ellipse(x + s * sp, y, r * 0.8, r, 0, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = S * 0.02; g.strokeStyle = outline; g.stroke();
      g.beginPath(); g.arc(x + s * sp + r * 0.15, y + r * 0.15, r * 0.45, 0, 7); g.fillStyle = outline; g.fill();
      if (angry) { g.beginPath(); g.moveTo(x + s * sp - r, y - r * 1.4 + (s > 0 ? r * 0.5 : 0)); g.lineTo(x + s * sp + r, y - r * 1.4 + (s > 0 ? 0 : r * 0.5)); g.lineWidth = S * 0.04; g.stroke(); }
    }
  };
  switch (kind) {
    case 'blot': {
      const r = S * 0.34;
      body(() => { g.beginPath(); g.moveTo(c - r, c + r * 0.6); g.bezierCurveTo(c - r * 1.2, c - r * 0.9, c + r * 1.2, c - r * 0.9, c + r, c + r * 0.6); g.quadraticCurveTo(c, c + r * 0.95, c - r, c + r * 0.6); }, shade(c, c, r));
      eyes(c, c - r * 0.05, r * 0.38, r * 0.2);
      break;
    }
    case 'dart': {
      const r = S * 0.3;
      body(() => { g.beginPath(); g.moveTo(c + r * 1.3, c - r * 0.1); g.quadraticCurveTo(c, c - r * 1.2, c - r, c + r * 0.1); g.quadraticCurveTo(c - r * 0.6, c + r * 0.9, c + r * 0.3, c + r * 0.7); g.closePath(); }, shade(c, c, r));
      eyes(c + r * 0.05, c - r * 0.05, r * 0.3, r * 0.17, true);
      break;
    }
    case 'brick': {
      const r = S * 0.38;
      body(() => { rr(g, c - r, c - r * 0.85, r * 2, r * 1.75, r * 0.35); }, shade(c, c, r));
      g.fillStyle = '#00000022'; g.fillRect(c - r * 0.8, c + r * 0.3, r * 1.6, r * 0.12);
      eyes(c, c - r * 0.2, r * 0.38, r * 0.15, true);
      break;
    }
    case 'shell': {
      const r = S * 0.34;
      body(() => { g.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; g.lineTo(c + Math.cos(a) * r * 1.1, c + Math.sin(a) * r); } g.closePath(); }, shade(c, c, r));
      g.lineWidth = S * 0.025; g.strokeStyle = '#3a3a48';
      g.beginPath(); g.moveTo(c - r * 0.95, c + r * 0.1); g.lineTo(c + r * 0.95, c + r * 0.1); g.stroke();
      g.beginPath(); g.moveTo(c, c + r * 0.1); g.lineTo(c, c + r * 0.9); g.stroke();
      eyes(c, c - r * 0.3, r * 0.35, r * 0.16);
      break;
    }
    case 'wisp': {
      const r = S * 0.27;
      for (const s of [-1, 1]) body(() => { g.beginPath(); g.ellipse(c + s * r * 1.15, c - r * 0.3, r * 0.75, r * 0.38, s * -0.5, 0, 7); }, '#e8e8f0');
      body(() => { g.beginPath(); g.arc(c, c, r, 0, 7); }, shade(c, c, r));
      eyes(c, c - r * 0.05, r * 0.38, r * 0.22);
      break;
    }
    case 'bubble': {
      // jelly with a little antenna (its shield is drawn live as a glassy bubble)
      const r = S * 0.3;
      g.beginPath(); g.moveTo(c, c - r * 0.9); g.quadraticCurveTo(c + r * 0.25, c - r * 1.4, c + r * 0.05, c - r * 1.55);
      g.lineWidth = S * 0.03; g.strokeStyle = outline; g.stroke();
      body(() => { g.beginPath(); g.arc(c + r * 0.05, c - r * 1.55, r * 0.16, 0, 7); }, '#e8e8f0');
      body(() => { g.beginPath(); g.moveTo(c - r, c + r * 0.55); g.bezierCurveTo(c - r * 1.15, c - r * 1.05, c + r * 1.15, c - r * 1.05, c + r, c + r * 0.55);
        for (let i = 0; i < 4; i++) g.quadraticCurveTo(c + r - (i + 0.5) * r * 0.5, c + r * 0.95, c + r - (i + 1) * r * 0.5, c + r * 0.55); }, shade(c, c, r));
      eyes(c, c - r * 0.1, r * 0.34, r * 0.19);
      break;
    }
    case 'splitter': {
      // two fused lobes with a seam: pops into two minis
      const r = S * 0.25;
      for (const sx of [-1, 1]) body(() => { g.beginPath(); g.arc(c + sx * r * 0.62, c + r * 0.1, r * 0.95, 0, 7); }, shade(c + sx * r * 0.6, c, r));
      g.setLineDash([S * 0.03, S * 0.03]); g.lineWidth = S * 0.025; g.strokeStyle = outline;
      g.beginPath(); g.moveTo(c, c - r * 0.75); g.lineTo(c, c + r * 0.95); g.stroke(); g.setLineDash([]);
      eyes(c - r * 0.62, c - r * 0.05, r * 0.25, r * 0.16);
      eyes(c + r * 0.62, c - r * 0.05, r * 0.25, r * 0.16);
      break;
    }
    case 'mini': {
      const r = S * 0.3;
      body(() => { g.beginPath(); g.arc(c, c + r * 0.15, r * 0.9, 0, 7); }, shade(c, c, r));
      eyes(c, c, r * 0.36, r * 0.22, true);
      break;
    }
    case 'shifter': {
      // a faceted prism with a crown; gets its current color painted on at draw time
      const r = S * 0.36;
      body(() => { g.beginPath(); g.moveTo(c, c - r * 1.05); g.lineTo(c + r * 1.0, c - r * 0.15); g.lineTo(c + r * 0.6, c + r * 0.9); g.lineTo(c - r * 0.6, c + r * 0.9); g.lineTo(c - r * 1.0, c - r * 0.15); g.closePath(); }, shade(c, c, r));
      g.lineWidth = S * 0.02; g.strokeStyle = '#3a3a48';
      g.beginPath(); g.moveTo(c - r, c - r * 0.15); g.lineTo(c + r, c - r * 0.15); g.moveTo(c, c - r * 1.05); g.lineTo(c - r * 0.35, c - r * 0.15); g.lineTo(c, c + r * 0.9); g.lineTo(c + r * 0.35, c - r * 0.15); g.closePath(); g.stroke();
      body(() => { g.beginPath(); g.moveTo(c - r * 0.45, c - r * 0.8); g.lineTo(c - r * 0.5, c - r * 1.35); g.lineTo(c - r * 0.18, c - r * 1.05); g.lineTo(c, c - r * 1.45); g.lineTo(c + r * 0.18, c - r * 1.05); g.lineTo(c + r * 0.5, c - r * 1.35); g.lineTo(c + r * 0.45, c - r * 0.8); g.closePath(); }, '#9a9aa8');
      eyes(c, c + r * 0.25, r * 0.36, r * 0.18, true);
      break;
    }
    case 'bulwark': {
      // a fortress block with a crown and rivets
      const r = S * 0.37;
      body(() => { rr(g, c - r * 1.05, c - r * 0.7, r * 2.1, r * 1.65, r * 0.25); }, shade(c, c, r));
      g.fillStyle = '#3a3a48';
      for (const [dx, dy] of [[-0.8, -0.45], [0.8, -0.45], [-0.8, 0.7], [0.8, 0.7]]) { g.beginPath(); g.arc(c + dx * r, c + dy * r, r * 0.08, 0, 7); g.fill(); }
      body(() => { g.beginPath(); g.moveTo(c - r * 0.65, c - r * 0.7); g.lineTo(c - r * 0.7, c - r * 1.25); g.lineTo(c - r * 0.3, c - r * 0.95); g.lineTo(c, c - r * 1.4); g.lineTo(c + r * 0.3, c - r * 0.95); g.lineTo(c + r * 0.7, c - r * 1.25); g.lineTo(c + r * 0.65, c - r * 0.7); g.closePath(); }, '#9a9aa8');
      eyes(c, c - r * 0.05, r * 0.42, r * 0.17, true);
      g.fillStyle = '#00000030'; g.fillRect(c - r * 0.7, c + r * 0.38, r * 1.4, r * 0.12);
      break;
    }
    case 'king': {
      const r = S * 0.36;
      body(() => { g.beginPath(); g.moveTo(c - r, c + r * 0.7); g.bezierCurveTo(c - r * 1.25, c - r * 0.8, c + r * 1.25, c - r * 0.8, c + r, c + r * 0.7); g.quadraticCurveTo(c, c + r, c - r, c + r * 0.7); }, shade(c, c, r));
      body(() => { g.beginPath(); g.moveTo(c - r * 0.6, c - r * 0.45); g.lineTo(c - r * 0.65, c - r * 1.15); g.lineTo(c - r * 0.3, c - r * 0.8); g.lineTo(c, c - r * 1.3); g.lineTo(c + r * 0.3, c - r * 0.8); g.lineTo(c + r * 0.65, c - r * 1.15); g.lineTo(c + r * 0.6, c - r * 0.45); g.closePath(); }, '#9a9aa8');
      eyes(c, c + r * 0.05, r * 0.4, r * 0.2, true);
      g.beginPath(); g.arc(c, c + r * 0.45, r * 0.25, 0.15 * Math.PI, 0.85 * Math.PI); g.lineWidth = S * 0.03; g.strokeStyle = outline; g.stroke();
      break;
    }
  }
}
export { WORLD_W, WORLD_H };
