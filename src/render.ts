// Canvas 2D renderer: board, towers, enemies (greyscale -> tinted by hit color), effects, juice.
import { Game, Ev, PATH, cellCenter, COLS, ROWS, WORLD_W, WORLD_H } from './sim';
import { Col, HEX, SPRITE, ENEMY, EnemyKind, mergeResult } from './data';
import { IMG, FX_ROWS, FX_SIZE, UNIT_W, UNIT_H, unitIndex } from './assets';

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; size: number; g: number }
interface Anim { kind: string; x: number; y: number; scale: number; t: number; dur: number; rot: number; alpha?: number }
interface Line { pts: [number, number][]; col: string; w: number; t: number; dur: number; jag: boolean }
interface Txt { x: number; y: number; s: string; col: string; t: number; dur: number; size: number }
interface Decal { x: number; y: number; col: string; r: number; rot: number; t: number }

export interface DragInfo { from: number; sx: number; sy: number; over: number }
export interface ViewState {
  drag: DragInfo | null;
  selected: number;
  finger: { a: number; b: number } | null;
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
  enemySpr: Record<string, HTMLCanvasElement> = {};

  constructor(cv: HTMLCanvasElement) {
    this.cv = cv;
    this.g = cv.getContext('2d')!;
    this.buildEnemySprites();
  }
  resize(W: number, H: number, board: { x: number; y: number; cs: number }) {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = W; this.H = H;
    this.cv.width = Math.round(W * this.dpr); this.cv.height = Math.round(H * this.dpr);
    this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px';
    this.bx = board.x; this.by = board.y; this.cs = board.cs;
    this.bg = null;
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
    const kinds: EnemyKind[] = ['blot', 'dart', 'brick', 'shell', 'wisp', 'king'];
    const cols: Col[] = ['R', 'B', 'Y', 'O', 'G', 'P', 'W', 'K'];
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
      case 'dmg':
        this.text(ev.x + (Math.random() - 0.5) * 0.3, ev.y, String(ev.v), ev.col === 'W' ? '#fffbe0' : ev.col === 'K' ? '#d4b0ff' : HEX[ev.col], ev.crit ? 0.62 : 0.4, 0.7);
        break;
      case 'kill': {
        const c = HEX[ev.col];
        this.burst(ev.x, ev.y, c, ev.kind === 'king' ? 40 : 12, 3.2);
        this.anim('splash', ev.x, ev.y, 0.9, 0.3);
        if (this.decals.length > 70) this.decals.shift();
        this.decals.push({ x: ev.x + (Math.random() - 0.5) * 0.2, y: ev.y + (Math.random() - 0.5) * 0.2, col: c, r: 0.22 + Math.random() * 0.16, rot: Math.random() * 6, t: 0 });
        break;
      }
      case 'bosskill':
        this.shake(10); this.flash('#ffffff', 0.55);
        this.anim('ring', ev.x, ev.y, 4, 0.6);
        for (const c of ['R', 'B', 'Y', 'O', 'G', 'P'] as Col[]) this.burst(ev.x, ev.y, HEX[c], 14, 5);
        // the boss always dies on the edge path: keep the banner inside the board so it is never clipped
        this.text(WORLD_W / 2, Math.max(1.4, Math.min(WORLD_H - 1.2, ev.y - 0.8)), 'BOSS DOWN!', '#ffe14d', 0.9, 1.6);
        break;
      case 'merge': {
        const [x, y] = cellCenter(ev.idx);
        const big = ev.kind === 'prism';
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
        this.shake(6); this.vignette = 1;
        { const [x, y] = PATH[PATH.length - 1]; this.burst(x, y, '#ff5a5a', 14, 3); }
        break;
      case 'revive':
        this.flash('#bff7ff', 0.6); this.shake(6);
        { const [x, y] = PATH[PATH.length - 1]; this.anim('ring', x, y, 5, 0.7); }
        break;
      case 'gold': break;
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
  text(x: number, y: number, s: string, col: string, size: number, dur: number) {
    if (this.txts.length > 80) this.txts.shift();
    this.txts.push({ x, y, s, col, t: 0, dur, size });
  }
  shake(a: number) { this.shakeA = Math.min(14, Math.max(this.shakeA, a)); }
  flash(col: string, a: number) { this.flashCol = col; this.flashA = Math.max(this.flashA, a); }

  // ---------------- background ----------------
  buildBg() {
    const c = document.createElement('canvas');
    c.width = this.cv.width; c.height = this.cv.height;
    const g = c.getContext('2d')!;
    g.scale(this.dpr, this.dpr);
    const grd = g.createLinearGradient(0, 0, 0, this.H);
    grd.addColorStop(0, '#1b1838'); grd.addColorStop(1, '#2a1f4a');
    g.fillStyle = grd; g.fillRect(0, 0, this.W, this.H);
    // soft paint blobs
    const cols = ['#ff4b4b', '#3c8cff', '#ffd23c', '#36d36a', '#a65cff', '#ff9630'];
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26; i++) {
      const x = rnd() * this.W, y = rnd() * this.H, r = 30 + rnd() * 140;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, cols[i % cols.length] + '22'); rg.addColorStop(1, cols[i % cols.length] + '00');
      g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const cs = this.cs;
    // board slab
    g.save();
    g.shadowColor = '#0008'; g.shadowBlur = cs * 0.4; g.shadowOffsetY = cs * 0.12;
    rr(g, this.wx(0.05), this.wy(0.05), cs * (WORLD_W - 0.1), cs * (WORLD_H - 0.1), cs * 0.4);
    g.fillStyle = '#2b2d4a'; g.fill();
    g.restore();
    // path lane
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    PATH.forEach(([x, y], i) => i ? g.lineTo(this.wx(x), this.wy(y)) : g.moveTo(this.wx(x), this.wy(y)));
    g.strokeStyle = '#1d1e33'; g.lineWidth = cs * 0.92; g.stroke();
    g.strokeStyle = '#4b4f72'; g.lineWidth = cs * 0.78; g.stroke();
    g.strokeStyle = '#575c84'; g.lineWidth = cs * 0.5; g.stroke();
    // tiles
    for (let i = 0; i < COLS * ROWS; i++) {
      const [x, y] = cellCenter(i);
      const c0 = (i % COLS + Math.floor(i / COLS)) % 2;
      rr(g, this.wx(x - 0.46), this.wy(y - 0.46), cs * 0.92, cs * 0.92, cs * 0.16);
      g.fillStyle = c0 ? '#3d4166' : '#434870'; g.fill();
      rr(g, this.wx(x - 0.46), this.wy(y - 0.46), cs * 0.92, cs * 0.22, cs * 0.16);
      g.fillStyle = '#ffffff10'; g.fill();
    }
    this.bg = c;
  }

  // ---------------- frame ----------------
  draw(game: Game, vs: ViewState, dt: number) {
    this.t += dt;
    const g = this.g, cs = this.cs;
    if (!this.bg) this.buildBg();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.bg!, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // shake
    this.shakeA = Math.max(0, this.shakeA - dt * 30);
    if (this.shakeA > 0.2) g.translate((Math.random() - 0.5) * this.shakeA, (Math.random() - 0.5) * this.shakeA);

    // path direction chevrons
    g.save();
    g.globalAlpha = 0.35;
    g.fillStyle = '#9aa0d0';
    const total = PATH.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - PATH[i][0], p[1] - PATH[i][1]), 0);
    for (let s = (this.t * 0.8) % 1; s < total; s += 1) {
      const [x, y, a] = pathAt(s);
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

    // tray: upcoming enemies of this wave
    this.drawTray(game);
    // portal & core
    this.drawPortal();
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

    // selected range
    if (vs.selected >= 0 && game.grid[vs.selected]) {
      const u = game.grid[vs.selected]!;
      const [x, y] = cellCenter(vs.selected);
      const r = Math.min(game.unitRange(u), 12);
      g.beginPath(); g.arc(this.wx(x), this.wy(y), r * cs, 0, 7);
      g.fillStyle = (u.col === 'J' ? '#ffffff' : HEX[u.col]) + '22'; g.fill();
      g.setLineDash([6, 6]); g.lineWidth = 2; g.strokeStyle = (u.col === 'J' ? '#ffffff' : HEX[u.col]) + 'aa'; g.stroke(); g.setLineDash([]);
    }

    // drag target highlights
    if (vs.drag) {
      const a = game.grid[vs.drag.from];
      for (let i = 0; i < game.grid.length; i++) {
        if (i === vs.drag.from) continue;
        const b = game.grid[i];
        const [x, y] = cellCenter(i);
        const res = a && b ? mergeResult(a.col, a.tier, b.col, b.tier) : null;
        if (res) {
          const pulse = 0.6 + 0.4 * Math.sin(this.t * 10);
          rr(g, this.wx(x - 0.48), this.wy(y - 0.48), cs * 0.96, cs * 0.96, cs * 0.18);
          g.lineWidth = 3 + (i === vs.drag.over ? 3 : 0); g.strokeStyle = res.col === 'W' || res.col === 'J' ? '#ffffff' : HEX[res.col];
          g.globalAlpha = pulse; g.stroke(); g.globalAlpha = 1;
        } else if (i === vs.drag.over) {
          rr(g, this.wx(x - 0.48), this.wy(y - 0.48), cs * 0.96, cs * 0.96, cs * 0.18);
          g.lineWidth = 2; g.strokeStyle = '#ffffff66'; g.stroke();
        }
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
      this.drawUnit(u.col, u.tier, this.wx(x), this.wy(y), cs * pop, u.kick, u.flash, u.id, game.hasteAura[i] > 0);
    }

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
    for (const tx of this.txts) {
      tx.t += dt;
      const k = tx.t / tx.dur; if (k >= 1) continue;
      const sz = tx.size * cs * (k < 0.15 ? 0.6 + k / 0.15 * 0.5 : 1.1 - (k - 0.15) * 0.15);
      g.font = `${Math.round(sz)}px Jua, sans-serif`;
      g.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      g.lineWidth = Math.max(2, sz * 0.16); g.strokeStyle = '#1a1530';
      const y = this.wy(tx.y - k * 0.6);
      g.strokeText(tx.s, this.wx(tx.x), y);
      g.fillStyle = tx.col; g.fillText(tx.s, this.wx(tx.x), y);
    }
    g.globalAlpha = 1;
    this.txts = this.txts.filter(t => t.t < t.dur);

    // dragged unit on top
    if (vs.drag) {
      const u = game.grid[vs.drag.from];
      if (u) this.drawUnit(u.col, u.tier, vs.drag.sx, vs.drag.sy + cs * 0.2, cs * 1.2, 0, 0, u.id);
      if (u && vs.drag.over >= 0 && game.grid[vs.drag.over]) {
        const b = game.grid[vs.drag.over]!;
        const res = mergeResult(u.col, u.tier, b.col, b.tier);
        if (res) {
          const [x, y] = this.cellScreen(vs.drag.over);
          g.globalAlpha = 0.85;
          this.drawUnit(res.col, res.tier, x + cs * 0.55, y - cs * 0.55, cs * 0.55, 0, 0.6, 0);
          g.globalAlpha = 1;
        }
      }
    }

    // tutorial finger
    if (vs.finger) {
      const [ax, ay] = this.cellScreen(vs.finger.a);
      const [bx, by] = this.cellScreen(vs.finger.b);
      const k = (this.t % 1.8) / 1.8;
      const m = k < 0.15 ? 0 : k > 0.75 ? 1 : easeInOut((k - 0.15) / 0.6);
      const x = ax + (bx - ax) * m, y = ay + (by - ay) * m;
      if (k > 0.1 && k < 0.85) { g.globalAlpha = 0.5; this.drawGhostTrail(ax, ay, x, y); g.globalAlpha = 1; }
      this.drawFinger(x, y, k < 0.12 || k > 0.8);
    } else if (vs.fingerPt) {
      const k = (this.t % 1.2) / 1.2;
      this.drawFinger(vs.fingerPt.x, vs.fingerPt.y + Math.sin(k * Math.PI * 2) * 6, k > 0.5);
    }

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

  drawUnit(col: Col, tier: number, x: number, y: number, size: number, kick: number, flash: number, id: number, hasted = false) {
    const g = this.g;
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
    g.drawImage(IMG.units, idx * UNIT_W, 0, UNIT_W, UNIT_H, x - w / 2, y - h * 0.62 + bob, w, h);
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

  drawEnemy(e: import('./sim').Enemy) {
    const g = this.g, cs = this.cs;
    const d = ENEMY[e.kind];
    const x = this.wx(e.x), y0 = this.wy(e.y);
    const hop = e.flying ? Math.sin(e.phase) * cs * 0.06 - cs * 0.25 : -Math.abs(Math.sin(e.phase)) * cs * 0.06;
    const size = d.size * 2 * cs * 1.05;
    // shadow
    g.globalAlpha = 0.35; g.fillStyle = '#000';
    g.beginPath(); g.ellipse(x, y0 + size * 0.3, size * 0.36, size * 0.12, 0, 0, 7); g.fill(); g.globalAlpha = 1;
    const y = y0 + hop;
    const sq = e.hitT > 0 ? 1 + e.hitT * 0.8 : 1;
    const wv = size * sq, hv = size / sq;
    g.drawImage(this.enemySpr[e.kind], x - wv / 2, y - hv * 0.6, wv, hv);
    if (e.tint && e.tintAmt > 0.02) {
      g.globalAlpha = Math.min(1, e.tintAmt);
      g.drawImage(this.enemySpr[e.kind + e.tint], x - wv / 2, y - hv * 0.6, wv, hv);
      g.globalAlpha = 1;
    }
    if (e.hitT > 0.06) {
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.5;
      g.drawImage(this.enemySpr[e.kind], x - wv / 2, y - hv * 0.6, wv, hv);
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
    // status
    if (e.slowT > 0) { g.strokeStyle = '#7cc4ff'; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y0 + size * 0.28, size * 0.42, size * 0.14, 0, 0, 7); g.stroke(); }
    if (e.stunT > 0) for (let k = 0; k < 3; k++) { const a = this.t * 6 + k * 2.1; star(g, x + Math.cos(a) * size * 0.3, y - size * 0.55 + Math.sin(a) * size * 0.08, size * 0.08, '#ffe14d'); }
    if (e.poisonT > 0) { g.fillStyle = '#7dff9e'; g.beginPath(); g.arc(x + Math.sin(this.t * 5 + e.id) * size * 0.2, y - size * 0.5 - ((this.t + e.id) % 1) * size * 0.3, size * 0.06, 0, 7); g.fill(); }
    // hp bar
    if (e.hp < e.maxHp || e.boss) {
      const bw = e.boss ? cs * 1.6 : size * 0.8, bh = e.boss ? 7 : 4;
      const by = y - hv * 0.65 - bh - 2;
      g.fillStyle = '#000a'; g.fillRect(x - bw / 2 - 1, by - 1, bw + 2, bh + 2);
      g.fillStyle = e.boss ? '#ff4d7a' : '#ff6b6b'; g.fillRect(x - bw / 2, by, bw * Math.max(0, e.hp / e.maxHp), bh);
    }
    void cs;
  }

  drawTray(game: Game) {
    const g = this.g, cs = this.cs;
    const x0 = this.wx(1.25), y0 = this.wy(6.2), w = cs * 4.5, h = cs * 0.95;
    rr(g, x0, y0, w, h, cs * 0.25); g.fillStyle = '#00000033'; g.fill();
    const q = game.queue.slice(0, 9);
    const sz = cs * 0.5;
    q.forEach((k, i) => {
      const spr = this.enemySpr[k];
      const big = k === 'king' ? 1.35 : 1;
      g.globalAlpha = 0.85 - i * 0.07;
      g.drawImage(spr, x0 + cs * 0.15 + i * sz * 0.95 - (big - 1) * sz / 2, y0 + h / 2 - sz * big * 0.55, sz * big, sz * big);
    });
    g.globalAlpha = 1;
    if (game.queue.length > 9) {
      g.font = `${Math.round(cs * 0.3)}px Jua, sans-serif`; g.fillStyle = '#ffffffaa'; g.textAlign = 'right'; g.textBaseline = 'middle';
      g.fillText('+' + (game.queue.length - 9), x0 + w - cs * 0.12, y0 + h / 2);
    }
  }
  drawPortal() {
    const g = this.g, cs = this.cs;
    const [px, py] = PATH[0];
    const x = this.wx(px), y = this.wy(py - 0.4);
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      g.ellipse(x, y, cs * (0.48 - i * 0.09), cs * (0.24 - i * 0.045), 0, this.t * (2 + i), this.t * (2 + i) + 4.5);
      g.strokeStyle = ['#8a8aa0', '#b0b0c8', '#d0d0e0', '#ffffff'][i]; g.lineWidth = 3; g.stroke();
    }
  }
  drawCore(game: Game) {
    const g = this.g, cs = this.cs;
    const [px, py] = PATH[PATH.length - 1];
    const x = this.wx(px), y = this.wy(py + 0.15);
    const k = game.coreHp / game.coreMax;
    const rg = g.createRadialGradient(x, y, 0, x, y, cs * 0.9);
    rg.addColorStop(0, `rgba(200,240,255,${0.35 + 0.15 * Math.sin(this.t * 3)})`); rg.addColorStop(1, 'rgba(200,240,255,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, cs * 0.9, 0, 7); g.fill();
    const idx = unitIndex('white');
    const w = cs * 0.95, h = w * UNIT_H / UNIT_W;
    g.drawImage(IMG.units, idx * UNIT_W, 0, UNIT_W, UNIT_H, x - w / 2, y - h * 0.7 + Math.sin(this.t * 2) * 3, w, h);
    // hp ring
    g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.arc(x, y - cs * 0.1, cs * 0.58, Math.PI * 0.75, Math.PI * 2.25); g.strokeStyle = '#0007'; g.stroke();
    g.beginPath(); g.arc(x, y - cs * 0.1, cs * 0.58, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * k));
    g.strokeStyle = k > 0.5 ? '#6dffb0' : k > 0.25 ? '#ffd23c' : '#ff4b4b'; g.stroke();
  }
}

// ---------------- helpers ----------------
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
function pathAt(s: number): [number, number, number] {
  for (let i = 0; i < PATH.length - 1; i++) {
    const [ax, ay] = PATH[i], [bx, by] = PATH[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    if (s <= len) return [ax + (bx - ax) * s / len, ay + (by - ay) * s / len, Math.atan2(by - ay, bx - ax)];
    s -= len;
  }
  const l = PATH[PATH.length - 1];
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
