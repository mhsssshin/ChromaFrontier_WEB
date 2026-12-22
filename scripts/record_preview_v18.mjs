// v1.8 store preview recorder: real 30 fps gameplay of the production build (no slideshow), two cuts.
//   node scripts/record_preview_v18.mjs [landscape|portrait|both]
// -> store_assets/preview_landscape_v18.mp4 (1280x720) and store_assets/preview_portrait_v18.mp4 (720x1280;
//    a 360x640 phone viewport at 2x), H.264 yuv420p, 30 fps, silent (no audio track), faststart, ~14.5 s.
//
// How: like record_preview_v13.mjs, the page runs on a virtual clock (rAF, setTimeout, performance.now and
// every CSS/Web animation step exactly 1/30 s per frame), so each captured frame is one real game frame:
// real drags and merges, the real roulette reel, real tower fire, real DOM sheets and the real mini
// leaderboard. Only the timing is scripted through the ?test=1 hooks (the roulette/jackpot rolls are
// pinned so the jackpot lands, the boss HP is ramped so the kill lands on the beat, and the leaderboard
// GET is answered locally with a fixed Top list). Nothing in the game code changes.
//
// Timeline (both cuts):
//   0.0-3.5   drag O★2 onto O★2 -> 1.3 s roulette -> 🌟 HIDDEN! jackpot (Sunlance ★3)
//   3.5-6.5   wave 3 cleared -> first skill card pick (3 cards) -> fast merge combo x2 -> x3
//   6.5-10.0  wave 10 boss under fire (Sunlance beam) -> 💥 BOSS SLAIN! hit stop + slow motion + shard shower
//   10.0-12.5 mini leaderboard: 🚀 RANK UP! #5 -> #4
//   12.5-14.5 key-art end card (store_assets/cover_*: the title only), 0.4 s crossfade
// Captions (top, inside the safe area): MERGE & SPIN ROULETTE -> UNLOCK HIDDEN TOWERS ->
// BEAT BOSSES & PICK SKILLS -> CLIMB LIVE LEADERBOARD
// env: ROOT (default dist), KEEP=1 keeps the frame folders, FRAMES_DIR (default OS temp).
import { chromium } from 'playwright';
import { mkdirSync, rmSync, statSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import { serve } from '../tests/serve.mjs';

const WHICH = process.argv[2] || 'both';
const ROOT = process.env.ROOT || 'dist';
const FPS = 30, GAME_T = 12.5, END_T = 2.4, XF = 0.4; // video = 12.5 + 2.4 - 0.4 = 14.5 s
const CUTS = {
  landscape: { vp: { width: 1280, height: 720 }, dsf: 1, W: 1280, H: 720, cover: 'store_assets/cover_landscape_1920x1080.png', port: 4621 },
  portrait: { vp: { width: 360, height: 640 }, dsf: 2, W: 720, H: 1280, cover: 'store_assets/cover_portrait_800x1200.png', port: 4622 },
};
// a fixed Top list for the mini leaderboard (answered locally; nothing is sent anywhere)
const ROWS = [['NovaKid', 18], ['PrismAce', 15], ['Hue_Hunter', 13], ['MixMaster', 12], ['Lumen', 10], ['Rook', 9], ['Tinta', 8], ['Pixel', 7], ['Blot', 6], ['Ember', 5], ['Ash', 4], ['Moss', 3]]
  .map(([nickname, wave], i) => ({ nickname, score: wave, wave, created_at: `2026-12-1${i % 9}T00:00:00Z`, mode: 'map:ring' }));
const CAPTIONS = [[0, 'MERGE & SPIN ROULETTE'], [2.0, 'UNLOCK HIDDEN TOWERS'], [3.5, 'BEAT BOSSES & PICK SKILLS'], [10.0, 'CLIMB LIVE LEADERBOARD']];

async function record(name) {
  const C = CUTS[name];
  const OUT = join(process.env.FRAMES_DIR || tmpdir(), `cf_preview_v18_${name}`);
  rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
  const srv = await serve(ROOT, C.port);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: C.vp, deviceScaleFactor: C.dsf, locale: 'en-US', hasTouch: name === 'portrait', isMobile: name === 'portrait' });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  await ctx.route(/supabase\.co/, r => r.request().method() === 'GET'
    ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ROWS) })
    : r.fulfill({ status: 201, body: '' }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.clear();
    let a = 18072026;
    Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  });
  await page.goto(`http://localhost:${C.port}/index.html?nosdk=1&test=1&holiday=0&lb=on`);
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
  await page.evaluate(() => { const cf = window.__cf; cf.closeIntro(); cf.save.tutorialDone = true; cf.save.hints.clickCoach = true; cf.S.tut = 0; cf.S.coachLoop = false; cf.vs.finger = null; });
  await page.waitForFunction(() => window.__cf.miniLbState().online, null, { timeout: 8000 });
  await page.evaluate(() => document.fonts.ready);

  // virtual clock: rAF, timers, performance.now and CSS animations all advance 1/30 s per frame
  await page.evaluate(() => {
    const vt = { now: performance.now(), raf: [], timers: [], tid: 1e6 };
    window.__vt = vt;
    window.requestAnimationFrame = cb => { vt.raf.push(cb); return 1; };
    performance.now = () => vt.now;
    window.setTimeout = (fn, ms = 0) => { const id = vt.tid++; vt.timers.push({ id, at: vt.now + ms, fn }); return id; };
    window.clearTimeout = id => { vt.timers = vt.timers.filter(t => t.id !== id); };
    vt.step = ms => {
      vt.now += ms;
      const due = vt.timers.filter(t => t.at <= vt.now); vt.timers = vt.timers.filter(t => t.at > vt.now);
      for (const t of due) try { typeof t.fn === 'function' && t.fn(); } catch (e) { console.error(e); }
      const cbs = vt.raf; vt.raf = [];
      for (const cb of cbs) cb(vt.now);
      for (const an of document.getAnimations()) { if (an.__v0 === undefined) { an.__v0 = vt.now; an.pause(); } an.currentTime = vt.now - an.__v0; }
    };
    // tutorial toasts / desktop key bar / cursor are not part of the trailer; the hook captions take the top strip
    const st = document.createElement('style');
    st.textContent = `#toast,#coach,#keyhints{display:none!important} *{cursor:none!important}
      #cap{position:fixed;z-index:9999;left:0;transform-origin:50% 50%;white-space:nowrap;font-family:'Jua',system-ui,sans-serif;color:#fff;
        background:linear-gradient(#251d55f0,#160f36f0);border:2px solid #ffd84a;border-radius:0.6em;padding:0.18em 0.75em 0.12em;letter-spacing:0.04em;
        text-shadow:0 2px 0 #0008,0 0 12px #ff9a2a88;box-shadow:0 0.25em 0.9em #000a,0 0 18px #ffd84a55;pointer-events:none}`;
    document.head.appendChild(st);
    const cap = document.createElement('div'); cap.id = 'cap'; document.body.appendChild(cap);
  });

  // ---- the opening board: wave 2, a mixed early build with one O★2 pair in the middle (drag 11 -> 12)
  await page.evaluate(() => {
    const cf = window.__cf, g = cf.game;
    g.grid.fill(null);
    const layout = [[1, 'R', 2], [2, 'Y', 2], [3, 'B', 2], [5, 'G', 2], [6, 'R', 1], [7, 'R', 1], [8, 'B', 2], [9, 'Y', 2],
      [11, 'O', 2], [12, 'O', 2], [13, 'P', 2], [14, 'B', 1], [15, 'Y', 1], [16, 'Y', 1], [17, 'R', 2], [18, 'G', 2], [19, 'B', 2], [21, 'Y', 2], [22, 'R', 2], [23, 'B', 1]];
    for (const [i, c, t] of layout) g.place(i, c, t);
    g.recomputeConduits();
    g.gold = 260; g.coreHp = g.coreMax;
    g.stats.merges = 1; // the guaranteed first ★+1 is behind us: this merge may hit the hidden jackpot
    g.wave = 1; g.startWave();
    g.queue.length = 0; g.spawnPlan.length = 0; g.spawnInt = 99;
    const kinds = ['blot', 'dart', 'bubble', 'blot', 'brick', 'wisp', 'blot', 'dart', 'blot', 'bubble'];
    kinds.forEach((k, i) => { const e = g.spawn(k, null, 0, 1.5 + i * 1.6, 9); e.speed *= 0.55; });
  });
  for (let i = 0; i < 36; i++) await page.evaluate(() => window.__vt.step(1000 / 30)); // prewarm: towers already firing
  await page.evaluate(() => { const R = window.__cf.R; R.banners.length = 0; R.txts.length = 0; window.__vt.step(1000 / 30); });

  // caption placement: under the HUD; on the phone, in the strip between the HUD and the 5x5 grid
  const capBox = await page.evaluate(() => {
    const L = window.__cf.layoutInfo(), hud = document.getElementById('hud').getBoundingClientRect();
    const portrait = innerHeight > innerWidth;
    const gridTop = L.by + L.cs;
    const fs = portrait ? Math.min(18, (gridTop - hud.bottom) * 0.42) : 26;
    const cx = portrait ? innerWidth / 2 : L.bx + 3.5 * L.cs;
    const cy = portrait ? (hud.bottom + gridTop) / 2 : hud.bottom + 10 + fs * 0.75;
    return { fs, cx, cy };
  });

  const T = [
    [0.30, 'drag(11,12)'],  // the real drag: the O★2 follows the finger onto its pair
    [1.05, 'jackpot(11,12)'],// drop -> roulette reel (1.3 s) -> 🌟 HIDDEN! Sunlance ★3
    [3.40, 'waveclear3'],   // wave 3 cleared -> the first skill card pick opens 0.9 s later
    [4.95, 'hover'],        // the left card lifts...
    [5.25, 'pick'],         // ...and is taken
    [5.45, 'combo1'],       // R1 + R1                  -> MERGE x2
    [5.95, 'combo2'],       // Y1 + Y1                  -> MERGE x2 -> x3
    [6.50, 'boss'],         // wave 10: the boss walks in under the Sunlance beam
    [8.40, 'bosskill'],     // last hit: BOSS SLAIN! hit stop + slow motion + shard shower
    [10.00, 'wave11'],      // the leaderboard bar starts tracking again (#5)
    [10.35, 'rankup'],      // wave 12 passes MixMaster (W12... ties don't count) -> 🚀 RANK UP! #5 -> #4
  ];
  let D = null, ti = 0;
  const frames = Math.round(GAME_T * FPS);
  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    while (ti < T.length && T[ti][0] <= t) {
      const a = T[ti++][1];
      const m = a.match(/drag\((\d+),(\d+)\)/);
      if (m) { D = { from: +m[1], to: +m[2], t0: t }; continue; }
      if (a.startsWith('jackpot')) D = null;
      await page.evaluate(a => {
        const cf = window.__cf, g = cf.game;
        const pin = (vals) => { const o = g.rng; let k = 0; g.rng = () => (k < vals.length ? vals[k++] : o()); return () => { g.rng = o; }; };
        if (a.startsWith('jackpot')) {
          cf.vs.drag = null;
          const undo = pin([0.05, 0.05, 0.5]); // win, jackpot, HIDDEN_COLS[2] = U (Sunlance)
          g.drop(11, 12); undo();
        } else if (a === 'waveclear3') {
          g.wave = 3; g.waveCleared();
        } else if (a === 'hover') {
          const c = document.querySelector('.card');
          if (c) { c.style.transition = 'none'; c.style.transform = 'translateY(-6px) scale(1.06)'; c.style.boxShadow = '0 0 0 3px #ffd84a, 0 0 22px #ffd84aaa'; }
        } else if (a === 'pick') {
          document.querySelector('.card')?.click();
          g.stats.merges = 3; // past the roulette merges: the combo beat is about the chain, not another reel
        } else if (a === 'combo1') {
          g.drop(6, 7);
        } else if (a === 'combo2') {
          g.drop(15, 16);
        } else if (a === 'boss') {
          cf.R.banners.length = 0; cf.R.txts = cf.R.txts.filter(x => !x.s.startsWith('🔥')); // the combo popup gives way to the boss banner
          g.wave = 9; g.startWave();
          g.queue.length = 0; g.spawnPlan.length = 0; g.spawnInt = 99;
          const b = g.spawn('king', null, 0, 3.4, 40); b.speed *= 0.3; b.tuned = 1;
        } else if (a === 'bosskill') {
          for (const e of g.enemies) if (e.alive && e.boss) { e.hp = 1; g.kill(e); }
        } else if (a === 'wave11') {
          g.wave = 11;
        } else if (a === 'rankup') {
          g.wave = 12; cf.updateMiniLb();
        }
      }, a);
    }
    // the dragged tower follows the finger from the source tile onto its pair
    if (D) await page.evaluate(([from, to, k]) => {
      const cf = window.__cf, a = cf.cellScreen(from), b = cf.cellScreen(to);
      const e = k < 0.75 ? 0.5 - 0.5 * Math.cos(Math.PI * k / 0.75) : 1;
      cf.vs.drag = { from, sx: a[0] + (b[0] - a[0]) * e, sy: a[1] + (b[1] - a[1]) * e - 6 * Math.sin(Math.PI * Math.min(1, k / 0.75)), over: k > 0.5 ? to : from };
    }, [D.from, D.to, Math.min(1, (t - D.t0) / 0.75)]);
    // keep the road busy (except on the empty boss-kill beat); the core never falls; the wave never clears
    await page.evaluate(([t, f, cap, box]) => {
      const cf = window.__cf, g = cf.game;
      if (f % 10 === 0 && !(t > 8.2 && t < 9.6) && cf.S.mode === 'play') {
        const alive = g.enemies.filter(e => e.alive).length;
        if (alive < 11) {
          const kinds = ['blot', 'dart', 'bubble', 'brick', 'wisp', 'blot', 'splitter', 'dart'];
          for (let i = 0; i < 2; i++) { const e = g.spawn(kinds[(f / 10 + i) % kinds.length], null, 0, -0.2 - i * 0.7, t > 6.5 ? 0.45 : 6); e.speed *= 0.55; }
        }
      }
      for (const e of g.enemies) if (e.alive && e.boss && e.tuned) {
        if (e.t0 === undefined) e.t0 = t;
        e.hp = Math.max(e.maxHp * 0.07, e.maxHp * (1 - (t - e.t0) / 1.95));
      }
      g.coreHp = Math.max(g.coreHp, g.coreMax - 2);
      if (!g.enemies.some(e => e.alive) && !(t > 8.2 && t < 9.6)) { const e = g.spawn('blot', null, 0, 0.4, 1); e.speed *= 0.3; }
      // the bar's rank tracking stays quiet until the leaderboard beat (wave jumps would fire RANK UP early)
      if (t < 10) cf.S.mlbRank = 0;
      // hook caption: a short pop-in at each change
      const el = document.getElementById('cap');
      if (el.textContent !== cap.s) { el.textContent = cap.s; el.dataset.t0 = String(t); }
      const k = Math.min(1, (t - Number(el.dataset.t0)) / 0.22);
      const sc = 0.82 + 0.18 * (1 - Math.pow(1 - k, 3)) + 0.05 * Math.sin(Math.PI * k);
      el.style.fontSize = box.fs + 'px';
      el.style.opacity = String(Math.min(1, k * 1.6));
      el.style.left = box.cx + 'px'; el.style.top = box.cy + 'px';
      el.style.transform = `translate(-50%,-50%) scale(${sc.toFixed(3)})`;
      window.__vt.step(1000 / 30);
    }, [t, f, { s: CAPTIONS.filter(c => c[0] <= t + 1e-6).pop()[1] }, capBox]);
    await page.screenshot({ path: join(OUT, `f_${String(f).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 93 });
    if (f % 75 === 0) console.log(name, 'frame', f, await page.evaluate(() => {
      const g = window.__cf.game;
      return JSON.stringify({ w: g.wave, en: g.enemies.filter(e => e.alive).length, mode: window.__cf.S.mode, banners: window.__cf.R.banners.map(b => b.s), g12: g.grid[12] && g.grid[12].col + g.grid[12].tier });
    }));
  }
  const fin = await page.evaluate(() => ({ g12: window.__cf.game.grid[12], rank: window.__cf.S.mlbRank, cards: Object.keys(window.__cf.game.cards).length, combo: window.__cf.game.stats.maxCombo, jack: window.__cf.game.stats.hiddenJackpots }));
  await browser.close(); srv.close();
  if (errors.length) throw new Error(`${name}: page errors: ${errors.join(' | ')}`);
  if (!fin.g12 || fin.g12.col !== 'U' || fin.rank !== 4 || fin.cards !== 1 || fin.combo < 3) throw new Error(`${name}: a beat did not land ${JSON.stringify(fin)}`);
  console.log(name, 'beats ok', JSON.stringify(fin));
  return OUT;
}

function encode(name, frames) {
  const C = CUTS[name], out = `store_assets/preview_${name}_v18.mp4`;
  const { W, H } = C;
  // the end card: the key art (title only). Portrait: the 2:3 cover fit to the width over a blurred fill
  const card = name === 'landscape'
    ? `[1:v]scale=${W}:${H}:flags=lanczos,setsar=1,zoompan=z='1+0.0006*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS},format=yuv420p[c]`
    : `[1:v]split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:2,eq=brightness=-0.18[bg];[b]scale=${W}:-2:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=${FPS},format=yuv420p[c]`;
  // the JPEG frames are full range: convert to TV range so the stream is plain yuv420p (not yuvj420p)
  const fc = `[0:v]scale=${W}:${H}:flags=lanczos:in_range=pc:out_range=tv,setsar=1,fps=${FPS},format=yuv420p[g];${card};[g][c]xfade=transition=fade:duration=${XF}:offset=${(GAME_T - XF).toFixed(2)},format=yuv420p[v]`;
  const args = ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(frames, 'f_%04d.jpg'), '-loop', '1', '-framerate', String(FPS), '-t', String(END_T), '-i', C.cover,
    '-filter_complex', fc, '-map', '[v]', '-an', '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', '19', '-maxrate', '7M', '-bufsize', '14M',
    '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-r', String(FPS), '-movflags', '+faststart', out];
  const r = spawnSync('ffmpeg', args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('ffmpeg failed for ' + name);
  const mb = statSync(out).size / 1048576;
  if (mb > 15) throw new Error(`${out} is ${mb.toFixed(2)} MB (> 15 MB)`);
  console.log(out, mb.toFixed(2), 'MB');
}

for (const name of WHICH === 'both' ? ['landscape', 'portrait'] : [WHICH]) {
  const frames = await record(name);
  encode(name, frames);
  if (!process.env.KEEP) rmSync(frames, { recursive: true, force: true });
}
