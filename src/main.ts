import './style.css';
import { SDK } from './sdk';
import { AUDIO } from './audio';
import { loadAssets, unitIconURL, IMG, UNIT_W, UNIT_H } from './assets';
import { save, loadSave, writeSave } from './save';
import { t, tf, setLang, getLang, Lang } from './i18n';
import { Game, Ev, WORLD_W, WORLD_H, RunOpts, COLS, ROWS, cellCenter, buildPath } from './sim';
import { Renderer, ViewState, supportIconURL } from './render';
import {
  Col, SPRITE, CARDS, UPGRADES, upgCost, HEX, MAPS, mapById, MapDef, MISSIONS, MissionDef, STAR_WAVES,
  DAILY_MODS, DailyMod, AFFS, Aff, COMPLEMENT, EnemyKind, TAG_COLOR,
  isSupport, isAttacker, BLUEPRINTS, BP_CARDS, BP_MAX, BP_STEP, bpShardCost, AD_UNLOCKS_PER_RUN,
} from './data';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const qs = new URLSearchParams(location.search);
const TEST = qs.has('test');

type Mode = 'play' | 'pause' | 'skill' | 'over' | 'menu' | 'shop';
const S = {
  mode: 'play' as Mode,
  adActive: false,
  focusLost: false,
  speedIdx: 0,
  boostLeft: 0,        // seconds of 2x speed granted by rewarded ad
  lastMidgame: -1e9,   // ms
  lastRewarded: -1e9,  // ms
  adJokerReadyAt: 0,   // ms
  rerollAdUsed: false,
  takeAllUsed: false,
  doubled: false,
  shardsAwarded: 0,
  lastEarned: 0,
  tut: 0,              // 0 none, 1 merge step, 2 summon step
  offer: [] as string[],
  modalStack: [] as (() => void)[],
  runMap: 'ring',
  daily: false,
  adsDown: false,      // an ad could not be served (Basic Launch / no fill): no more dead ad CTAs
  combo: 0, comboT: 0, // kill combo shown in the right-hand intel panel
  runMissions: [] as string[],   // missions completed during this run
  missionT: 0,
  prevBest: 0,
  dailyRewardThisRun: false,
  runRecorded: false,
  // v1.3 Iron Grid
  supplyReadyWave: 0,  // the rewarded Supply Drop returns every 3 waves
  mktAdWave: -1,       // wave in which the rewarded market reroll was used (one per break)
  runBp: {} as Record<string, number>, // blueprint cards earned this run (the x2 claim doubles them)
  prepHinted: false,
  marketDown: false,
};
const DAILY_REWARD = 40;
let game: Game;
let R: Renderer;
const vs: ViewState = { drag: null, selected: -1, finger: null, fingerPt: null, paused: false };
let land = true;

// ------------------------------------------------------------------ boot
async function boot() {
  const fill = $('lbarFill');
  await SDK.init();
  SDK.loadingStart();
  await loadAssets(p => { fill.style.width = `${10 + p * 85}%`; });
  try { await (document as unknown as { fonts: { load(f: string): Promise<unknown> } }).fonts.load('20px Jua'); } catch { /* */ }
  loadSave();
  const lang: Lang = (save.settings.lang || (SDK.locale.toLowerCase().startsWith('ko') ? 'ko' : 'en')) as Lang;
  setLang(lang);
  AUDIO.sfxOn = save.settings.sfx; AUDIO.musicOn = save.settings.music;
  AUDIO.sdkMute = SDK.muteAudio;
  SDK.muteListeners.push(m => { AUDIO.sdkMute = m; AUDIO.apply(); refreshMute(); });

  R = new Renderer($<HTMLCanvasElement>('cv'));
  buildStaticUI();
  layout();
  $('loading').classList.add('hidden');
  SDK.loadingStop();
  // no midgame ad in the first minutes of a session (also enforced by the 3-minute pacing)
  S.lastMidgame = performance.now();
  newRun(true, { map: isUnlocked(mapById(save.lastMap)) ? save.lastMap : 'ring' });
  bindInput();
  refreshGameplay();
  // v1.3.1 D1: the first load of a session opens one intro sheet (first run: the 3-step goal card,
  // returning player: today's Daily Challenge) and says hello to a save that was restored.
  const firstRun = !save.tutorialDone;
  const restored = save.runs > 0 || save.best > 0 || save.shards > 0 || Object.keys(save.upg).length > 0;
  let introSeen = false;
  try { introSeen = sessionStorage.getItem('cf.intro') === '1'; } catch { /* private mode */ }
  if (restored) afterIntro = () => toast(tf('welcomeBack', { n: save.best }), 1200);
  if (!introSeen && (firstRun || restored)) {
    try { sessionStorage.setItem('cf.intro', '1'); } catch { /* private mode */ }
    showIntro(firstRun);
  } else flushAfterIntro();
  requestAnimationFrame(frame);
  if (TEST) exposeTestHooks();
}

function metaLevels() {
  const m: Record<string, number> = { ...save.upg };
  for (const c of BLUEPRINTS) m['bp_' + c] = save.blueprints[c]?.lv || 1;
  return m;
}

function newRun(first = false, run: { map?: string; daily?: boolean } = { map: S.runMap }) {
  let opts: RunOpts;
  let rng: () => number = Math.random;
  if (run.daily) {
    const d = dailyInfo(dateKey());
    opts = { map: d.map, mods: d.mods, daily: true, tideAff: d.tide };
    rng = mulberry(d.seed);
    touchDailyStreak();
  } else opts = { map: run.map || 'ring' };
  game = new Game(metaLevels(), rng, opts);
  S.runMap = game.map.id; S.daily = !!run.daily;
  if (!run.daily && save.lastMap !== game.map.id) { save.lastMap = game.map.id; writeSave(); }
  S.mode = 'play'; S.speedIdx = 0; S.boostLeft = 0; S.rerollAdUsed = false; S.takeAllUsed = false;
  S.doubled = false; S.shardsAwarded = 0; S.lastEarned = 0; S.adJokerReadyAt = 0;
  S.runMissions = []; S.dailyRewardThisRun = false; S.runRecorded = false; unlockedBefore = [];
  S.supplyReadyWave = 0; S.mktAdWave = -1; S.runBp = {}; S.prepHinted = false;
  game.autoWave = save.settings.autoWave !== false;
  S.prevBest = run.daily ? (save.daily.date === dateKey() ? save.daily.best : 0) : (save.maps[game.map.id]?.best || 0);
  vs.selected = -1; vs.drag = null;
  R.parts = []; R.anims = []; R.lines = []; R.txts = []; R.decals = [];
  R.labels = { weak: t('lbl_weak'), resist: t('lbl_resist'), shift: t('lbl_shift'), shield: t('lbl_shield'), summon: t('lbl_summon'), lucky: t('lucky') };
  S.tut = save.tutorialDone ? 0 : 1;
  // tutorial: the first two summons are Yellow then Red, so the first color fusion is seconds away
  if (S.tut) game.forced = ['Y', 'R'];
  document.querySelector('.pill.wave')?.classList.toggle('daily', S.daily);
  if (run.daily) setTimeout(() => toast(`${t('daily')}: ${dailyInfo(dateKey()).mods.map(m => modName(m, dailyInfo(dateKey()).tide)).join(' · ')}`), 400);
  closeIntro();
  closeModal(true);
  applySpeed();
  updateHUD(true);
  refreshGameplay();
  if (!first) AUDIO.play('wave');
}

// ------------------------------------------------------------------ layout
/** what the current layout was computed for; frame() re-runs layout() whenever any of it changes */
let laidOut = { W: 0, H: 0, dpr: 0 };
function viewSize() {
  // the game fills its (iframe) window; innerWidth/innerHeight is the layout viewport we position against
  const W = Math.round(window.innerWidth || document.documentElement.clientWidth || 0);
  const H = Math.round(window.innerHeight || document.documentElement.clientHeight || 0);
  return { W, H, dpr: window.devicePixelRatio || 1 };
}
function layoutIfChanged() {
  const v = viewSize();
  if (v.W !== laidOut.W || v.H !== laidOut.H || v.dpr !== laidOut.dpr) layout();
}
function layout() {
  const v = viewSize();
  const W = v.W, H = v.H;
  if (W < 1 || H < 1) return; // collapsed/hidden iframe: try again on the next resize/frame
  laidOut = v;
  land = W / H >= 1.1;
  document.body.classList.toggle('land', land);
  document.body.classList.toggle('port', !land);
  const u = land ? Math.max(10, Math.min(20, H / 30, W / 38)) : Math.max(12, Math.min(20, W / 28, H / 44));
  document.documentElement.style.fontSize = u + 'px';
  const pad = Math.round(u * 0.6);
  const hud = $('hud');
  const hudH = Math.round(Math.max(40, Math.min(64, u * 3.2)));
  hud.style.height = hudH + 'px';
  const rec = $('recipes'), ctl = $('controls'), mkt = $('market'), auto = $('btnAuto');
  let cs: number, bx: number, by: number;
  if (land) {
    const leftW = Math.round(Math.min(W * 0.21, u * 13.5));
    const rightW = Math.round(Math.min(W * 0.23, u * 14.5));
    const availW = W - leftW - rightW - pad * 4;
    const availH = H - hudH - pad * 2;
    cs = Math.min(availW / WORLD_W, availH / WORLD_H);
    const bw = cs * WORLD_W;
    bx = leftW + pad * 2 + (availW - bw) / 2;
    by = hudH + pad + (availH - cs * WORLD_H) / 2;
    Object.assign(rec.style, { left: pad + 'px', top: hudH + pad + 'px', width: leftW + 'px', height: (H - hudH - pad * 2) + 'px' });
    rec.style.setProperty('--ri', Math.floor(Math.min((H - hudH - pad * 2) / 12.2, (leftW - pad) / 5.6)) + 'px');
    Object.assign(ctl.style, { left: (W - rightW - pad) + 'px', top: hudH + pad + 'px', width: rightW + 'px', height: (H - hudH - pad * 2) + 'px' });
    // v1.3: the market sits in the right-hand column above Summon; AUTO-WAVE tops the intel panel
    if (mkt.parentElement !== ctl) ctl.insertBefore(mkt, $('btnSummon'));
    mkt.removeAttribute('style');
    if (auto.parentElement !== ctl) ctl.insertBefore(auto, ctl.firstChild);
  } else {
    const ctlH = Math.round(Math.min(H * 0.15, u * 7));
    let recH = Math.round(Math.min(H * 0.16, u * 8));
    const breakH = Math.round(u * 3.2);
    // v1.3: 3-slot market row between the recipes and the break bar / controls
    const mktH = Math.round(Math.min(H * 0.09, u * 3.8));
    const availW = W - pad * 2;
    // the portal and the core glow reach ~0.4 world units past the board edge: keep them on screen
    const csW = availW / (WORLD_W + 0.8);
    // tall phones (board limited by width): give part of the leftover height to bigger recipe icons
    const slack0 = H - hudH - ctlH - recH - breakH - mktH - pad * 5 - csW * WORLD_H;
    if (slack0 > 0) recH += Math.round(Math.min(slack0 * 0.35, u * 3));
    const availH = H - hudH - ctlH - recH - breakH - mktH - pad * 5;
    cs = Math.min(csW, availH / WORLD_H);
    bx = (W - cs * WORLD_W) / 2;
    // tall phones: keep board + recipes together as one block (v1.1.0 floated the board alone in the
    // middle of a big empty band) and split the leftover height 40/60 above/below it
    const spare = Math.max(0, availH - cs * WORLD_H);
    by = hudH + pad + spare * 0.4;
    const recTop = Math.round(Math.min(H - ctlH - recH - mktH - pad * 3 - breakH, by + cs * WORLD_H + pad));
    Object.assign(rec.style, { left: pad + 'px', top: recTop + 'px', width: (W - pad * 2) + 'px', height: recH + 'px' });
    rec.style.setProperty('--ri', Math.floor(Math.min((W - pad * 4) / 13.8, recH / 3.7)) + 'px');
    Object.assign(ctl.style, { left: pad + 'px', top: (H - ctlH - pad) + 'px', width: (W - pad * 2) + 'px', height: ctlH + 'px' });
    if (mkt.parentElement !== $('app')) $('app').appendChild(mkt);
    Object.assign(mkt.style, { position: 'absolute', left: pad + 'px', top: (H - ctlH - pad - breakH - pad - mktH) + 'px', width: (W - pad * 2) + 'px', height: mktH + 'px' });
    if (auto.parentElement !== hud) hud.insertBefore(auto, hud.querySelector('.spacer'));
  }
  R.resize(W, H, { x: bx, y: by, cs });
}

// ------------------------------------------------------------------ static UI
function icon(c: Col | 'J') { return isSupport(c) ? supportIconURL(c, 96) : unitIconURL(SPRITE[c], 96); }
/** any unit's DOM icon: towers, support modules and the Prism Joker */
function unitIcon(c: Col) { return c === 'J' ? JOKER_ICON : icon(c); }
function jokerIcon(): string {
  const c = document.createElement('canvas'); c.width = c.height = 96;
  const g = c.getContext('2d')!;
  const cols = ['#ff4b4b', '#ff9630', '#ffd23c', '#36d36a', '#3c8cff', '#a65cff'];
  g.lineWidth = 9;
  cols.forEach((cc, i) => { g.beginPath(); g.strokeStyle = cc; g.arc(48, 51, 39, i * Math.PI / 3, (i + 1) * Math.PI / 3); g.stroke(); });
  g.drawImage(IMG.units, 6 * UNIT_W, 0, UNIT_W, UNIT_H, 18, 6, 60, 70);
  return c.toDataURL();
}
let JOKER_ICON = '';
function buildStaticUI() {
  JOKER_ICON = jokerIcon();
  renderRecipes();
  renderButtons();
  $('btnPause').onclick = () => { click(); openPause(); };
  $('btnMute').onclick = () => {
    click();
    if (AUDIO.sdkMute) { toast('🔇'); return; }
    const on = !(save.settings.sfx || save.settings.music);
    save.settings.sfx = on; save.settings.music = on; writeSave();
    AUDIO.sfxOn = on; AUDIO.musicOn = on; AUDIO.apply(); refreshMute();
  };
  $('btnSummon').onclick = () => doSummon();
  $('btnSpeed').onclick = () => { click(); cycleSpeed(); };
  $('btnJoker').onclick = () => {
    AUDIO.unlock();
    const idx = game.buyJoker();
    if (idx < 0) { AUDIO.play('invalid'); toast(`${t('joker')}: ${game.jokerCost()}`); }
    else AUDIO.play('summon');
    updateHUD();
  };
  $('btnNext').onclick = () => { click(); game.skipBreak(); };
  // v1.3 Supply Drop (was: free Joker): a tower at the board's average tier or a Joker, every 3 waves
  $('adJoker').onclick = () => {
    if (SDK.adblock) { toast(t('adblock')); return; }
    rewardedOrFree(() => { const i = game.supplyDrop(); if (i < 0) toast(t('noSpace')); S.supplyReadyWave = game.wave + 3; });
  };
  $('btnAuto').onclick = () => {
    click();
    const on = !game.autoWave;
    game.setAutoWave(on); save.settings.autoWave = on; writeSave(); updateHUD(true);
  };
  const mk = $('market');
  mk.addEventListener('pointerdown', () => { S.marketDown = true; });
  window.addEventListener('pointerup', () => { setTimeout(() => { S.marketDown = false; }, 0); });
  mk.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    S.marketDown = false;
    if (!b || b.disabled || S.mode !== 'play' || S.adActive) return;
    AUDIO.unlock();
    if (b.dataset.m !== undefined) buyMarket(Number(b.dataset.m));
    else if (b.dataset.r) rerollMarket(b.dataset.r as 'free' | 'gold' | 'ad');
  });
  $('adBoost').onclick = () => {
    if (SDK.adblock) { toast(t('adblock')); return; }
    rewardedOrFree(() => { S.boostLeft = 180; S.speedIdx = 2; applySpeed(); });
  };
  $('btnSkipTut').onclick = () => { click(); endTutorial(); };
  refreshMute();
}
function renderRecipes() {
  const r = $('recipes');
  const row = (a: string, b: string, c: string, tier = '') =>
    `<div class="rcp"><img src="${a}" alt=""><span class="op">+</span><img src="${b}" alt=""><span class="op">=</span><img src="${c}" alt="">${tier ? `<span class="tier">${tier}</span>` : ''}</div>`;
  r.innerHTML = `<div class="rcp-title">${t('recipes')} · ${t('sameStar')}</div>` +
    row(icon('R'), icon('R'), icon('R'), '★+1') +
    row(icon('R'), icon('Y'), icon('O')) +
    row(icon('B'), icon('Y'), icon('G')) +
    row(icon('R'), icon('B'), icon('P')) +
    row(icon('O'), icon('B'), icon('W')) +
    row(icon('O'), icon('G'), icon('K')) +
    row(JOKER_ICON, icon('G'), icon('G'), '★+1') +
    `<div class="rcp-title weak">${t('recipesWeak')}</div><div class="rcp weakrow">${AFFS.map(a => `<span class="wk"><img class="crest" src="${crestURL(a)}" alt=""><span class="op">◀</span><img src="${icon(COMPLEMENT[a])}" alt=""></span>`).join('')}</div>`;
}
const crestCache: Record<string, string> = {};
function crestURL(a: Aff) {
  return crestCache[a] ||= `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 24'><path d='M10 1.5L18.5 12 10 22.5 1.5 12z' fill='${HEX[a]}' stroke='#1a1530' stroke-width='2.4' stroke-linejoin='round'/><path d='M7 10.5L10 5l1 4z' fill='#fff' opacity='.7'/></svg>`)}`;
}
function renderButtons() {
  $('btnSummon').innerHTML = `<span class="icons"><img src="${icon('R')}"><img src="${icon('B')}"><img src="${icon('Y')}"></span><span>${t('summon')}</span><span class="cost"><i class="ic ic-coin"></i><b id="sumCost">20</b></span>`;
  $('btnJoker').innerHTML = `<img src="${JOKER_ICON}" alt=""><i class="ic ic-coin"></i><b id="jokCost">0</b>`;
  $('btnJoker').title = `${t('joker')} — ${t('jokerDesc')}`;
  $('btnPause').innerHTML = '<i class="ic ic-pause"></i>';
  $('btnSpeed').title = t('speed') + ' (1/2)';
  $('btnSummon').title = t('summon') + ' (Space)';
  $('btnSkipTut').textContent = t('skip') + ' ✕';
  $('adJoker').innerHTML = `<i class="ic ic-ad"></i><img src="${JOKER_ICON}" style="width:1.5em;height:1.5em" alt=""><span>${t('supplyDrop')}</span>`;
  $('adBoost').innerHTML = `<i class="ic ic-ad"></i><i class="ic ic-speed"></i><span>${t('boost')}</span>`;
  $('resumeTxt').textContent = t('tapResume');
  $('adLoadingTxt').textContent = t('adLoading');
}
function refreshMute() {
  const muted = AUDIO.sdkMute || (!save.settings.sfx && !save.settings.music);
  $('btnMute').innerHTML = `<i class="ic ${muted ? 'ic-mute' : 'ic-snd'}"></i>`;
}

// ------------------------------------------------------------------ HUD
let lastGold = -1, lastCore = -1;
function updateHUD(force = false) {
  $('waveTxt').textContent = `${t('wave')} ${Math.max(1, game.wave)}${game.isBossWave(Math.max(1, game.wave)) ? ' · ' + t('boss') : ''}`;
  document.querySelector('.pill.wave')!.classList.toggle('boss', game.isBossWave() && game.phase !== 'break');
  const prog = game.phase === 'break' ? 1 : game.phase === 'spawn' ? 0.5 * (1 - game.queue.length / Math.max(1, game.queue.length + game.enemies.length)) : 0.5 + 0.5 * (1 - game.enemies.filter(e => e.alive).length / 34);
  $('waveBar').style.width = `${Math.round(Math.min(1, prog) * 100)}%`;
  if (game.gold !== lastGold || force) {
    const el = document.querySelector('.pill.gold')!;
    if (game.gold > lastGold && lastGold >= 0) { el.classList.remove('bump'); void (el as HTMLElement).offsetWidth; el.classList.add('bump'); }
    $('goldTxt').textContent = String(game.gold); lastGold = game.gold;
  }
  if (game.coreHp !== lastCore || force) {
    const el = document.querySelector('.pill.core')!;
    if (game.coreHp < lastCore) { el.classList.remove('hit'); void (el as HTMLElement).offsetWidth; el.classList.add('hit'); }
    $('coreTxt').textContent = `${game.coreHp}/${game.coreMax}`; lastCore = game.coreHp;
  }
  const sc = $('sumCost'); if (sc) sc.textContent = String(game.summonCost());
  const jc = $('jokCost'); if (jc) jc.textContent = String(game.jokerCost());
  ($('btnSummon') as HTMLButtonElement).disabled = !game.canSummon() || S.mode !== 'play';
  ($('btnJoker') as HTMLButtonElement).disabled = game.gold < game.jokerCost() || game.randomEmpty() < 0 || S.mode !== 'play';
  $('btnSummon').classList.toggle('pulse', S.tut === 2 || S.tut === 3);
  // speed label
  const sp = speeds()[S.speedIdx] || 1;
  $('btnSpeed').innerHTML = `<i class="ic ic-speed"></i>${sp}x${S.boostLeft > 0 ? ` <span class="sub">${fmtTime(S.boostLeft)}</span>` : ''}`;
  // break bar (between waves only: rewarded offers never show during active combat)
  const showBreak = S.mode === 'play' && game.phase === 'break' && game.wave >= 1 && !game.pendingSkill && !game.over;
  $('breakBar').classList.toggle('hidden', !showBreak);
  $('controls').classList.toggle('brk', showBreak);
  if (showBreak) {
    $('btnNext').innerHTML = game.prepPaused
      ? `⚔ ${t('fightWave')} ${game.wave + 1} ▶`
      : `${t('nextWave')} ▶▶ <span class="sub">${Math.ceil(game.phaseT)}</span>`;
    $('btnNext').classList.toggle('fight', game.prepPaused);
    const aj = $<HTMLButtonElement>('adJoker');
    aj.classList.toggle('hidden', !adsShowable() || game.wave < S.supplyReadyWave || game.randomEmpty() < 0);
    aj.classList.toggle('blocked', SDK.adblock);
    const ab = $<HTMLButtonElement>('adBoost');
    ab.classList.toggle('hidden', !adsShowable() || S.boostLeft > 0 || !!save.upg.overdrive);
    ab.classList.toggle('blocked', SDK.adblock);
  }
  // v1.3 AUTO-WAVE toggle (matters from wave 3) and the market
  const auto = $('btnAuto');
  auto.classList.toggle('hidden', game.wave < 2 || game.over);
  auto.classList.toggle('off', !game.autoWave);
  const al = `${document.body.classList.contains('port') ? t('autoWaveShort') : t('autoWave')}: ${game.autoWave ? t('autoOn') : t('autoOff')}`;
  if (auto.textContent !== al) auto.textContent = al;
  renderMarket();
  updateIntel();
}
// ------------------------------------------------------------------ v1.3 tactical market
function marketHTML(): string {
  const playing = S.mode === 'play' && !S.adActive;
  const slots = game.market.map((it, i) => {
    if (!it) return `<button class="mslot sold" data-m="${i}" disabled><span class="ok">✓</span></button>`;
    const cost = game.marketCost(it);
    const ok = playing && game.canBuy(i);
    return `<button class="mslot${it.rare ? ' rare' : ''}${isSupport(it.col) ? ' sup' : ''}" data-m="${i}" ${ok ? '' : 'disabled'} title="${t('n_' + it.col) === 'n_J' ? t('joker') : t('n_' + it.col)}"><img src="${unitIcon(it.col)}" alt=""><span class="st">${it.col === 'J' ? '◆' : '★'.repeat(it.tier)}</span><span class="mc"><i class="ic ic-coin"></i>${cost}</span></button>`;
  }).join('');
  const free = game.freeRerollsLeft();
  const gc = game.marketRerollCost();
  const roll = free > 0
    ? `<button class="mroll free" data-r="free" ${playing ? '' : 'disabled'} title="${t('reroll')}"><i class="ic ic-reroll"></i><span>${t('rerollFree')}${free > 1 ? ' ×' + free : ''}</span></button>`
    : `<button class="mroll" data-r="gold" ${playing && game.gold >= gc ? '' : 'disabled'} title="${t('reroll')}"><i class="ic ic-reroll"></i><span><i class="ic ic-coin"></i>${gc}</span></button>`;
  // rewarded reroll: between waves only, once per break, never a dead button (adsShowable)
  const adRoll = free === 0 && game.phase === 'break' && S.mktAdWave !== game.wave && adsShowable() && playing
    ? `<button class="mroll ad${SDK.adblock ? ' blocked' : ''}" data-r="ad" title="${t('reroll')}"><i class="ic ic-ad"></i><i class="ic ic-reroll"></i></button>` : '';
  return `<div class="mslots">${slots}</div><div class="mrolls">${roll}${adRoll}</div>`;
}
function renderMarket() {
  const el = $('market');
  if (S.marketDown) return; // never swap the buttons under a press
  const html = marketHTML();
  if (el.dataset.sig === html) return;
  el.dataset.sig = html;
  el.innerHTML = html;
}
function buyMarket(i: number) {
  const idx = game.buyMarketSlot(i);
  if (idx < 0) { AUDIO.play('invalid'); if (game.randomEmpty() < 0) toast(t('noSpace')); return; }
  updateHUD();
}
function rerollMarket(mode: 'free' | 'gold' | 'ad') {
  if (mode === 'ad') {
    if (SDK.adblock) { toast(t('adblock')); return; }
    rewardedOrFree(() => { S.mktAdWave = game.wave; game.rerollMarket('ad'); updateHUD(); });
    return;
  }
  if (!game.rerollMarket(mode)) { AUDIO.play('invalid'); return; }
  updateHUD();
}
function fmtTime(s: number) { s = Math.ceil(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function speeds() { return (S.boostLeft > 0 || save.upg.overdrive) ? [1, 1.5, 2] : [1, 1.5]; }

// ------------------------------------------------------------------ right-hand intel panel (v1.2)
/**
 * v1.1 left the right column empty outside the between-wave break bar ("unfinished" look).
 * v1.2 keeps it filled during combat with the next boss, the wave's weakness and the kill combo.
 */
function intelHTML(): string {
  const bossNow = game.isBossWave() && (game.bossAlive || game.phase !== 'break');
  const bw = bossNow ? game.wave : game.nextBossWave();
  const bk = game.bossAt(bw);
  const bossRow = bk
    ? `<div class="ix boss${bossNow ? ' now' : ''}"><img src="${enemyIconURL(bk)}" alt=""><div class="ixt"><b>${t('e_' + bk)}</b><span>${bossNow ? t('bossNow') : tf('inWaves', { n: bw - Math.max(1, game.wave) })}</span></div></div>`
    : '';
  const aff = game.waveAff;
  const waveRow = `<div class="ix wave"><div class="ixt"><b>${t('wave')} ${Math.max(1, game.wave)}</b><span>${game.waveLeft()} ${t('left')}</span></div>${aff
    ? `<span class="wk"><img class="crest" src="${crestURL(aff)}" alt=""><span class="op">◀</span><img src="${icon(COMPLEMENT[aff])}" alt=""></span>` : ''}</div>`;
  const comboRow = `<div class="ix combo${S.combo >= 5 ? ' hot' : ''}"><div class="ixt"><b>${t('combo')} ×${S.combo}</b><span>${'✦'.repeat(Math.min(3, Math.floor(S.combo / 8)))}</span></div><div class="bar"><i style="width:${Math.round(100 * Math.max(0, Math.min(1, S.comboT / 2.2)))}%"></i></div></div>`;
  return bossRow + waveRow + comboRow;
}
function updateIntel() {
  const el = $('intel');
  if (!el) return;
  const html = intelHTML();
  if (el.dataset.sig === html) return;
  el.dataset.sig = html;
  el.innerHTML = html;
}
function cycleSpeed() { S.speedIdx = (S.speedIdx + 1) % speeds().length; applySpeed(); }
function applySpeed() { const sp = speeds(); if (S.speedIdx >= sp.length) S.speedIdx = sp.length - 1; game.speed = sp[S.speedIdx]; updateHUDSoon(); }
let hudDirty = true;
function updateHUDSoon() { hudDirty = true; }

// ------------------------------------------------------------------ gameplay state for the SDK
function refreshGameplay() {
  const playing = S.mode === 'play' && !S.adActive;
  SDK.setPlaying(playing);
  AUDIO.intense = !!game?.bossAlive;
}

// ------------------------------------------------------------------ actions
function click() { AUDIO.unlock(); AUDIO.play('click'); }
function doSummon() {
  AUDIO.unlock();
  if (S.mode !== 'play' || S.adActive) return;
  const idx = game.summon();
  if (idx < 0) { AUDIO.play('invalid'); return; }
  AUDIO.play('summon');
  if (S.tut === 2) S.tut = 3;
  else if (S.tut === 3) { S.tut = 4; const [x, y] = cellCenter(idx); R.text(x, y - 0.8, t('mixHint'), '#ffe14d', 0.6, 2.2); }
  updateHUD();
}
/** tutorial step 4: the Yellow★1 and Red★1 we handed out */
function tutFusionPair(): [number, number] | null {
  let y = -1, r = -1;
  game.grid.forEach((u, i) => { if (u && u.tier === 1 && u.col === 'Y' && y < 0) y = i; if (u && u.tier === 1 && u.col === 'R' && r < 0) r = i; });
  return y >= 0 && r >= 0 ? [y, r] : null;
}
function endTutorial() {
  S.tut = 0; vs.finger = null; vs.fingerPt = null;
  if (!save.tutorialDone) { save.tutorialDone = true; writeSave(); }
}

// ------------------------------------------------------------------ input (drag & drop merge)
let down: { x: number; y: number; idx: number; id: number; moved: boolean } | null = null;
function bindInput() {
  const cv = $<HTMLCanvasElement>('cv');
  cv.addEventListener('pointerdown', (e) => {
    AUDIO.unlock();
    if (S.mode !== 'play' || S.adActive) return;
    const idx = R.pick(e.offsetX, e.offsetY);
    hideTip();
    if (idx >= 0 && game.grid[idx]) {
      down = { x: e.offsetX, y: e.offsetY, idx, id: e.pointerId, moved: false };
      cv.setPointerCapture(e.pointerId);
    } else {
      vs.selected = -1;
      if (idx >= 0 && game.locked[idx]) openUnlock(idx);
      else if (idx >= 0 && game.boost[idx]) showTextTip(idx, t('boostTile'));
      else if (idx >= 0 && game.bonusTile[idx]) showTextTip(idx, t('tileBonus'));
    }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    const dx = e.offsetX - down.x, dy = e.offsetY - down.y;
    if (!down.moved && Math.hypot(dx, dy) > 8) { down.moved = true; vs.selected = -1; }
    if (down.moved) {
      if (!game.grid[down.idx]) { down = null; vs.drag = null; return; }
      vs.drag = { from: down.idx, sx: e.offsetX, sy: e.offsetY, over: R.pick(e.offsetX, e.offsetY) };
    }
  });
  const up = (e: PointerEvent) => {
    if (!down || e.pointerId !== down.id) return;
    const d = down; down = null;
    const over = R.pick(e.offsetX, e.offsetY);
    vs.drag = null;
    if (!d.moved) {
      vs.selected = vs.selected === d.idx ? -1 : d.idx;
      if (vs.selected >= 0) showTip(d.idx);
      return;
    }
    if (over < 0 || over === d.idx || S.mode !== 'play') return;
    const res = game.drop(d.idx, over);
    if (res === 'merge') {
      if (S.tut === 1) { S.tut = 2; vs.finger = null; R.text(3.5, 2.2, t('merged'), '#ffe14d', 0.7, 1.2); }
      else if (S.tut === 4 && game.grid[over] && game.grid[over]!.col === 'O') { endTutorial(); const [x, y] = cellCenter(over); R.text(x, y - 0.9, t('t_O'), '#ffb347', 0.45, 2.4); }
    } else AUDIO.play('click');
    updateHUD();
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', () => { down = null; vs.drag = null; });

  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    AUDIO.unlock();
    if (S.mode === 'play' && !S.adActive) {
      if (e.code === 'Space' || e.code === 'KeyS') doSummon();
      else if (e.code === 'Digit1') { S.speedIdx = 0; applySpeed(); }
      else if (e.code === 'Digit2') { S.speedIdx = 1; applySpeed(); }
      else if (e.code === 'Digit3') { S.speedIdx = 2; applySpeed(); }
      else if (e.code === 'KeyN') game.skipBreak();
      else if (e.code === 'KeyP') openPause();
    } else if (S.mode === 'pause' && e.code === 'KeyP') resumePlay();
    if (e.code === 'KeyM') $('btnMute').click();
  });
  document.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('touchmove', e => { if (!(e.target as HTMLElement).closest?.('.sheet')) e.preventDefault(); }, { passive: false });
  document.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  document.addEventListener('gesturestart', e => e.preventDefault());
  document.addEventListener('dblclick', e => e.preventDefault());
  // iOS: resume audio after an interruption, inside a user gesture
  document.addEventListener('touchend', () => { if (AUDIO.ctx && AUDIO.ctx.state !== 'running' && !AUDIO.hidden) AUDIO.ctx.resume().catch(() => { }); });
  // Foldables fire several resizes while folding/unfolding, CrazyGames resizes its iframe after load and
  // DPR can change without a resize: listen to everything and also re-check every frame.
  window.addEventListener('resize', () => layout());
  window.addEventListener('orientationchange', () => { layout(); setTimeout(layout, 250); });
  window.visualViewport?.addEventListener('resize', () => layoutIfChanged());
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => layoutIfChanged()).observe(document.documentElement);
  window.addEventListener('pageshow', () => { R.cachesDirty = true; layout(); });
  // pause when the tab is hidden or the game loses focus
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) loseFocus(); else { AUDIO.hidden = false; AUDIO.apply(); R.cachesDirty = true; layoutIfChanged(); }
  });
  window.addEventListener('blur', loseFocus);
  $('resumeOverlay').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    S.focusLost = false; $('resumeOverlay').classList.add('hidden');
    AUDIO.hidden = false; AUDIO.unlock(); AUDIO.apply();
  });
}
function loseFocus() {
  if (S.adActive) return; // ads handle their own pause
  AUDIO.hidden = document.hidden; AUDIO.apply();
  if (S.mode === 'play' && !S.focusLost) {
    S.focusLost = true;
    down = null; vs.drag = null;
    $('resumeOverlay').classList.remove('hidden');
  }
}
function showTip(idx: number) {
  const u = game.grid[idx]; if (!u) return;
  const tip = $('tip');
  const img = u.col === 'J' ? JOKER_ICON : icon(u.col);
  const dps = u.col === 'J' ? '' : ` · ⚔${Math.round(game.unitDmg(u, idx))}`;
  const strong = (AFFS as Col[]).filter(a => COMPLEMENT[a as Aff] === u.col);
  const weakLine = strong.length ? `<div class="sub">${strong.map(a => `<img class="crest" src="${crestURL(a as Aff)}" alt="">`).join('')} ×2</div>` : '';
  // v1.3 synergy lines: what a module gives / what a tower receives through its conduits
  let syn = '';
  if (isSupport(u.col)) {
    const p = game.supportPower(u.col, u.tier);
    const v = u.col === 'M' ? Math.round(p * (1 + 0.15 * game.mintAdj[idx])) : Math.round(p * 100);
    syn = `<div class="sub syn">${tf('syn_' + u.col, { v })}</div>`;
  } else if (isAttacker(u.col)) {
    const amp = game.conduits.filter(c => c.b === idx && c.col === 'A').map(c => game.grid[c.a]!).reduce((m, s2) => Math.max(m, game.supportPower('A', s2.tier)), 0);
    if (amp) syn += `<div class="sub syn">⚡ ${tf('syn_amp', { v: Math.round(amp * 100) })}</div>`;
    const rl = game.relay[idx];
    if (rl && rl.length) syn += `<div class="sub syn">⇄ ${t('syn_rel')}: ${rl.map(r => `${t('el_' + r.el)} ${Math.round(r.p * 100)}%`).join(' · ')}</div>`;
  }
  const dps2 = isSupport(u.col) ? '' : dps;
  tip.innerHTML = `<img src="${isSupport(u.col) ? unitIcon(u.col) : img}" alt=""><div><div style="color:${u.col === 'J' || u.col === 'W' ? '#fff' : HEX[u.col]}">${'★'.repeat(u.tier)}${dps2}</div><div>${t('t_' + u.col)}</div>${weakLine}${syn}${game.boost[idx] ? `<div class="sub">◆ ${t('boostTile')}</div>` : ''}${game.bonusTile[idx] ? `<div class="sub">◆ ${t('tileBonus')}</div>` : ''}</div>`;
  placeTip(idx);
}
function showTextTip(idx: number, text: string) {
  $('tip').innerHTML = `<div>◆ ${text}</div>`;
  placeTip(idx);
}
function placeTip(idx: number) {
  const tip = $('tip');
  const [x, y] = R.cellScreen(idx);
  tip.classList.remove('hidden');
  const w = tip.offsetWidth;
  tip.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, x - w / 2)) + 'px';
  tip.style.top = Math.max(4, y - R.cs * 1.5 - tip.offsetHeight / 2) + 'px';
  clearTimeout(tipTimer); tipTimer = window.setTimeout(hideTip, 2500);
}
let tipTimer = 0;
function hideTip() { $('tip').classList.add('hidden'); }

// ------------------------------------------------------------------ ads
function adStart() { S.adActive = true; refreshGameplay(); }
function adEnd() {
  S.adActive = false;
  AUDIO.adMute = false; AUDIO.apply();
  $('adBlocker').classList.add('hidden');
  refreshGameplay();
}
const AD_CB_STARTED = () => { AUDIO.adMute = true; AUDIO.apply(); };
/** ads can be offered right now: not blocked and no ad has failed this session (Basic Launch / no fill) */
function adsOK() { return !SDK.adblock && !S.adsDown; }
/** whether the ad CTA should exist at all (an adblocked player still sees the greyed button + reason) */
function adsShowable() { return !S.adsDown; }
/**
 * v1.2 R6: on Basic Launch (and whenever nothing fills) an ad button used to be a dead button that only
 * said "No ad available". Now the first offer is granted as a free bonus, the session stops offering ads,
 * and the UI swaps to the free/gold alternatives instead of showing a button that cannot work.
 */
function rewardedOrFree(onReward: () => void) {
  AUDIO.unlock();
  if (SDK.adblock) { toast(t('adblock')); return; }
  if (S.adActive) return;
  if (!adsOK()) { onReward(); toast(t('freeBonus')); AUDIO.play('card'); updateHUD(); return; }
  adStart();
  $('adBlocker').classList.remove('hidden');
  let done = false;
  const give = (free: boolean) => {
    if (done) return; done = true;
    adEnd(); S.lastRewarded = performance.now();
    onReward();
    toast(t(free ? 'freeBonus' : 'rewardGot'));
    AUDIO.play('card'); updateHUD();
  };
  SDK.requestAd('rewarded', {
    adStarted: AD_CB_STARTED,
    adFinished: () => give(false),
    adError: () => { S.adsDown = true; give(true); },
  });
}
/** Midgame ad at a natural break. Never blocks progress: `then` always runs. */
function midgame(then: () => void) {
  const now = performance.now();
  // SDK enforces its own pacing too (adCooldown); we additionally keep >=3 min between midgames
  if (now - S.lastMidgame < 180000 || now - S.lastRewarded < 30000) { then(); return; }
  S.lastMidgame = now;
  adStart();
  $('adBlocker').classList.remove('hidden');
  let done = false;
  const fin = () => { if (done) return; done = true; adEnd(); then(); };
  SDK.requestAd('midgame', { adStarted: AD_CB_STARTED, adFinished: fin, adError: fin });
}

// ------------------------------------------------------------------ modals
function openModal(html: string, bind: (sheet: HTMLElement) => void) {
  const m = $('modal'), sh = $('sheet');
  sh.innerHTML = html;
  m.classList.remove('hidden');
  $('app').classList.add('modal-open');
  bind(sh);
  sh.scrollTop = 0;
}
function closeModal(all = false) { $('modal').classList.add('hidden'); $('app').classList.remove('modal-open'); if (all) S.modalStack = []; }
function openPause() {
  if (S.mode !== 'play' || S.adActive) return;
  S.mode = 'pause'; refreshGameplay(); hideTip();
  showPause();
}
function showPause() {
  openModal(`<h2>${t('paused')}</h2>
    <button class="btn wide gold" data-a="resume"><i class="ic ic-play"></i>${t('resume')}</button>
    ${missionsHTML()}
    ${settingsHTML()}
    <div class="btnrow"><button class="btn" data-a="upg"><i class="ic ic-up"></i>${t('upgrades')}</button><button class="btn" data-a="bp">📘 ${t('blueprints')}</button><button class="btn" data-a="maps"><i class="ic ic-map"></i>${t('maps')}</button><button class="btn danger" data-a="restart"><i class="ic ic-reroll"></i>${t('restart')}</button></div>`,
    (sh) => {
      bindSettings(sh, showPause);
      sh.querySelector<HTMLElement>('[data-a=bp]')!.onclick = () => { click(); showBlueprints(showPause); };
      sh.querySelector<HTMLElement>('[data-a=maps]')!.onclick = () => { click(); showMaps(showPause, true); };
      sh.querySelector<HTMLElement>('[data-a=resume]')!.onclick = () => { click(); resumePlay(); };
      sh.querySelector<HTMLElement>('[data-a=upg]')!.onclick = () => { click(); showUpgrades(showPause); };
      sh.querySelector<HTMLElement>('[data-a=restart]')!.onclick = () => {
        click();
        openModal(`<h2>${t('confirmRestart')}</h2><div class="btnrow"><button class="btn danger" data-a="y">${t('yes')}</button><button class="btn" data-a="n">${t('no')}</button></div>`, (s2) => {
          s2.querySelector<HTMLElement>('[data-a=y]')!.onclick = () => { click(); leaveRun(); newRun(false, S.daily ? { daily: true } : { map: S.runMap }); };
          s2.querySelector<HTMLElement>('[data-a=n]')!.onclick = () => { click(); showPause(); };
        });
      };
    });
}
function resumePlay() { closeModal(); S.mode = 'play'; refreshGameplay(); }
function settingsHTML() {
  const tg = (k: string, on: boolean) => `<div class="toggle"><span>${t(k)}</span><button class="btn small" data-t="${k}">${on ? t('on') : t('off')}</button></div>`;
  return `${tg('music', save.settings.music)}${tg('sfx', save.settings.sfx)}
    <div class="toggle"><span>${t('language')}</span><button class="btn small" data-t="lang">${getLang() === 'en' ? 'English' : '한국어'}</button></div>`;
}
function bindSettings(sh: HTMLElement, reopen: () => void) {
  sh.querySelectorAll<HTMLElement>('[data-t]').forEach(b => b.onclick = () => {
    click();
    const k = b.dataset.t!;
    if (k === 'music') { save.settings.music = !save.settings.music; AUDIO.musicOn = save.settings.music; }
    if (k === 'sfx') { save.settings.sfx = !save.settings.sfx; AUDIO.sfxOn = save.settings.sfx; }
    if (k === 'lang') { const l: Lang = getLang() === 'en' ? 'ko' : 'en'; save.settings.lang = l; setLang(l); renderRecipes(); renderButtons(); }
    AUDIO.apply(); writeSave(); refreshMute(); updateHUD(true); reopen();
  });
}
function showUpgrades(back: () => void) {
  const rows = UPGRADES.map(u => {
    const lvl = save.upg[u.id] || 0;
    const maxed = lvl >= u.max;
    const cost = upgCost(u, lvl);
    const pips = Array.from({ length: u.max }, (_, i) => `<span class="pip${i < lvl ? ' on' : ''}"></span>`).join('');
    const name = t('upg' + u.id[0].toUpperCase() + u.id.slice(1));
    return `<div class="upg"><i class="ic ic-up" style="font-size:1.4em"></i><div class="nm">${name}<div class="pips">${pips}</div></div>
      <button class="btn gold" data-u="${u.id}" ${maxed || save.shards < cost ? 'disabled' : ''}>${maxed ? t('max') : `<i class="ic ic-gem"></i>${cost}`}</button></div>`;
  }).join('');
  openModal(`<h2>${t('upgrades')}</h2><div class="gemline"><i class="ic ic-gem"></i><b id="gemCount">${save.shards}</b></div>${rows}
    <div class="note">${t('nextRun')}</div><button class="btn wide" data-a="back">${t('back')}</button>`, (sh) => {
    sh.querySelectorAll<HTMLElement>('[data-u]').forEach(b => b.onclick = () => {
      const u = UPGRADES.find(x => x.id === b.dataset.u)!;
      const lvl = save.upg[u.id] || 0, cost = upgCost(u, lvl);
      if (lvl >= u.max || save.shards < cost) return;
      save.shards -= cost; save.upg[u.id] = lvl + 1; writeSave();
      AUDIO.unlock(); AUDIO.play('merge', lvl + 1);
      showUpgrades(back);
    });
    sh.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { click(); back(); };
  });
}

// ---- skill pick (after each boss) ----
function startSkillFlow() {
  S.mode = 'skill'; refreshGameplay();
  S.rerollAdUsed = false;
  // the meta "starter" pick after wave 2 is too early in a session for an ad
  if (game.pendingStarter) { S.offer = game.offerCards(); showSkills(); return; }
  midgame(() => { S.offer = game.offerCards(); showSkills(); });
}
function cardHTML(id: string) {
  const c = CARDS.find(x => x.id === id)!;
  const lv = game.lvl(id);
  let ic: string;
  if (c.icon === 'gold') ic = `<div class="cicon"><i class="ic ic-coin big"></i></div>`;
  else if (c.icon === 'core') ic = `<div class="cicon"><i class="ic ic-core big"></i></div>`;
  else if (c.icon === 'all') ic = `<div class="cicon"><img src="${JOKER_ICON}" alt=""></div>`;
  else ic = `<img src="${unitIcon(c.icon as Col)}" alt="">`;
  const rar = ['common', 'rare', 'epic'][c.rarity];
  return `<button class="card r${c.rarity}" data-c="${id}"><span class="ribbon">${t(rar)}</span>${ic}<div>${t('c_' + id)}</div><div class="tagline"><span class="tag" style="color:${TAG_COLOR[c.tag]}">${t('tag_' + c.tag)}</span><span class="lv">${t('level')} ${lv} → ${lv + 1}</span></div></button>`;
}
function rerollCost() { return 40 + 30 * game.stats.bosses; }
function showSkills() {
  if (!S.offer.length) { finishSkills(); return; }
  const canTakeAll = !S.takeAllUsed && S.offer.length > 1 && adsShowable();
  openModal(`<h2>${t('pickSkill')}</h2><div class="cards">${S.offer.map(cardHTML).join('')}</div>
    <div class="btnrow">
      ${!S.rerollAdUsed && adsShowable() ? `<button class="btn ad${SDK.adblock ? ' blocked' : ''}" data-a="radd"><i class="ic ic-ad"></i><i class="ic ic-reroll"></i>${t('reroll')}</button>` : ''}
      <button class="btn gold" data-a="rgold" ${game.gold < rerollCost() ? 'disabled' : ''}><i class="ic ic-reroll"></i>${t('reroll')} <i class="ic ic-coin"></i>${rerollCost()}</button>
      ${canTakeAll ? `<button class="btn ad${SDK.adblock ? ' blocked' : ''}" data-a="all"><i class="ic ic-ad"></i>${t('takeAll')}</button>` : ''}
    </div>`, (sh) => {
    sh.querySelectorAll<HTMLElement>('[data-c]').forEach(b => b.onclick = () => {
      AUDIO.unlock(); AUDIO.play('card');
      game.takeCard(b.dataset.c!); finishSkills();
    });
    const radd = sh.querySelector<HTMLElement>('[data-a=radd]');
    if (radd) radd.onclick = () => {
      rewardedOrFree(() => { S.rerollAdUsed = true; S.offer = game.offerCards(); showSkills(); });
    };
    sh.querySelector<HTMLElement>('[data-a=rgold]')!.onclick = () => {
      if (game.gold < rerollCost()) return;
      game.gold -= rerollCost(); click(); S.offer = game.offerCards(); showSkills(); updateHUD();
    };
    const all = sh.querySelector<HTMLElement>('[data-a=all]');
    if (all) all.onclick = () => {
      const offer = [...S.offer];
      rewardedOrFree(() => { S.takeAllUsed = true; offer.forEach(id => game.takeCard(id)); finishSkills(); });
    };
  });
}
function finishSkills() {
  closeModal();
  game.resumeAfterSkill();
  S.mode = 'play'; refreshGameplay(); updateHUD(true);
}

// ---- game over ----
function endRunAwardShards(mult = 1) {
  const earned = game.shardsEarned(mult);
  const delta = Math.max(0, earned - S.shardsAwarded);
  S.shardsAwarded = earned;
  save.shards += delta; save.totalShards += delta;
  return delta;
}
let unlockedBefore: string[] = [];
function onGameOver() {
  S.mode = 'over'; refreshGameplay();
  vs.drag = null; down = null; hideTip();
  AUDIO.play('over');
  checkMissions();
  endRunAwardShards();
  recordRunBest();
  writeSave();
  setTimeout(showGameOver, 700);
}
/** best waves per map / daily, global best and map unlocks (idempotent: safe after a revive) */
function recordRunBest() {
  if (!S.runRecorded) { save.runs++; S.runRecorded = true; }
  if (game.wave > save.best) save.best = game.wave;
  if (S.daily) {
    const today = dateKey();
    if (save.daily.date !== today) save.daily = { ...save.daily, date: today, best: 0, claimed: false };
    save.daily.best = Math.max(save.daily.best, game.wave);
  } else {
    const before = MAPS.filter(isUnlocked).map(m => m.id);
    const m = save.maps[game.map.id] || { best: 0 };
    m.best = Math.max(m.best, game.wave);
    save.maps[game.map.id] = m;
    const now = MAPS.filter(isUnlocked).map(m2 => m2.id);
    unlockedBefore = now.filter(id => !before.includes(id));
  }
}
function reviveCost() { return 30 + 3 * game.wave; }
/** v1.2 D1 hook: today's seeded challenge card for the game-over screen. */
function dailyCardHTML(): string {
  const d = dailyInfo(dateKey());
  const today = save.daily.date === dateKey() ? save.daily : { best: 0, claimed: false };
  const seedTxt = (d.seed >>> 0).toString(36).toUpperCase().slice(0, 6);
  return `<div class="dailycard"><img src="${mapThumb(mapById(d.map))}" alt=""><div class="mi">
    <div class="mn">📅 ${t('daily')} <span class="note">${d.date}</span></div>
    <div class="note">${t('map_' + d.map)} · ${d.mods.map(m => modName(m, d.tide)).join(' · ')}</div>
    <div class="note">${tf('dailySeed', { s: seedTxt })} · ${t('todayBest')}: ${today.best} · 🔥${save.daily.streak} · ${today.claimed ? '✓ ' + t('dailyClaimed') : tf('dailyReward', { n: DAILY_REWARD })}</div></div>
    <button class="btn gold" data-a="daily"><i class="ic ic-play"></i>${t('dailyJoin')}</button></div>`;
}
function showGameOver() {
  if (S.mode !== 'over') return;
  const canRevive = !game.revived;
  const mins = Math.floor(game.realTime / 60), secs = Math.floor(game.realTime % 60);
  const best = S.daily ? save.daily.best : (save.maps[game.map.id]?.best || 0);
  const isNew = game.wave > S.prevBest && S.prevBest > 0;
  const title = S.daily ? t('daily') : t('map_' + game.map.id);
  // what killed you + a pointed tip
  const k = game.killer();
  let killerHTML = '';
  if (k) {
    const [kind, aff] = k.split('|') as [EnemyKind, string];
    const name = `${aff ? `<span style="color:${HEX[aff as Col]}">${t('a_' + aff)}</span> ` : ''}${t('e_' + kind)}`;
    const tipKey = ['bubble', 'shell', 'wisp', 'splitter', 'mini', 'dart', 'king', 'shifter', 'bulwark'].includes(kind) ? 'tipKiller_' + kind : aff ? 'tipKiller_aff' : '';
    killerHTML = `<div class="killer"><img src="${enemyIconURL(kind, aff as Aff)}" alt=""><div><div>${t('killedBy')}: ${name}</div>${tipKey ? `<div class="note">${t(tipKey)}${tipKey === 'tipKiller_aff' ? ` <img class="crest" src="${crestURL(aff as Aff)}"> ◀ <img class="mini" src="${icon(COMPLEMENT[aff as Aff])}">` : ''}</div>` : ''}</div></div>`;
  }
  const stars = S.daily ? '' : `<div class="stars">${STAR_WAVES.map(w => `<span class="${best >= w ? 'on' : ''}">★</span>`).join('')}</div>`;
  // next unlock progress
  let unlockHTML = '';
  if (unlockedBefore.length) unlockHTML = `<div class="unlock new">🔓 ${tf('unlocked', { map: t('map_' + unlockedBefore[0]) })}</div>`;
  else if (!S.daily) {
    const nx = MAPS.find(m => !isUnlocked(m) && m.unlock && m.unlock.map === game.map.id);
    if (nx && nx.unlock) unlockHTML = `<div class="unlock"><div>${tf('unlocksAt', { map: t('map_' + nx.id), n: nx.unlock.wave })}</div><div class="bar"><i style="width:${Math.min(100, Math.round(100 * best / nx.unlock.wave))}%"></i></div><div class="note">${best}/${nx.unlock.wave}</div></div>`;
  }
  const dailyHTML = S.daily ? `<div class="note">${save.daily.claimed ? '✓ ' + t('dailyClaimed') : tf('dailyReward', { n: DAILY_REWARD })} · 🔥${save.daily.streak}</div>` : '';
  // v1.2 R5: a Day-1 hook right where the run ends — today's seeded challenge, one tap away
  const dailyCard = dailyCardHTML();
  // v1.2 R6: with no ads to serve choose the free revive instead of a dead ad button
  const reviveRow = !canRevive ? '' : adsShowable()
    ? `<div class="btnrow">
      <button class="btn ad${SDK.adblock ? ' blocked' : ''}" data-a="revad"><i class="ic ic-ad"></i>${t('revive')}<span class="sub">${t('reviveDesc')}</span></button>
      <button class="btn gold" data-a="revgem" ${save.shards < reviveCost() ? 'disabled' : ''}>${t('revive')} <i class="ic ic-gem"></i>${reviveCost()}</button></div>`
    : `<div class="btnrow">
      <button class="btn gold" data-a="revfree">${t('freeRevive')}<span class="sub">${t('reviveDesc')}</span></button>
      <button class="btn" data-a="revgem" ${save.shards < reviveCost() ? 'disabled' : ''}>${t('revive')} <i class="ic ic-gem"></i>${reviveCost()}</button></div>`;
  // v1.3: x2 Shards & Blueprints, with an equal-size "Claim 1×" next to it
  const bpN = Object.values(S.runBp).reduce((a, b) => a + b, 0);
  const dblBtn = !S.doubled && adsShowable() ? `<div class="btnrow eq">
      <button class="btn ad${SDK.adblock ? ' blocked' : ''}" data-a="dbl"><i class="ic ic-ad"></i>${bpN ? t('doubleBp') : t('double')} <i class="ic ic-gem"></i>+${game.shardsEarned()}${bpN ? ` 📘+${bpN}` : ''}</button>
      <button class="btn" data-a="claim">${t('claim1')}</button></div>` : '';
  const bpHTML = bpN ? `<div class="bprun"><span class="note">${t('bpRun')}</span>${Object.entries(S.runBp).map(([c, n]) => `<span class="bpchip"><img src="${unitIcon(c as Col)}" alt="">×${n}</span>`).join('')}</div>` : '';
  openModal(`<h2>${t('gameOver')}</h2>
    <div class="note">${title}</div>
    <div class="stat"><span>${t('reached')}<br><span class="big">${game.wave}</span></span><span>${t('best')}<br><span class="big">${best}</span>${isNew ? `<br><span class="newbest">${t('newBest')}</span>` : ''}</span></div>
    ${stars}
    <div class="note">⏱ ${mins}:${String(secs).padStart(2, '0')} · ✕${game.stats.kills} · ★${game.stats.maxTier}</div>
    ${killerHTML}
    <div class="gemline">${t('shardsEarned')} <i class="ic ic-gem"></i><b>+${S.shardsAwarded}</b> <span class="note">(<i class="ic ic-gem"></i>${save.shards})</span></div>
    ${bpHTML}
    ${missionsHTML()}
    ${unlockHTML}${dailyHTML}
    ${reviveRow}
    ${dblBtn}
    ${dailyCard}
    <div class="btnrow"><button class="btn" data-a="upg"><i class="ic ic-up"></i>${t('upgrades')}</button>
    <button class="btn" data-a="bp">📘 ${t('blueprints')}</button>
    <button class="btn" data-a="maps"><i class="ic ic-map"></i>${t('maps')}</button>
    <button class="btn gold" data-a="again"><i class="ic ic-play"></i>${t('playAgain')}</button></div>`, (sh) => {
    const revad = sh.querySelector<HTMLElement>('[data-a=revad]');
    if (revad) revad.onclick = () => rewardedOrFree(() => doRevive());
    const revfree = sh.querySelector<HTMLElement>('[data-a=revfree]');
    if (revfree) revfree.onclick = () => { click(); doRevive(); };
    const revgem = sh.querySelector<HTMLElement>('[data-a=revgem]');
    if (revgem) revgem.onclick = () => {
      if (save.shards < reviveCost()) return;
      save.shards -= reviveCost(); writeSave(); doRevive();
    };
    const dbl = sh.querySelector<HTMLElement>('[data-a=dbl]');
    if (dbl) dbl.onclick = () => rewardedOrFree(() => {
      S.doubled = true;
      const extra = game.shardsEarned();
      save.shards += extra; save.totalShards += extra; S.shardsAwarded += extra;
      for (const [c, n] of Object.entries(S.runBp)) { const b = save.blueprints[c]; if (b) b.cards += n; S.runBp[c] = n * 2; }
      writeSave();
      showGameOver();
    });
    const claim = sh.querySelector<HTMLElement>('[data-a=claim]');
    if (claim) claim.onclick = () => { click(); S.doubled = true; showGameOver(); };
    sh.querySelector<HTMLElement>('[data-a=bp]')!.onclick = () => { click(); showBlueprints(showGameOver); };
    sh.querySelector<HTMLElement>('[data-a=daily]')!.onclick = () => { click(); closeModal(); midgame(() => newRun(false, { daily: true })); };
    sh.querySelector<HTMLElement>('[data-a=upg]')!.onclick = () => { click(); showUpgrades(showGameOver); };
    sh.querySelector<HTMLElement>('[data-a=maps]')!.onclick = () => { click(); showMaps(showGameOver, false); };
    sh.querySelector<HTMLElement>('[data-a=again]')!.onclick = () => { click(); closeModal(); const d = S.daily; midgame(() => newRun(false, d ? { daily: true } : { map: S.runMap })); };
  });
}
function doRevive() {
  if (!game.revive()) return;
  // shards already granted for this run stay granted; later earnings add the difference only
  closeModal();
  S.mode = 'play'; refreshGameplay(); AUDIO.play('revive'); updateHUD(true);
}

// ------------------------------------------------------------------ v1.3.1 intro sheet (first 60 s + D1 hook)
let introOpen = false;
let introTimer = 0;
let introPrepPaused = false;
let afterIntro: (() => void) | null = null;
function flushAfterIntro() { const cb = afterIntro; afterIntro = null; cb?.(); }
/**
 * One sheet before the first wave of a session. First run: the 3-step goal card (3 s, tap to skip).
 * Returning player: today's Daily Challenge, one tap away from starting it. Both freeze the wave
 * countdown exactly like the AUTO-WAVE prep phase, so nothing happens while the card is up.
 */
function showIntro(first: boolean) {
  if (introOpen || !game) return;
  const el = $('intro');
  const d = dailyInfo(dateKey());
  const today = save.daily.date === dateKey() ? save.daily : { best: 0, claimed: false };
  const seedTxt = (d.seed >>> 0).toString(36).toUpperCase().slice(0, 6);
  const pics = (html: string) => `<span class="pics">${html}</span>`;
  const daily = `<div class="introday"><img src="${mapThumb(mapById(d.map))}" alt="">
      <div class="mi">
        <div class="mn">📅 ${t('daily')} <span class="note">${d.date} · ${t('map_' + d.map)}</span></div>
        <div class="note">${d.mods.map(m => modName(m, d.tide)).join(' · ')}</div>
        <div class="note">${tf('dailySeed', { s: seedTxt })} · ${t('todayBest')}: ${today.best} · 🔥${save.daily.streak}</div>
      </div>
      <button class="btn gold" data-a="daily"><i class="ic ic-play"></i>${t('dailyJoin')}</button></div>`;
  const head = first
    ? `<h2>${t('goalTitle')}</h2>
      <div class="steps">
        <div class="step">${pics(`<img src="${enemyIconURL('blot')}" alt=""><span class="op">▶</span><i class="ic ic-core"></i>`)}<div class="tx">${t('goal1')}</div></div>
        <div class="step">${pics(`<img src="${icon('R')}" alt=""><span class="op">+</span><img src="${icon('R')}" alt=""><span class="op">=</span><img src="${icon('R')}" alt=""><span class="tier">★+1</span>`)}<div class="tx">${t('goal2')}</div></div>
        <div class="step">${pics(`<img src="${icon('R')}" alt=""><i class="ic ic-reroll"></i><img src="${icon('B')}" alt="">`)}<div class="tx">${t('goal3')}</div></div>
      </div>`
    : `<h2>${tf('welcomeBack', { n: save.best })}</h2>`;
  el.innerHTML = `<div class="introsheet">${head}${daily}<div class="go">${t('tapStart')}</div></div>`;
  introOpen = true;
  introPrepPaused = game.prepPaused;
  game.prepPaused = true; // the countdown waits for the sheet
  el.classList.remove('hidden');
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest?.('button') as HTMLButtonElement | null;
    if (b && b.dataset.a === 'daily') { click(); closeIntro(); newRun(false, { daily: true }); return; }
    click(); closeIntro();
  };
  clearTimeout(introTimer);
  introTimer = window.setTimeout(closeIntro, 3000);
}
function closeIntro() {
  if (!introOpen) return;
  introOpen = false;
  clearTimeout(introTimer);
  const el = $('intro');
  el.classList.add('hidden');
  el.innerHTML = '';
  if (game) game.prepPaused = introPrepPaused;
  flushAfterIntro();
}

// ------------------------------------------------------------------ toast
function toast(msg: string, ms = 2700) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = msg;
  if (ms !== 2700) el.style.animationDuration = ms + 'ms';
  $('toast').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// ------------------------------------------------------------------ main loop
let last = performance.now();
let hudT = 0;
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const running = S.mode === 'play' && !S.adActive && !S.focusLost;
  if (running) {
    game.update(dt);
    if (S.boostLeft > 0) { S.boostLeft -= dt; if (S.boostLeft <= 0) { S.boostLeft = 0; applySpeed(); } }
  }
  for (const ev of game.events) handleEvent(ev);
  game.events.length = 0;
  // tutorial guidance (the guided finger waits until the intro sheet is gone)
  if (S.tut === 1 && running && !introOpen) {
    const m = game.hasMergeAvailable();
    vs.finger = m ? { a: m[0], b: m[1] } : null;
    if (!m) S.tut = 2;
  } else vs.finger = null;
  if (S.tut === 4 && running) {
    const p = tutFusionPair();
    if (p) vs.finger = { a: p[0], b: p[1] }; else endTutorial();
  }
  if ((S.tut === 2 || S.tut === 3) && running) {
    const b = $('btnSummon').getBoundingClientRect();
    vs.fingerPt = { x: b.left + b.width * 0.55, y: b.top + b.height * 0.45 };
    // out of gold or space: let them play
    if (!game.canSummon()) endTutorial();
  } else vs.fingerPt = null;
  if (running) { S.missionT -= dt; if (S.missionT <= 0) { S.missionT = 0.5; checkMissions(); } }
  if (S.comboT > 0) { S.comboT -= dt; if (S.comboT <= 0) { S.comboT = 0; S.combo = 0; } }
  $('btnSkipTut').classList.toggle('hidden', S.tut === 0 || !running);
  const fd = $<HTMLImageElement>('fingerDom');
  if (vs.fingerPt && S.mode === 'play') {
    const k = (now / 1200) % 1, sz = Math.max(36, R.cs * 0.9);
    fd.classList.remove('hidden');
    fd.style.width = sz + 'px';
    fd.style.left = (vs.fingerPt.x - sz * 0.3) + 'px';
    fd.style.top = (vs.fingerPt.y - sz * 0.05 + Math.sin(k * Math.PI * 2) * 6) + 'px';
    fd.style.transform = k > 0.5 ? 'scale(0.9)' : '';
  } else fd.classList.add('hidden');
  layoutIfChanged();
  R.draw(game, vs, running ? dt : dt * 0.25);
  hudT -= dt;
  if (hudT <= 0 || hudDirty) { hudT = 0.1; hudDirty = false; updateHUD(); }
  requestAnimationFrame(frame);
}
function handleEvent(ev: Ev) {
  R.consume(ev, game);
  switch (ev.t) {
    case 'shoot': {
      const m: Partial<Record<Col, Parameters<typeof AUDIO.play>[0]>> = { R: 'fire', B: 'beam', Y: 'zap', O: 'zap', G: 'pool', P: 'void', K: 'execute' };
      const s = m[ev.col]; if (s) AUDIO.play(s);
      break;
    }
    case 'laser': AUDIO.play('laser'); break;
    case 'boom': AUDIO.play('boom'); break;
    case 'kill':
      AUDIO.play('kill');
      // kill combo (right-hand panel): a foe finished within ~2 s keeps the chain alive
      S.combo = S.comboT > 0 ? S.combo + 1 : 1;
      S.comboT = 2.2;
      break;
    case 'merge':
      AUDIO.play(ev.kind === 'prism' ? 'prism' : ev.kind === 'fusion' ? 'fusion' : 'merge', ev.tier);
      // v1.3.1 first 60 s: the first color fusion is the moment the game clicks — keep the note 5 s
      if (ev.kind === 'fusion' && !save.hints.autofight) {
        save.hints.autofight = true; writeSave(); toast(t('autoFight'), 5000);
      }
      break;
    case 'core': if (ev.guarded) toast(t('coreGuard'), 3200); else AUDIO.play('core'); break;
    case 'bossspawn': {
      AUDIO.play('boss'); AUDIO.intense = true;
      const b = game.enemies.find(e => e.boss && e.alive);
      toast(b ? t('bi_' + b.kind) : t('bossWave'));
      break;
    }
    case 'bosskill': {
      AUDIO.play('prism'); SDK.happytime(); AUDIO.intense = game.bossAlive;
      // v1.3 boss blueprint chest
      const n = Math.min(6, 2 + Math.floor(game.wave / 5));
      grantBlueprints(n);
      setTimeout(() => toast(`📘 ${tf('bpChest', { n })}`), 600);
      break;
    }
    case 'lucky': AUDIO.play('lucky'); break;
    case 'unlock': AUDIO.play('unlock'); break;
    case 'mint': AUDIO.play('coin'); break;
    case 'reroll': AUDIO.play('reroll'); break;
    case 'buy': AUDIO.play('summon'); break;
    case 'wave':
      AUDIO.play('wave');
      if (ev.boss) R.banner(t('bossWave'), '#ff7aa0', 0.9, 1.6); else R.banner(`${t('wave')} ${ev.n}`, '#ffffff', 0.8, 1.2);
      // one-time color-affinity lesson on the first crested wave
      if (game.waveAff && !save.hints.aff) { save.hints.aff = true; writeSave(); hintToast(game.waveAff); }
      break;
    case 'bossphase': AUDIO.play(ev.kind === 'shift' ? 'prism' : 'boss'); break;
    case 'shieldbreak': AUDIO.play('boom'); break;
    case 'waveclear':
      AUDIO.play('coin'); R.text(3.5, 5.0, `+${ev.bonus}`, '#ffd84a', 0.6, 1.0);
      // v1.3.1: wave 3 cleared = the tutorial waves are over, tell them they are set up for the long run
      if (ev.n === 3) toast(t('readyToast'), 3200);
      if (game.pendingSkill) setTimeout(startSkillFlow, 900);
      if (game.prepPaused && !S.prepHinted) { S.prepHinted = true; toast(t('prep')); }
      break;
    case 'over': onGameOver(); break;
    case 'gold': AUDIO.play('coin'); break;
  }
}

// ------------------------------------------------------------------ test hooks (?test=1 only)
function exposeTestHooks() {
  (window as unknown as Record<string, unknown>).__cf = {
    get game() { return game; }, S, save, vs,
    cellScreen: (i: number) => R.cellScreen(i),
    get R() { return R; },
    layoutInfo: () => ({ W: R.W, H: R.H, dpr: R.dpr, bx: R.bx, by: R.by, cs: R.cs, cvW: R.cv.width, cvH: R.cv.height, rebuilds: R.rebuilds, banners: R.banners.map(b => b.s) }),
    sdk: SDK, audio: AUDIO,
    setWave(n: number) { game.wave = n - 1; game.phase = 'break'; game.phaseT = 0; },
    killAll() { for (const e of game.enemies) if (e.alive) game.kill(e); },
    leak(n: number) { game.coreHp = Math.max(1, n); },
    gold(n: number) { game.gold = n; },
    newRun(opts: { map?: string; daily?: boolean }) { closeModal(true); newRun(false, opts); },
    closeIntro, showIntro, get introOpen() { return introOpen; },
    dailyInfo: () => dailyInfo(dateKey()),
    checkMissions, activeMissions, showMaps: () => showMaps(() => closeModal(), false),
    openUnlock, showBlueprints: () => showBlueprints(() => closeModal()), grantBlueprints, metaLevels,
  };
}

// ------------------------------------------------------------------ maps, daily challenge, missions
/** abandon the current run: keep its shards, missions and best wave */
function leaveRun() { checkMissions(); endRunAwardShards(); recordRunBest(); writeSave(); }
function isUnlocked(m: MapDef) {
  if (!m.unlock) return true;
  return (save.maps[m.unlock.map]?.best || 0) >= m.unlock.wave;
}
function mulberry(a: number) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let x = Math.imul(a ^ a >>> 15, 1 | a); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
function dateKey(d = new Date()) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
/** Same challenge for every player on a calendar day: seeded map, modifiers, tide color and waves. */
function dailyInfo(date: string) {
  let h = 2166136261;
  for (const ch of 'chroma-daily-' + date) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const seed = h >>> 0;
  const r = mulberry(seed);
  const pool = [...DAILY_MODS];
  const mods: DailyMod[] = [];
  while (mods.length < 2) mods.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  const map = MAPS[Math.floor(r() * MAPS.length)].id;
  const tide = AFFS[Math.floor(r() * 3)];
  return { seed, mods, map, tide, date };
}
function modName(m: DailyMod, tide: Aff) { return tf('mod_' + m, { c: t('a_' + tide) }); }
function touchDailyStreak() {
  const today = dateKey();
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (save.daily.date !== today) save.daily = { ...save.daily, date: today, best: 0, claimed: false };
  if (save.daily.last !== today) {
    save.daily.streak = save.daily.last === dateKey(y) ? save.daily.streak + 1 : 1;
    save.daily.last = today;
  }
  writeSave();
}
function activeMissions(): MissionDef[] { return MISSIONS.filter(m => !save.missions.includes(m.id)).slice(0, 3); }
function missionValue(m: MissionDef): number {
  if (!game) return 0;
  const st = game.stats as unknown as Record<string, number>;
  switch (m.stat) {
    case 'wave': return game.wave;
    case 'mapWave': return !S.daily && game.map.id === m.map ? game.wave : 0;
    case 'dailyWave': return S.daily ? game.wave : 0;
    default: return st[m.stat] || 0;
  }
}
function missionText(m: MissionDef) { const k = m.n === 1 && t('ms_' + m.stat + '1') !== 'ms_' + m.stat + '1' ? 'ms_' + m.stat + '1' : 'ms_' + m.stat; return tf(k, { n: m.n, map: m.map ? t('map_' + m.map) : '' }); }
/** Completes active missions (and the daily reward) as soon as they are met; saves at once. */
function checkMissions() {
  if (!game) return;
  let changed = false;
  for (let guard = 0; guard < 5; guard++) {
    const done = activeMissions().find(m => missionValue(m) >= m.n);
    if (!done) break;
    save.missions.push(done.id);
    save.shards += done.reward; save.totalShards += done.reward;
    S.runMissions.push(done.id);
    changed = true;
    grantBlueprints(2);
    toast(`✓ ${t('missionDone')} ${missionText(done)} · +${done.reward}💎 · 📘+2`);
    AUDIO.play('card');
  }
  if (S.daily && game.wave >= 10 && save.daily.date === dateKey() && !save.daily.claimed) {
    save.daily.claimed = true; save.shards += DAILY_REWARD; save.totalShards += DAILY_REWARD; S.dailyRewardThisRun = true; changed = true;
    toast(`✓ ${t('daily')} +${DAILY_REWARD}💎`);
    AUDIO.play('card');
  }
  if (changed) writeSave();
}
function missionsHTML() {
  const doneRun = MISSIONS.filter(m => S.runMissions.includes(m.id));
  const rows = [...doneRun.map(m => ({ m, v: m.n, done: true })), ...activeMissions().map(m => ({ m, v: Math.min(m.n, missionValue(m)), done: false }))];
  if (!rows.length) return '';
  return `<div class="missions"><div class="mtitle">${t('missions')}</div>${rows.map(({ m, v, done }) =>
    `<div class="mission${done ? ' done' : ''}"><span class="mt">${done ? '✓ ' : ''}${missionText(m)}</span><span class="mr"><i class="ic ic-gem"></i>${m.reward}</span><div class="bar"><i style="width:${Math.round(100 * v / m.n)}%"></i></div></div>`).join('')}</div>`;
}
function hintToast(a: Aff) {
  const el = document.createElement('div');
  el.className = 'toast hint';
  el.innerHTML = `<img class="crest" src="${crestURL(a)}" alt=""> ◀ <img src="${icon(COMPLEMENT[a])}" alt=""><span>${t('weakHint')}</span>`;
  $('toast').appendChild(el);
  setTimeout(() => el.remove(), 5200);
}
const enemyIconCache: Record<string, string> = {};
function enemyIconURL(kind: EnemyKind, aff?: Aff) {
  const key = kind + (aff || '');
  if (enemyIconCache[key]) return enemyIconCache[key];
  const spr = (R as unknown as { enemySpr: Record<string, HTMLCanvasElement> }).enemySpr;
  const c = document.createElement('canvas'); c.width = c.height = 96;
  const g = c.getContext('2d')!;
  g.drawImage((kind === 'shifter' && aff ? spr[kind + aff] : aff ? spr[kind + aff] : spr[kind]) || spr.blot, 0, 0, 96, 96);
  return enemyIconCache[key] = c.toDataURL();
}
const mapThumbCache: Record<string, string> = {};
function mapThumb(m: MapDef) {
  if (mapThumbCache[m.id]) return mapThumbCache[m.id];
  const k = 16, c = document.createElement('canvas');
  c.width = Math.round(WORLD_W * k); c.height = Math.round(WORLD_H * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#2b2d4a'; g.fillRect(0, 0, c.width, c.height);
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const pts of m.paths) {
    const p = buildPath(pts);
    g.beginPath(); p.pts.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k));
    g.strokeStyle = '#7a80b8'; g.lineWidth = k * 0.6; g.stroke();
  }
  for (let i = 0; i < COLS * ROWS; i++) {
    if (m.blocked.includes(i)) continue;
    const [x, y] = cellCenter(i);
    g.fillStyle = m.boost.includes(i) ? '#ffd86a' : '#4a4f7c';
    g.fillRect((x - 0.42) * k, (y - 0.42) * k, 0.84 * k, 0.84 * k);
  }
  const p0 = m.paths[0], end = p0[p0.length - 1];
  g.fillStyle = '#bff3ff'; g.beginPath(); g.arc(end[0] * k, end[1] * k, k * 0.35, 0, 7); g.fill();
  return mapThumbCache[m.id] = c.toDataURL();
}
/** Map + Daily Challenge picker. midRun: leaving the current run (shards are kept). */
function showMaps(back: () => void, midRun: boolean) {
  const d = dailyInfo(dateKey());
  const today = save.daily.date === dateKey() ? save.daily : { best: 0, claimed: false };
  const dailyCard = `<div class="mapcard daily"><img src="${mapThumb(mapById(d.map))}" alt=""><div class="mi">
    <div class="mn">📅 ${t('daily')} <span class="note">${d.date}</span></div>
    <div class="note">${t('map_' + d.map)} · ${d.mods.map(m => modName(m, d.tide)).join(' · ')}</div>
    <div class="note">${t('todayBest')}: ${today.best} · 🔥${save.daily.streak} · ${today.claimed ? '✓ ' + t('dailyClaimed') : tf('dailyReward', { n: DAILY_REWARD })}</div></div>
    <button class="btn gold" data-daily="1"><i class="ic ic-play"></i>${t('play')}</button></div>`;
  const cards = MAPS.map(m => {
    const ok = isUnlocked(m);
    const best = save.maps[m.id]?.best || 0;
    const stars = STAR_WAVES.map(w => `<span class="${best >= w ? 'on' : ''}">★</span>`).join('');
    const lock = !ok && m.unlock ? `🔒 ${tf('locked', { n: m.unlock.wave, map: t('map_' + m.unlock.map) })}` : '';
    return `<div class="mapcard${ok ? '' : ' locked'}${m.id === S.runMap && !S.daily ? ' cur' : ''}"><img src="${mapThumb(m)}" alt=""><div class="mi">
      <div class="mn">${t('map_' + m.id)} <span class="stars">${stars}</span></div>
      <div class="note">${ok ? t('mapd_' + m.id) : lock}</div>
      <div class="note">${t('bestWave')}: ${best}${m.shard > 1 ? ` · <i class="ic ic-gem"></i>×${m.shard}` : ''}</div></div>
      <button class="btn${ok ? ' gold' : ''}" data-map="${m.id}" ${ok ? '' : 'disabled'}><i class="ic ic-play"></i>${t('play')}</button></div>`;
  }).join('');
  openModal(`<h2>${t('maps')}</h2>${dailyCard}${cards}<button class="btn wide" data-a="back">${t('back')}</button>`, (sh) => {
    const start = (opts: { map?: string; daily?: boolean }) => {
      click();
      if (midRun) { leaveRun(); newRun(false, opts); }
      else { closeModal(); midgame(() => newRun(false, opts)); }
    };
    sh.querySelectorAll<HTMLElement>('[data-map]').forEach(b => b.onclick = () => start({ map: b.dataset.map }));
    sh.querySelector<HTMLElement>('[data-daily]')!.onclick = () => start({ daily: true });
    sh.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { click(); back(); };
  });
}

// ------------------------------------------------------------------ v1.3 locked prism tiles
function openUnlock(idx: number) {
  if (S.mode !== 'play' || S.adActive || !game.locked[idx]) return;
  S.mode = 'shop'; refreshGameplay(); hideTip();
  vs.drag = null; down = null;
  showUnlock(idx);
}
function closeShop() { closeModal(); S.mode = 'play'; refreshGameplay(); updateHUD(true); }
function showUnlock(idx: number) {
  if (!game.locked[idx]) { closeShop(); return; }
  const cost = game.unlockCost();
  const brk = game.phase === 'break';
  const adLeft = AD_UNLOCKS_PER_RUN - game.adUnlocks;
  const adOK = adsShowable() && adLeft > 0;
  // rewarded unlock: only between waves (no rewarded offers during combat), at most 2 per run
  const adBtn = adOK && brk ? `<button class="btn ad${SDK.adblock ? ' blocked' : ''}" data-a="uad"><i class="ic ic-ad"></i>${t('unlockAd')}</button>` : '';
  const note = adOK ? (brk ? tf('unlockAdLeft', { n: adLeft }) : t('unlockAdLater')) : '';
  openModal(`<h2>🔒 ${t('unlockTitle')}</h2>
    <div class="note">${t('unlockDesc')}</div>
    <div class="btnrow eq">
      <button class="btn gold" data-a="ugold" ${game.gold < cost ? 'disabled' : ''}>${t('unlockGold')} <i class="ic ic-coin"></i>${cost}</button>
      ${adBtn}
      <button class="btn" data-a="uclose">${t('close')}</button>
    </div>${note ? `<div class="note">${note}</div>` : ''}`, (sh) => {
    sh.querySelector<HTMLElement>('[data-a=ugold]')!.onclick = () => {
      if (!game.unlockTile(idx, 'gold')) { AUDIO.play('invalid'); return; }
      closeShop();
    };
    const uad = sh.querySelector<HTMLElement>('[data-a=uad]');
    if (uad) uad.onclick = () => {
      if (SDK.adblock) { toast(t('adblock')); return; }
      rewardedOrFree(() => { game.unlockTile(idx, 'ad'); closeShop(); });
    };
    sh.querySelector<HTMLElement>('[data-a=uclose]')!.onclick = () => { click(); closeShop(); };
  });
}

// ------------------------------------------------------------------ v1.3 blueprints
/** blueprint cards go straight into the save (like shards); towers on the board are 3x as likely */
function grantBlueprints(n: number): Record<string, number> {
  const present = new Set(game ? game.grid.filter(Boolean).map(u => u!.col) : []);
  const w = BLUEPRINTS.map(c => present.has(c) ? 3 : 1);
  const tot = w.reduce((a, b) => a + b, 0);
  const got: Record<string, number> = {};
  for (let k = 0; k < n; k++) {
    let r = Math.random() * tot, i = 0;
    for (; i < w.length - 1; i++) { r -= w[i]; if (r <= 0) break; }
    const c = BLUEPRINTS[i];
    const b = save.blueprints[c] || (save.blueprints[c] = { lv: 1, cards: 0 });
    b.cards++;
    got[c] = (got[c] || 0) + 1;
    S.runBp[c] = (S.runBp[c] || 0) + 1;
  }
  writeSave();
  return got;
}
function showBlueprints(back: () => void) {
  const rows = BLUEPRINTS.map(c => {
    const b = save.blueprints[c] || { lv: 1, cards: 0 };
    const maxed = b.lv >= BP_MAX;
    const need = maxed ? 0 : BP_CARDS[b.lv - 1];
    const cost = bpShardCost(b.lv);
    const can = !maxed && b.cards >= need && save.shards >= cost;
    const pct = maxed ? 100 : Math.min(100, Math.round(100 * b.cards / need));
    return `<div class="upg bp${b.lv >= 10 ? ' l10' : b.lv >= 5 ? ' l5' : ''}"><img src="${unitIcon(c)}" alt=""><div class="nm">${t('n_' + c)} <span class="lv">Lv.${b.lv}</span> <span class="note">+${Math.round((b.lv - 1) * BP_STEP * 100)}%</span>
      <div class="bar"><i style="width:${pct}%"></i></div><div class="note">${maxed ? t('max') : `${b.cards}/${need} ${t('bpCards')}`}</div></div>
      <button class="btn gold" data-bp="${c}" ${can ? '' : 'disabled'}>${maxed ? t('max') : `${t('bpUp')} <i class="ic ic-gem"></i>${cost}`}</button></div>`;
  }).join('');
  openModal(`<h2>📘 ${t('blueprints')}</h2><div class="gemline"><i class="ic ic-gem"></i><b>${save.shards}</b></div>
    <div class="note">${t('bpDesc')}</div><div class="bpgrid">${rows}</div>
    <div class="note">${t('nextRun')}</div><button class="btn wide" data-a="back">${t('back')}</button>`, (sh) => {
    sh.querySelectorAll<HTMLElement>('[data-bp]').forEach(btn => btn.onclick = () => {
      const c = btn.dataset.bp!;
      const b = save.blueprints[c];
      if (!b || b.lv >= BP_MAX) return;
      const need = BP_CARDS[b.lv - 1], cost = bpShardCost(b.lv);
      if (b.cards < need || save.shards < cost) return;
      b.cards -= need; b.lv++; save.shards -= cost; writeSave();
      AUDIO.unlock(); AUDIO.play('merge', Math.min(5, b.lv));
      showBlueprints(back);
    });
    sh.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { click(); back(); };
  });
}

boot().catch(e => { console.error(e); });
