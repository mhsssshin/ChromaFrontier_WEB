// v1.3.1 screenshots: the first-run goal card (KO desktop + mobile, EN desktop) and the returning
// player's Daily Challenge sheet with the "welcome back" toast. Runs against the single-file build.
// Usage: node scripts/shots_v131.mjs   (needs release/chroma-frontier-single.html)
import { chromium } from 'playwright';
import { mkdirSync, copyFileSync, statSync } from 'fs';
import { serve } from '../tests/serve.mjs';

const OUT = 'screens/v131';
mkdirSync(OUT, { recursive: true });
mkdirSync('/workspace/work/tmp-single', { recursive: true });
copyFileSync('release/chroma-frontier-single.html', '/workspace/work/tmp-single/index.html');
console.log('single', (statSync('release/chroma-frontier-single.html').size / 1024).toFixed(1), 'KB');

const srv = await serve('/workspace/work/tmp-single', 4607);
const browser = await chromium.launch();
const URL = 'http://localhost:4607/index.html?nosdk=1&test=1';

async function open({ viewport, locale, touch = false, save = null }) {
  const ctx = await browser.newContext({ viewport, locale, hasTouch: touch, isMobile: touch });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::|Failed to load/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(s => { localStorage.clear(); if (s) localStorage.setItem('chromaFrontier.save.v1', s); }, save);
  await page.goto(URL);
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 30000 });
  await page.waitForTimeout(700);
  return { page, ctx, errors };
}

// first run: KO desktop, KO mobile, EN desktop
for (const [name, viewport, locale, touch] of [
  ['desktop_1280x720', { width: 1280, height: 720 }, 'ko-KR', false],
  ['mobile_390x844', { width: 390, height: 844 }, 'ko-KR', true],
  ['desktop_en', { width: 1280, height: 720 }, 'en-US', false],
]) {
  const { page, ctx, errors } = await open({ viewport, locale, touch });
  const st = await page.evaluate(() => { const r = document.querySelector('.introsheet').getBoundingClientRect(); return { intro: window.__cf.introOpen, prep: window.__cf.game.prepPaused, box: { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) }, vw: innerWidth, vh: innerHeight }; });
  console.log(name, JSON.stringify(st), 'errors', JSON.stringify(errors));
  await page.screenshot({ path: `${OUT}/${name}_goal_card.png` });
  await page.click('.introsheet');
  await page.waitForTimeout(3200);
  await page.screenshot({ path: `${OUT}/${name}_wave1.png` });
  const after = await page.evaluate(() => ({ wave: window.__cf.game.wave, tut: window.__cf.S.tut, finger: window.__cf.vs.finger, hp: window.__cf.game.coreHp }));
  console.log(name, 'after tap', JSON.stringify(after));
  await ctx.close();
}

// returning player: today's Daily Challenge + the 1.2 s welcome-back toast
{
  const save = JSON.stringify({ v: 3, best: 9, runs: 4, shards: 30, tutorialDone: true, settings: {}, upg: {} });
  const { page, ctx, errors } = await open({ viewport: { width: 1280, height: 720 }, locale: 'ko-KR', save });
  await page.screenshot({ path: `${OUT}/desktop_returning_card.png` });
  await page.click('.introsheet');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/desktop_returning_toast.png` });
  const st = await page.evaluate(() => ({ toasts: [...document.querySelectorAll('#toast .toast')].map(e => e.textContent + '|' + e.style.animationDuration), intro: window.__cf.introOpen }));
  console.log('returning', JSON.stringify(st), 'errors', JSON.stringify(errors));
  await ctx.close();
}

await browser.close();
srv.close();
