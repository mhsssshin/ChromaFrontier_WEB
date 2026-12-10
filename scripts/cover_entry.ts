// Store-cover compositor (bundled by scripts/make_covers.mjs, rendered in headless Chromium).
// Only the game title appears as text (CrazyGames cover rules: no other words, icons or borders).
import { drawEnemyShape } from '../src/render';

type Img = HTMLImageElement;
const load = (src: string) => new Promise<Img>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

const COLS = ['#ff4b4b', '#ffd23c', '#3c8cff', '#36d36a', '#a65cff', '#ff9630'];

function rnd(seed: number) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

function splat(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: string, R: () => number, a = 0.9) {
  g.save(); g.globalAlpha = a; g.fillStyle = col;
  g.beginPath(); g.ellipse(x, y, r, r * (0.75 + R() * 0.2), R() * 3, 0, 7); g.fill();
  for (let i = 0; i < 9; i++) {
    const an = R() * Math.PI * 2, d = r * (0.9 + R() * 0.9), rr = r * (0.06 + R() * 0.16);
    g.beginPath(); g.arc(x + Math.cos(an) * d, y + Math.sin(an) * d, rr, 0, 7); g.fill();
  }
  g.restore();
}
function glow(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: string, a: number) {
  const rg = g.createRadialGradient(x, y, 0, x, y, r);
  rg.addColorStop(0, col + Math.round(a * 255).toString(16).padStart(2, '0')); rg.addColorStop(1, col + '00');
  g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
}
function enemy(kind: Parameters<typeof drawEnemyShape>[1], size: number, tint?: string, tintA = 0) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  drawEnemyShape(g, kind, size);
  if (tint) {
    const t = document.createElement('canvas'); t.width = t.height = size;
    const tg = t.getContext('2d')!;
    tg.drawImage(c, 0, 0); tg.globalCompositeOperation = 'multiply'; tg.fillStyle = tint; tg.fillRect(0, 0, size, size);
    tg.globalCompositeOperation = 'destination-in'; tg.drawImage(c, 0, 0);
    g.globalAlpha = tintA; g.drawImage(t, 0, 0);
  }
  return c;
}
function bolt(g: CanvasRenderingContext2D, pts: [number, number][], w: number, col: string, R: () => number) {
  for (const pass of [0, 1]) {
    g.beginPath();
    pts.forEach(([x, y], i) => {
      if (!i) { g.moveTo(x, y); return; }
      const [px, py] = pts[i - 1];
      for (let k = 1; k <= 4; k++) g.lineTo(px + (x - px) * k / 4 + (k < 4 ? (R() - 0.5) * w * 4 : 0), py + (y - py) * k / 4 + (k < 4 ? (R() - 0.5) * w * 4 : 0));
    });
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = pass ? '#ffffff' : col; g.lineWidth = pass ? w * 0.4 : w * 1.6; g.globalAlpha = pass ? 1 : 0.7; g.stroke();
  }
  g.globalAlpha = 1;
}

async function draw(W: number, H: number) {
  const cv = document.getElementById('c') as HTMLCanvasElement;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  const U: Record<string, Img> = {};
  for (const n of ['red', 'blue', 'yellow', 'orange', 'purple', 'green', 'white', 'black']) U[n] = await load(`../source/hires/unit_${n}@6x.png`);
  const logo = await load("../source/hires/logo_title@2x.png");
  const R = rnd(42);
  const S = Math.min(W, H);
  const port = H >= W * 0.95;
  const sq = port && H < W * 1.2;

  // background
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#2b1f63'); bg.addColorStop(0.6, '#1a1440'); bg.addColorStop(1, '#0f0b26');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 14; i++) glow(g, R() * W, R() * H, S * (0.25 + R() * 0.35), COLS[i % COLS.length], 0.22);
  // light rays from the prism
  const cx = W * 0.5, cy = sq ? H * 0.56 : port ? H * 0.58 : H * 0.68;
  g.save(); g.translate(cx, cy);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3 + (R() - 0.5) * 0.2);
    const gr = g.createLinearGradient(0, 0, Math.max(W, H), 0);
    gr.addColorStop(0, COLS[i] + '55'); gr.addColorStop(1, COLS[i] + '00');
    g.fillStyle = gr; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.max(W, H), -S * 0.12); g.lineTo(Math.max(W, H), S * 0.12); g.closePath(); g.fill();
  }
  g.restore();
  // paint splats
  for (let i = 0; i < 10; i++) splat(g, R() * W, H * (0.62 + R() * 0.4), S * (0.025 + R() * 0.045), COLS[i % COLS.length], R, 0.5);

  const unit = (n: string, x: number, y: number, h: number, a = 1) => {
    const im = U[n]; const w = h * im.width / im.height;
    glow(g, x, y - h * 0.15, h * 0.7, n === 'white' ? '#ffffff' : n === 'black' ? '#a65cff' : ({ red: '#ff4b4b', blue: '#3c8cff', yellow: '#ffd23c', orange: '#ff9630', purple: '#a65cff', green: '#36d36a' } as Record<string, string>)[n], 0.45);
    g.globalAlpha = a; g.drawImage(im, x - w / 2, y - h * 0.62, w, h); g.globalAlpha = 1;
  };

  // central prism + the three primaries
  const k = sq ? S / 1250 : S / 1080;
  unit('white', cx, cy + 40 * k, (port ? 560 : 480) * k);
  const ring = port ? 300 * k : 360 * k;
  const pos = port
    ? { red: [cx - ring * (sq ? 1.25 : 1), cy + (sq ? 230 : 300) * k], yellow: [cx + ring * (sq ? 1.25 : 1), cy + (sq ? 230 : 300) * k], blue: [cx, cy + (sq ? 400 : 520) * k] }
    : { red: [cx - ring * 1.45, cy + 130 * k], yellow: [cx + ring * 1.45, cy + 130 * k], blue: [cx - ring * 2.45, cy + 330 * k] };
  // colour streams into the prism
  g.lineCap = 'round';
  for (const [n, c] of [['red', '#ff4b4b'], ['yellow', '#ffd23c'], ['blue', '#3c8cff']] as const) {
    const [x, y] = pos[n];
    g.strokeStyle = c + 'aa'; g.lineWidth = 26 * k;
    g.beginPath(); g.moveTo(x, y - 60 * k); g.quadraticCurveTo((x + cx) / 2, Math.min(y, cy) - 220 * k, cx, cy - 40 * k); g.stroke();
    g.strokeStyle = '#ffffffcc'; g.lineWidth = 7 * k; g.stroke();
  }
  unit('red', pos.red[0], pos.red[1], 330 * k);
  unit('yellow', pos.yellow[0], pos.yellow[1], 330 * k);
  unit('blue', pos.blue[0], pos.blue[1], 300 * k);
  if (!port) {
    unit('purple', cx - ring * 2.45, cy - 170 * k, 230 * k);
    unit('orange', cx + ring * 2.45, cy - 150 * k, 230 * k);
  }

  // grey invaders, getting painted
  const ex = sq ? [[cx - 560 * k, H - 30 * k, 190], [cx + 560 * k, H - 40 * k, 170], [cx + 250 * k, H + 10 * k, 140]] as const
    : port ? [[cx - 270 * k, H - 120 * k, 240], [cx + 270 * k, H - 140 * k, 220], [cx + 40 * k, H - 40 * k, 200]] as const
    : [[W - 260 * k, cy + 360 * k, 280], [W - 520 * k, cy + 420 * k, 200], [W - 120 * k, cy + 210 * k, 180], [260 * k, cy + 440 * k, 200]] as const;
  const kinds = ['king', 'blot', 'wisp', 'dart'] as const;
  const tints = [['#ffd23c', 0.55], ['#ff4b4b', 0.85], ['#3c8cff', 0.0], ['#36d36a', 0.6]] as const;
  ex.forEach(([x, y, s], i) => {
    const sz = s * k * 1.6;
    const e = enemy(kinds[i % 4], Math.round(sz), tints[i % 4][0], tints[i % 4][1]);
    g.globalAlpha = 0.35; g.fillStyle = '#000'; g.beginPath(); g.ellipse(x, y + sz * 0.28, sz * 0.36, sz * 0.1, 0, 0, 7); g.fill(); g.globalAlpha = 1;
    g.drawImage(e, x - sz / 2, y - sz * 0.6);
    splat(g, x + sz * 0.15, y - sz * 0.15, sz * 0.09, tints[i % 4][0], R, 0.9);
  });
  // lightning from yellow into the king
  const tgt = [...ex].sort((a, b) => Math.hypot(a[0] - pos.yellow[0], a[1] - pos.yellow[1]) - Math.hypot(b[0] - pos.yellow[0], b[1] - pos.yellow[1]))[0];
  bolt(g, [[pos.yellow[0] + 30 * k, pos.yellow[1] - 120 * k], [tgt[0], tgt[1] - tgt[2] * k * 0.5]], 14 * k, '#ffe14d', R);
  // sparkles
  for (let i = 0; i < 40; i++) {
    const x = R() * W, y = R() * H * 0.95, r = (2 + R() * 5) * k;
    g.fillStyle = '#ffffff'; g.globalAlpha = 0.5 + R() * 0.5;
    g.beginPath(); g.moveTo(x, y - r * 3); g.lineTo(x + r, y); g.lineTo(x, y + r * 3); g.lineTo(x - r, y); g.closePath(); g.fill();
  }
  g.globalAlpha = 1;
  // title
  const lw = sq ? W * 0.78 : port ? W * 0.92 : Math.min(W * 0.62, H * 1.25);
  const lh = lw * logo.height / logo.width;
  const ly = sq ? H * 0.03 : port ? H * 0.05 : H * 0.03;
  g.shadowColor = '#000000aa'; g.shadowBlur = 30 * k; g.shadowOffsetY = 10 * k;
  g.drawImage(logo, (W - lw) / 2, ly, lw, lh);
  g.shadowColor = 'transparent';
  (window as unknown as { done: boolean }).done = true;
}
const q = new URLSearchParams(location.search);
draw(+q.get('w')!, +q.get('h')!);
