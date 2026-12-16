// HUD overflow probe: measures the top HUD row at phone sizes for every wave label length.
// Usage: node scripts/hud_probe.mjs   (needs a built dist/)
import { chromium } from 'playwright';
import { serve } from '../tests/serve.mjs';

const srv = await serve('dist', 4611);
const browser = await chromium.launch();
const URL = 'http://localhost:4611/index.html?nosdk=1&test=1';

const SIZES = [
  { name: '390x844', viewport: { width: 390, height: 844 } },
  { name: '360x640', viewport: { width: 360, height: 640 } },
  { name: '412x915', viewport: { width: 412, height: 915 } },
  { name: '320x568', viewport: { width: 320, height: 568 } },
  { name: '844x390', viewport: { width: 844, height: 390 } },
  { name: '720x360', viewport: { width: 720, height: 360 } },
  { name: '1280x720', viewport: { width: 1280, height: 720 } },
];
const LOCALES = ['en-US', 'ko-KR'];
const WAVES = [1, 5, 15, 100, 1000];

const SAVE = JSON.stringify({ v: 3, best: 9, runs: 4, shards: 30, tutorialDone: true, settings: {}, upg: {} });

async function probe(viewport, locale, wave, { tutorial = false, autoWave = true } = {}) {
  const ctx = await browser.newContext({ viewport, locale, hasTouch: viewport.width < 700, isMobile: viewport.width < 700, deviceScaleFactor: 1 });
  await ctx.route('https://sdk.crazygames.com/**', r => r.abort());
  const page = await ctx.newPage();
  await page.addInitScript(s => { localStorage.clear(); if (s) localStorage.setItem('chromaFrontier.save.v1', s); }, tutorial ? null : SAVE);
  await page.goto(URL);
  await page.waitForFunction(() => window.__cf && window.__cf.game, null, { timeout: 20000 });
  await page.evaluate(() => window.__cf.closeIntro && window.__cf.closeIntro());
  await page.evaluate(([w, a]) => { window.__cf.setWave(w); window.__cf.game.autoWave = a; const g = window.__cf.game; g.queue.length = 0; window.__cf.killAll(); }, [wave, autoWave]);
  await page.waitForTimeout(420);
  const data = await page.evaluate(() => {
    const hud = document.getElementById('hud');
    const kids = [...hud.children].filter(e => !e.classList.contains('spacer') && getComputedStyle(e).display !== 'none');
    const info = kids.map(e => {
      const r = e.getBoundingClientRect();
      return {
        cls: (e.className || e.id).replace(/^(pill|btn|ibtn)\s*/, '$1:'),
        left: +r.left.toFixed(1), right: +r.right.toFixed(1), w: +r.width.toFixed(1),
        over: e.scrollWidth - e.clientWidth,
        txt: (e.textContent || '').trim().slice(0, 22),
      };
    });
    const overlaps = [];
    for (let i = 1; i < info.length; i++) {
      const a = info[i - 1], b = info[i];
      if (b.left < a.right - 0.5) overlaps.push(`${a.cls}->${b.cls} ${(a.right - b.left).toFixed(1)}px`);
    }
    const clipped = kids.filter(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5; }).map(e => (e.className || e.id));
    const last = info.length ? info[info.length - 1].right : 0;
    return { vw: innerWidth, slack: +(innerWidth - last).toFixed(1), hudOver: hud.scrollWidth - hud.clientWidth, info, overlaps, clipped, pillFont: info.length ? getComputedStyle(document.querySelector('.pill.wave')).fontSize : '' };
  });
  const shot = await page.screenshot({ path: `screens/hudfix/${sizeName(viewport)}_${locale}_w${wave}${tutorial ? '_tut' : ''}.png` });
  await ctx.close();
  void shot;
  return data;
}
const sizeName = v => `${v.width}x${v.height}`;

let fails = 0;
for (const size of SIZES) {
  for (const locale of LOCALES) {
    for (const wave of WAVES) {
      const d = await probe(size.viewport, locale, wave);
      const bad = d.info.filter(i => i.over > 0.5).map(i => `${i.cls} +${i.over}px`);
      const ok = !bad.length && !d.overlaps.length && !d.clipped.length && d.slack >= 0;
      if (!ok) fails++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${size.name} ${locale} w${wave}: pillFont=${d.pillFont} slack=${d.slack} ${d.info.map(i => `${i.cls}=${i.w}`).join(' ')}${bad.length ? ' overflow:' + bad.join(',') : ''}${d.overlaps.length ? ' overlap:' + d.overlaps.join(',') : ''}${d.clipped.length ? ' clipped:' + d.clipped.join(',') : ''}`);
    }
  }
}
// tutorial first run at wave 2 (skip-tutorial button present) + AUTO toggled off
for (const size of SIZES) {
  for (const locale of LOCALES) {
    const d = await probe(size.viewport, locale, 2, { tutorial: true, autoWave: false });
    const ok = !d.info.some(i => i.over > 0.5) && !d.overlaps.length && !d.clipped.length && d.slack >= 0;
    if (!ok) fails++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${size.name} ${locale} w2 tut/auto-off: slack=${d.slack} ${d.info.map(i => `${i.cls}=${i.w}`).join(' ')}${d.overlaps.length ? ' overlap:' + d.overlaps.join(',') : ''}${d.clipped.length ? ' clipped:' + d.clipped.join(',') : ''}`);
  }
}
console.log(fails ? `\n${fails} case(s) failed` : '\nall HUD cases fit');
await browser.close();
await srv.close();
process.exit(fails ? 1 : 0);
