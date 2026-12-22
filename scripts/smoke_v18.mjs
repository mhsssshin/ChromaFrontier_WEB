// v1.8 phone smoke (390x844 by default; VP=844x390 / 1280x720 for the other layouts):
// plays the 8 v1.8 features on the real build and checks every visible HUD/DOM block for overlap,
// clipped text and console errors. Screenshots go to screens/v18_smoke_<vp>_<locale>_*.png.
//   npm run build && node scripts/smoke_v18.mjs        (exit 1 on any problem)
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const OUT = (process.env.SCREENS_DIR || 'screens') + '/';
mkdirSync(OUT, { recursive: true });
const VPS = (process.env.VP || '390x844').split(',').map(v => v.split('x').map(Number));
const LOCS = (process.env.LOC || 'ko-KR,en-US').split(',');
const srv = await serve('dist', 4397);
const browser = await chromium.launch();
const rows = Array.from({ length: 12 }, (_, i) => ({ nickname: 'Player' + i, score: 30 - 2 * i, wave: 30 - 2 * i, created_at: '2026-12-1' + (i % 9) + 'T00:00:00Z', mode: 'map:ring' }));
const problems = [];

for (const [w, h] of VPS) for (const locale of LOCS) {
  const tag = `${w}x${h}_${locale.slice(0, 2)}`;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < h, isMobile: w < h, locale });
  await ctx.route(/supabase\.co/, r => r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) }) : r.fulfill({ status: 201, body: '' }));
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) errs.push(m.text()); });
  await page.goto('http://localhost:4397/index.html?nosdk=1&test=1&holiday=0&lb=on');
  await page.waitForFunction(() => window.__cf && window.__cf.game);
  await page.evaluate(() => window.__cf.closeIntro());
  await page.waitForTimeout(600);
  const shot = (n) => page.screenshot({ path: `${OUT}v18_smoke_${tag}_${n}.png` });
  /** visible blocks that must never overlap each other or leave the screen, and labels that must not clip */
  const audit = (step) => page.evaluate(({ step }) => {
    const out = [];
    const vis = el => { if (!el) return null; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || el.classList.contains('hidden')) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null; };
    const ids = ['hud', 'toast', 'minilb', 'market', 'controls', 'recipes'];
    const R = Object.fromEntries(ids.map(id => [id, vis(document.getElementById(id))]));
    // the toast column is a full-width strip; only its children count
    const toasts = [...document.querySelectorAll('#toast .toast')].map(vis).filter(Boolean);
    const land = document.body.classList.contains('land');
    const blocks = { hud: R.hud, minilb: R.minilb, controls: R.controls };
    if (document.getElementById('market').parentElement !== document.getElementById('controls')) blocks.market = R.market; // landscape: inside the controls column
    if (R.recipes && !document.getElementById('recipes').classList.contains('drawer')) blocks.recipes = R.recipes;
    const ov = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const names = Object.keys(blocks).filter(k => blocks[k]);
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (ov(blocks[names[i]], blocks[names[j]])) out.push(`${step}: ${names[i]} overlaps ${names[j]}`);
    for (const k of names) { const r = blocks[k]; if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${step}: ${k} off screen`); }
    // toasts must stay off the 5x5 grid and the other blocks
    const cf = window.__cf, L = cf.layoutInfo();
    const grid = { left: L.bx + L.cs, right: L.bx + 6 * L.cs, top: L.by + L.cs, bottom: L.by + 6 * L.cs };
    const modal = document.getElementById('app').classList.contains('modal-open'); // a sheet covers the board and the HUD: toasts sit at its foot
    // landscape keeps the v1.0 toast column over the board's top edge (wide screens have no strip above it); the v1.8 fix is the phone strip
    for (const t of (modal || land ? [] : toasts)) {
      if (ov(t, grid)) out.push(`${step}: toast over the grid`);
      for (const k of ['minilb', 'market', 'controls']) if (blocks[k] && ov(t, blocks[k])) out.push(`${step}: toast over ${k}`);
    }
    // clipped text: any button/label whose content is wider than its box
    for (const el of document.querySelectorAll('#hud *, #minilb *, #market *, #controls *, .sheet .btn, .sheet h2, .overnudge')) {
      const r = vis(el); if (!r || !el.childElementCount && !el.textContent.trim()) continue;
      const cs = getComputedStyle(el);
      if (cs.overflow === 'visible' && cs.textOverflow !== 'ellipsis') continue;
      if (el.classList.contains('shine')) { // its moving ::after sweep widens scrollWidth: measure the text itself
        const rg = document.createRange(); rg.selectNodeContents(el); const tr = rg.getBoundingClientRect();
        if (tr.left < r.left - 1 || tr.right > r.right + 1) out.push(`${step}: clipped "${el.textContent.trim().slice(0, 30)}" (shine)`);
        continue;
      }
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) out.push(`${step}: clipped "${el.textContent.trim().slice(0, 30)}" (${el.id || el.className})`);
    }
    return out;
  }, { step });
  const check = async (step) => { const a = await audit(step); problems.push(...a.map(x => `${tag} ${x}`)); };

  // 1) first merge -> inline roulette -> LUCKY ★+1
  const f = await page.evaluate(() => window.__cf.vs.finger);
  const [a, b] = await page.evaluate(([x, y]) => [x, y].map(i => window.__cf.cellScreen(i)), [f.a, f.b]);
  await page.mouse.move(a[0], a[1]); await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8);
  await page.mouse.up();
  await page.waitForTimeout(500); await shot('1_roulette'); await check('roulette');
  await page.waitForTimeout(1000); await shot('2_lucky');
  const g13 = await page.evaluate((i) => window.__cf.game.grid[i], f.b);
  if (!g13 || g13.tier !== 3) problems.push(`${tag} first merge not ★+1 ${JSON.stringify(g13)}`);
  // 2) wave 3: the crest hint toast off the board
  await page.evaluate(() => { const cf = window.__cf; cf.S.tut = 0; cf.save.tutorialDone = true; cf.save.hints.aff = false; cf.setWave(3); });
  await page.waitForTimeout(900); await shot('3_wave3_hint'); await check('wave3 hint');
  // 3) idle drag guide
  await page.evaluate(() => { const cf = window.__cf, g = cf.game; g.place(6, 'B', 1); g.place(18, 'B', 1); g.recomputeConduits(); cf.S.idleT = 6.5; cf.S.guideT = 0; });
  await page.waitForTimeout(700); await shot('4_guide');
  if (!(await page.evaluate(() => window.__cf.vs.guide))) problems.push(`${tag} no idle drag guide`);
  // 4) recipes drawer + mini leaderboard rank up
  if (w < h) { await page.evaluate(() => window.__cf.setRecipes(true)); await page.waitForTimeout(300); await shot('5_recipes'); await check('recipes drawer'); await page.evaluate(() => window.__cf.setRecipes(false)); }
  await page.waitForFunction(() => window.__cf.miniLbState().online, null, { timeout: 5000 }).catch(() => problems.push(`${tag} mini leaderboard never went online`));
  await page.evaluate(() => { window.__cf.game.wave = 15; window.__cf.updateMiniLb(); });
  await page.evaluate(() => { window.__cf.game.wave = 17; window.__cf.updateMiniLb(); });
  await page.waitForTimeout(250); await shot('6_rankup'); await check('rank up');
  // 5) combo + new color, hidden jackpot, boss slain
  await page.evaluate(() => { const g = window.__cf.game; g.grid.fill(null); g.place(10, 'R', 1); g.place(11, 'Y', 1); g.drop(10, 11); g.place(12, 'R', 1); g.place(13, 'Y', 1); g.drop(12, 13); });
  await page.waitForTimeout(350); await shot('7_combo_newcolor');
  await page.evaluate(() => { const g = window.__cf.game; g.stats.merges = 1; g.place(17, 'B', 1); g.place(18, 'B', 1); const o = g.rng; let k = 0; g.rng = () => [0.01, 0.01, 0.5][k++] ?? o(); g.drop(17, 18); g.rng = o; });
  await page.waitForTimeout(1500); await shot('8_jackpot');
  const jp = await page.evaluate(() => window.__cf.game.grid[18]);
  if (!jp || !'ZQUTN'.includes(jp.col)) problems.push(`${tag} jackpot did not make a hidden tower ${JSON.stringify(jp)}`);
  await page.evaluate(() => { const g = window.__cf.game; const e = g.spawn('king', null, 0, 4); g.kill(e); });
  await page.waitForTimeout(400); await shot('9_boss_slain'); await check('boss slain');
  // 6/7) game over: free continue -> counter buff -> 2nd (ad/shards) -> final (nudge + form)
  await page.evaluate(() => { const g = window.__cf.game; g.wave = 16; g.coreHp = 0; g.over = true; g.events.push({ t: 'over' }); });
  await page.waitForSelector('[data-a=revfree]', { timeout: 5000 }).catch(() => problems.push(`${tag} no free continue`));
  await page.waitForTimeout(700); await shot('10_over_free'); await check('game over 1');
  await page.click('[data-a=revfree]').catch(() => { });
  await page.waitForTimeout(400); await shot('11_counter');
  await page.evaluate(() => { const g = window.__cf.game; g.coreHp = 0; g.over = true; g.events.push({ t: 'over' }); });
  await page.waitForSelector('[data-a=revgem]', { timeout: 5000 }).catch(() => problems.push(`${tag} no 2nd continue`));
  await page.waitForTimeout(700); await shot('12_over_second'); await check('game over 2');
  await page.evaluate(() => { window.__cf.game.revivesUsed = 2; window.__cf.showGameOver(); });
  await page.waitForTimeout(700); await shot('13_over_final'); await check('game over final');
  if (!(await page.evaluate(() => !!document.querySelector('.overnudge')))) problems.push(`${tag} no game-over nudge`);
  if (errs.length) problems.push(`${tag} console: ${errs.join(' | ')}`);
  await ctx.close();
}
await browser.close();
srv.close();
console.log(problems.length ? 'PROBLEMS\n' + problems.join('\n') : 'smoke ok: ' + VPS.map(v => v.join('x')).join(', ') + ' x ' + LOCS.join(', '));
process.exit(problems.length ? 1 : 0);
