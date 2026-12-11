// v1.2 store-cover compositor (bundled by scripts/make_covers.mjs, rendered in headless Chromium).
// High-CTR arcade art readable at 250 px: a giant grey boss with a crown looming over the board,
// towers standing on it, a horde of invaders, and the red + yellow elementals slamming together as
// an orange explosion (the merge hook). Only the game title appears as text (CrazyGames rule).
import { drawEnemyShape } from '../src/render';

type Img = HTMLImageElement;
const load = (src: string) => new Promise<Img>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

const COL: Record<string, string> = { red: '#ff3b3b', yellow: '#ffd23c', blue: '#3c8cff', orange: '#ff8a1e', green: '#ff3b3b', purple: '#a65cff', white: '#f4f9ff', black: '#5a2a8c' };

function rnd(seed: number) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
function hexA(c: string, a: number) { const n = parseInt(c.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
function glow(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: string, a: number) {
  const rg = g.createRadialGradient(x, y, 0, x, y, r);
  rg.addColorStop(0, hexA(col, a)); rg.addColorStop(0.5, hexA(col, a * 0.45)); rg.addColorStop(1, hexA(col, 0));
  g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}
function splat(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: string, R: () => number, a = 0.9) {
  g.save(); g.globalAlpha = a; g.fillStyle = col;
  g.beginPath(); g.ellipse(x, y, r, r * (0.72 + R() * 0.2), R() * 3, 0, 7); g.fill();
  for (let i = 0; i < 11; i++) {
    const an = R() * Math.PI * 2, d = r * (0.85 + R() * 1.0), rr = r * (0.05 + R() * 0.16);
    g.beginPath(); g.arc(x + Math.cos(an) * d, y + Math.sin(an) * d * 0.85, rr, 0, 7); g.fill();
  }
  g.restore();
}
/** chunky cartoon impact: hot white core, orange body, spiky rays */
function impact(g: CanvasRenderingContext2D, x: number, y: number, r: number, R: () => number) {
  g.save(); g.translate(x, y);
  glow(g, 0, 0, r * 2.1, '#ffb03a', 0.8);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + R() * 0.12, len = r * (1.4 + R() * 1.2), w = r * 0.16;
    g.beginPath(); g.moveTo(0, 0);
    g.lineTo(Math.cos(a - 0.07) * len, Math.sin(a - 0.07) * len);
    g.lineTo(Math.cos(a) * len * 1.25, Math.sin(a) * len * 1.25);
    g.lineTo(Math.cos(a + 0.07) * len, Math.sin(a + 0.07) * len);
    g.closePath(); g.fillStyle = i % 2 ? '#ffd23c' : '#ff8a1e'; g.fill();
  }
  g.beginPath(); g.arc(0, 0, r * 0.95, 0, 7); g.fillStyle = '#ff5c10'; g.fill();
  g.beginPath(); g.arc(0, 0, r * 0.66, 0, 7); g.fillStyle = '#ffd23c'; g.fill();
  g.beginPath(); g.arc(0, 0, r * 0.36, 0, 7); g.fillStyle = '#fffdf2'; g.fill();
  g.restore();
}
function bolt(g: CanvasRenderingContext2D, pts: [number, number][], w: number, col: string, R: () => number) {
  for (const pass of [0, 1]) {
    g.beginPath();
    pts.forEach(([x, y], i) => {
      if (!i) { g.moveTo(x, y); return; }
      const [px, py] = pts[i - 1];
      for (let k = 1; k <= 5; k++) g.lineTo(px + (x - px) * k / 5 + (k < 5 ? (R() - 0.5) * w * 5 : 0), py + (y - py) * k / 5 + (k < 5 ? (R() - 0.5) * w * 5 : 0));
    });
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = pass ? '#ffffff' : col; g.lineWidth = pass ? w * 0.45 : w * 1.9; g.globalAlpha = pass ? 1 : 0.75; g.stroke();
  }
  g.globalAlpha = 1;
}
function enemyCanvas(kind: Parameters<typeof drawEnemyShape>[1], size: number, tint?: string, tintA = 0) {  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  drawEnemyShape(g, kind, size);
  if (tint && tintA > 0) {
    const t = document.createElement('canvas'); t.width = t.height = size;
    const tg = t.getContext('2d')!;
    tg.drawImage(c, 0, 0); tg.globalCompositeOperation = 'multiply'; tg.fillStyle = tint; tg.fillRect(0, 0, size, size);
    tg.globalCompositeOperation = 'destination-in'; tg.drawImage(c, 0, 0);
    g.globalAlpha = tintA; g.drawImage(t, 0, 0); g.globalAlpha = 1;
  }
  return c;
}

async function draw(W: number, H: number) {
  const cv = document.getElementById('c') as HTMLCanvasElement;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  const R = rnd(20261211);
  const U: Record<string, Img> = {};
  for (const n of ['red', 'yellow', 'blue', 'orange', 'green', 'purple', 'white', 'black']) U[n] = await load(`../source/hires/unit_${n}@6x.png`);
  const logo = await load('../source/hires/logo_title@2x.png');

  const ratio = H / W;
  const port = ratio > 1.2, sq = ratio > 0.92 && ratio <= 1.2;
  const m = Math.min(W, H);
  const X = (f: number) => f * W, Y = (f: number) => f * H, S = (f: number) => f * m;
  const groundY = port ? 0.845 : sq ? 0.80 : 0.775;   // where the board strip starts

  // ---------------------------------------------------------------- sky: warm on the left, cold on the right
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#2c0a52');
  sky.addColorStop(0.30, '#8e1a63');
  sky.addColorStop(0.58, '#e83b4f');
  sky.addColorStop(0.80, '#ff8a2e');
  sky.addColorStop(1, '#ffc73c');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // cool violet mass behind the boss (separates the grey monster from the warm side)
  glow(g, port ? X(0.5) : X(0.80), Y(0.52), S(port ? 0.85 : 0.72), '#4a1f9a', 0.85);
  // warm backlight on the merge side (no sun disc: the explosion is the bright focal point)
  const sunX = port ? X(0.36) : sq ? X(0.30) : X(0.34), sunY = port ? Y(0.62) : Y(0.60), sunR = S(port ? 0.5 : 0.42);
  glow(g, sunX, sunY, sunR * 2.2, '#ffc24a', 0.55);
  g.save(); g.translate(sunX, sunY);
  for (let i = 0; i < 14; i++) {
    g.rotate(Math.PI * 2 / 14 + (R() - 0.5) * 0.05);
    const len = Math.max(W, H) * 1.3, wid = S(0.045 + R() * 0.05);
    const gr = g.createLinearGradient(0, 0, len, 0);
    gr.addColorStop(0, 'rgba(255,248,210,0.35)'); gr.addColorStop(1, 'rgba(255,170,60,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(0, 0); g.lineTo(len, -wid); g.lineTo(len, wid); g.closePath(); g.fill();
  }
  g.restore();

  // ---------------------------------------------------------------- giant boss (the hero of the cover)
  const bossSz = S(port ? 1.22 : sq ? 1.04 : 1.34);
  const bossX = port ? X(0.52) : sq ? X(0.70) : X(0.735);
  const bossFoot = Y(groundY) + bossSz * 0.14;
  const boss = enemyCanvas('king', Math.round(bossSz), '#9c9cb2', 0.55);
  // ground shadow
  g.globalAlpha = 0.4; g.fillStyle = '#2a0722';
  g.beginPath(); g.ellipse(bossX, bossFoot, bossSz * 0.34, bossSz * 0.06, 0, 0, 7); g.fill(); g.globalAlpha = 1;
  g.drawImage(boss, bossX - bossSz / 2, bossFoot - bossSz * 0.6);
  // the game's hook on the boss itself: the side the explosion hits is washed with the colour
  g.drawImage(enemyCanvas('king', Math.round(bossSz), '#ff5a2a', 0.45), bossX - bossSz / 2, bossFoot - bossSz * 0.6);
  // warm rim light on the side facing the explosion
  {
    const rim = g.createLinearGradient(bossX - bossSz * 0.52, 0, bossX + bossSz * 0.05, 0);
    rim.addColorStop(0, 'rgba(255,150,50,0.75)'); rim.addColorStop(1, 'rgba(255,150,50,0)');
    g.save(); g.globalCompositeOperation = 'source-atop';
    g.fillStyle = rim; g.fillRect(bossX - bossSz / 2, bossFoot - bossSz * 0.62, bossSz, bossSz);
    g.restore();
  }
  // angry red eyes
  glow(g, bossX - bossSz * 0.088, bossFoot - bossSz * 0.395, bossSz * 0.05, '#ff2f2f', 0.85);
  glow(g, bossX + bossSz * 0.088, bossFoot - bossSz * 0.395, bossSz * 0.05, '#ff2f2f', 0.85);

  // ---------------------------------------------------------------- board strip with towers (reads as tower defense)
  const gy = Y(groundY), gh = H - gy;
  g.save();
  const board = g.createLinearGradient(0, gy, 0, H);
  board.addColorStop(0, '#241a4e'); board.addColorStop(1, '#120c2c');
  g.fillStyle = board; g.fillRect(0, gy, W, gh);
  g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, gy, W, Math.max(2, S(0.004)));
  // tile grid with a shallow perspective
  const cols = port ? 5 : sq ? 6 : 9, rows = 2;
  for (let r = 0; r < rows; r++) {
    const t0 = r / rows, t1 = (r + 1) / rows;
    const y0 = gy + gh * t0, y1 = gy + gh * t1;
    for (let c = 0; c < cols; c++) {
      const inset = (1 - (r + 1) / (rows + 0.6)) * S(0.006);
      const x0 = W * (c / cols) + inset, x1 = W * ((c + 1) / cols) - inset;
      g.fillStyle = r % 2 === c % 2 ? 'rgba(120,130,205,0.42)' : 'rgba(96,106,175,0.42)';
      g.beginPath(); g.moveTo(x0, y0 + S(0.004)); g.lineTo(x1, y0 + S(0.004)); g.lineTo(x1, y1 - S(0.004)); g.lineTo(x0, y1 - S(0.004)); g.closePath(); g.fill();
    }
  }
  g.restore();

  // towers standing on the board
  const towers: [string, number, number][] = port
    ? [['red', 0.18, 0.20], ['yellow', 0.82, 0.20], ['blue', 0.5, 0.19]]
    : sq ? [['red', 0.14, 0.24], ['orange', 0.32, 0.26], ['blue', 0.5, 0.22]]
      : [['red', 0.16, 0.24], ['orange', 0.30, 0.28], ['yellow', 0.44, 0.25], ['blue', 0.58, 0.22], ['green', 0.70, 0.19]];
  for (const [n, fx, fh] of towers) {
    const h = S(fh), w = h * U[n].width / U[n].height;
    const x = X(fx), y = Y(groundY) + S(port ? 0.045 : 0.05);
    g.globalAlpha = 0.45; g.fillStyle = '#08051a';
    g.beginPath(); g.ellipse(x, y + h * 0.02, w * 0.42, h * 0.08, 0, 0, 7); g.fill(); g.globalAlpha = 1;
    glow(g, x, y - h * 0.35, h * 0.6, COL[n], 0.5);
    g.drawImage(U[n], x - w / 2, y - h * 0.82, w, h);
  }

  // core: the prism you defend
  {
    const h = S(port ? 0.22 : sq ? 0.20 : 0.26), w = h * U.white.width / U.white.height;
    const x = port ? X(0.5) : sq ? X(0.62) : X(0.845), y = Y(groundY) + S(port ? 0.02 : 0.03);
    glow(g, x, y - h * 0.4, h * 0.9, '#bfefff', 0.85);
    g.drawImage(U.white, x - w / 2, y - h * 0.82, w, h);
  }

  // horde walking on the board
  const horde: [string, string, number, number][] = port
    ? [['blot', COL.yellow, 0.30, 0.9], ['blot', COL.blue, 0.42, 0.92], ['brick', '#c9c9d2', 0.6, 0.88], ['blot', COL.red, 0.7, 0.93]]
    : sq ? [['blot', COL.red, 0.66, 0.9], ['dart', '#c9c9d2', 0.78, 0.86], ['blot', COL.orange, 0.84, 0.93]]
      : [['blot', COL.red, 0.24, 0.90], ['blot', COL.yellow, 0.36, 0.93], ['blot', COL.blue, 0.50, 0.90], ['dart', '#c9c9d2', 0.63, 0.94], ['shell', COL.orange, 0.75, 0.89]];
  for (const [kind, tint, fx, fy] of horde) {
    const sz = S(port ? 0.085 : 0.075) * 1.9;
    const e = enemyCanvas(kind as Parameters<typeof drawEnemyShape>[1], Math.round(sz), tint, 0.85);
    const x = X(fx), y = Y(fy) + S(0.02);
    g.globalAlpha = 0.5; g.fillStyle = '#08051a'; g.beginPath(); g.ellipse(x, y, sz * 0.3, sz * 0.08, 0, 0, 7); g.fill(); g.globalAlpha = 1;
    g.drawImage(e, x - sz / 2, y - sz * 0.58);
  }

  // ---------------------------------------------------------------- the merge: red + yellow -> orange
  const colX = port ? X(0.5) : sq ? X(0.34) : X(0.335);
  const colY = port ? Y(0.71) : sq ? Y(0.63) : Y(0.60);
  const redH = S(port ? 0.28 : sq ? 0.32 : 0.44);
  const yelH = S(port ? 0.26 : sq ? 0.28 : 0.38);
  const gap = redH * 0.40;
  splat(g, colX, Y(groundY) + S(0.02), redH * 0.42, '#ff8a1e', R, 0.45);
  {
    const w = redH * U.red.width / U.red.height;
    const x = colX - gap - w * 0.40, y = colY;
    glow(g, x, y - redH * 0.15, redH * 0.7, COL.red, 0.6);
    g.save(); g.translate(x, y); g.rotate(-0.16); g.drawImage(U.red, -w / 2, -redH * 0.6, w, redH); g.restore();
  }
  {
    const w = yelH * U.yellow.width / U.yellow.height;
    const x = colX + gap + w * 0.40, y = colY - yelH * 0.04;
    glow(g, x, y - yelH * 0.15, yelH * 0.7, COL.yellow, 0.6);
    g.save(); g.translate(x, y); g.rotate(0.18); g.drawImage(U.yellow, -w / 2, -yelH * 0.6, w, yelH); g.restore();
  }
  impact(g, colX, colY - redH * 0.06, redH * 0.40, R);
  bolt(g, [[colX + gap * 2.3, colY - yelH * 0.5], [colX + gap * 3.6, colY - yelH * 1.1], [bossX - bossSz * 0.20, bossFoot - bossSz * 0.55]], S(0.011), '#ffe14d', R);

  // ---------------------------------------------------------------- sparkles + vignette
  for (let i = 0; i < 22; i++) {
    const x = R() * W, y = R() * H * 0.72, r = S(0.003 + R() * 0.006);
    g.fillStyle = '#fffbe8'; g.globalAlpha = 0.3 + R() * 0.45;
    g.beginPath(); g.moveTo(x, y - r * 3); g.lineTo(x + r, y); g.lineTo(x, y + r * 3); g.lineTo(x - r, y); g.closePath(); g.fill();
  }
  g.globalAlpha = 1;
  const vig = g.createRadialGradient(W * 0.5, H * 0.46, m * 0.55, W * 0.5, H * 0.46, m * 1.05);
  vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(30,0,40,0.30)');
  g.fillStyle = vig; g.fillRect(0, 0, W, H);

  // ---------------------------------------------------------------- title (the only text)
  const lw = port ? W * 0.90 : sq ? W * 0.76 : W * 0.48;
  const lh = lw * logo.height / logo.width;
  const ly = port ? H * 0.018 : sq ? H * 0.022 : H * 0.028;
  const lx = port || sq ? (W - lw) / 2 : W * 0.035;
  g.save();
  g.shadowColor = 'rgba(30,0,50,0.85)'; g.shadowBlur = S(0.035); g.shadowOffsetY = S(0.013);
  g.drawImage(logo, lx, ly, lw, lh);
  g.restore();
  (window as unknown as { done: boolean }).done = true;
}
const q = new URLSearchParams(location.search);
draw(+q.get('w')!, +q.get('h')!);
