import './style.css';
import { SDK } from './sdk';
import { AUDIO } from './audio';
import { loadAssets, unitIconURL, IMG, UNIT_W, UNIT_H } from './assets';
import { save, loadSave, writeSave } from './save';
import { t, tf, setLang, getLang, Lang } from './i18n';
import { Leaderboard, browserLbHost, modeFor, LbMode, LB_MODES, cleanNickname, loadNick, storeNick, NICK_MAX, LbRow, LB_TOP } from './leaderboard';
import { Game, Ev, WORLD_W, WORLD_H, RunOpts, COLS, ROWS, cellCenter, buildPath } from './sim';
import { Renderer, ViewState, supportIconURL, hiddenIconURL, Roulette } from './render';
import {
  Col, SPRITE, CARDS, UPGRADES, upgCost, HEX, MAPS, mapById, MapDef, MISSIONS, MissionDef, STAR_WAVES,
  DAILY_MODS, DailyMod, AFFS, Aff, COMPLEMENT, EnemyKind, TAG_COLOR, ENEMY,
  isSupport, isAttacker, BLUEPRINTS, BP_CARDS, BP_MAX, BP_STEP, bpShardCost, AD_UNLOCKS_PER_RUN,
  HIDDEN, HIDDEN_DECK, isHidden,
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
  coachLoop: false,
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
  // v1.4 optional online ranking: one post per run, only at the final game over
  lb: 'none' as 'none' | 'ask' | 'sending' | 'sent' | 'failed' | 'skipped',
  lbDraft: '',
  /** the player chose "post to ranking" at a game over that still offered a revive: the run ends here */
  reviveForfeit: false,
  lbMine: null as { nickname: string; wave: number; mode: string } | null,
  // v1.8 mini leaderboard (last estimated rank, the local best already beaten this run, last fetch), recipes drawer,
  // idle time since the last merge / drag (early-wave drag guide)
  mlbRank: 0,
  mlbBestHit: false,
  lbFetchAt: -1e9,
  rcpOpen: false,
  idleT: 0,
  guideT: 0,
};
let LB: Leaderboard;
const DAILY_REWARD = 40;
let game: Game;
let R: Renderer;
const vs: ViewState = { drag: null, selected: -1, hover: -1, finger: null, fingerPt: null, paused: false };
/** v1.4 desktop: a mouse (pointer: fine) or a wide view gets click-select -> click-place / merge */
const FINE = matchMedia('(pointer: fine)');
function clickPlaceOn() { return FINE.matches || viewSize().W >= 900; }
/** the key hint bar: mouse + landscape + at least 900 px wide (never on phones) */
function keyHintsOn() { return FINE.matches && land && viewSize().W >= 900; }
let land = true;

// ------------------------------------------------------------------ boot
async function boot() {
  const fill = $('lbarFill');
  await SDK.init();
  SDK.loadingStart();
  await loadAssets(p => { fill.style.width = `${10 + p * 85}%`; });
  try { await (document as unknown as { fonts: { load(f: string): Promise<unknown> } }).fonts.load('20px Jua'); } catch { /* */ }
  loadSave();
  questRoll();
  const lang: Lang = (save.settings.lang || (SDK.locale.toLowerCase().startsWith('ko') ? 'ko' : 'en')) as Lang;
  setLang(lang);
  AUDIO.sfxOn = save.settings.sfx; AUDIO.musicOn = save.settings.music;
  AUDIO.sdkMute = SDK.muteAudio;
  SDK.muteListeners.push(m => { AUDIO.sdkMute = m; AUDIO.apply(); refreshMute(); });

  LB = new Leaderboard(browserLbHost(SDK, TEST && qs.get('lb') === 'on'));
  R = new Renderer($<HTMLCanvasElement>('cv'));
  applyHolidaySkin();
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
  } else opts = { map: run.map || 'ring', hidden: deckCols() };
  game = new Game(metaLevels(), rng, opts);
  S.runMap = game.map.id; S.daily = !!run.daily;
  if (!run.daily && save.lastMap !== game.map.id) { save.lastMap = game.map.id; writeSave(); }
  S.mode = 'play'; S.speedIdx = 0; S.boostLeft = 0; S.rerollAdUsed = false; S.takeAllUsed = false;
  S.doubled = false; S.shardsAwarded = 0; S.lastEarned = 0; S.adJokerReadyAt = 0;
  S.runMissions = []; S.dailyRewardThisRun = false; S.runRecorded = false; unlockedBefore = [];
  S.supplyReadyWave = 0; S.mktAdWave = -1; S.runBp = {}; S.prepHinted = false;
  S.lb = 'none'; S.reviveForfeit = false;
  S.mlbRank = 0; S.mlbBestHit = false; S.idleT = 0; S.guideT = 0; vs.guide = null;
  setRecipes(false);
  game.autoWave = save.settings.autoWave !== false;
  S.prevBest = run.daily ? (save.daily.date === dateKey() ? save.daily.best : 0) : (save.maps[game.map.id]?.best || 0);
  vs.selected = -1; vs.drag = null; vs.hover = -1;
  R.parts = []; R.anims = []; R.lines = []; R.txts = []; R.decals = []; R.roulettes = []; R.rings = []; R.pillars = [];
  R.labels = { weak: t('lbl_weak'), resist: t('lbl_resist'), shift: t('lbl_shift'), shield: t('lbl_shield'), summon: t('lbl_summon'), lucky: t('lucky'), slain: t('bossSlain') };
  S.tut = save.tutorialDone ? 0 : 1;
  S.coachLoop = !save.tutorialDone; // v1.7 first-minute gold-loop cue (first run only)
  // tutorial: the first two summons are Yellow then Red, so the first color fusion is seconds away
  if (S.tut) game.forced = ['Y', 'R'];
  // v1.5 first 15 s: the first market slot is a Yellow★1 too, so buying it (one click / key 1) is an
  // instant Orange fusion with a starting Red — whichever way they go, the first fusion is seconds away
  if (S.tut) game.market[0] = { col: 'Y', tier: 1, rare: false };
  questRoll();
  document.querySelector('.pill.wave')?.classList.toggle('daily', S.daily);
  if (run.daily) setTimeout(() => toast(`${t('daily')}: ${dailyInfo(dateKey()).mods.map(m => modName(m, dailyInfo(dateKey()).tide)).join(' · ')}`), 400);
  closeIntro();
  closeModal(true);
  applySpeed();
  updateHUD(true);
  refreshGameplay();
  mlbFetch(true);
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
    // v1.4 desktop: the key hint bar gets its own strip under the board, so it never covers a tile
    const kh = $('keyhints');
    const hintOn = keyHintsOn();
    const hintH = hintOn ? Math.round(Math.max(18, u * 1.25)) : 0;
    const availH = H - hudH - pad * 2 - (hintOn ? hintH + pad : 0);
    cs = Math.min(availW / WORLD_W, availH / WORLD_H);
    const bw = cs * WORLD_W;
    bx = leftW + pad * 2 + (availW - bw) / 2;
    by = hudH + pad + (availH - cs * WORLD_H) / 2;
    kh.classList.toggle('hidden', !hintOn);
    document.body.classList.toggle('kb', hintOn);
    if (hintOn) Object.assign(kh.style, { left: (leftW + pad * 2) + 'px', width: availW + 'px', top: (H - pad - hintH) + 'px', height: hintH + 'px', fontSize: Math.max(11, Math.min(14, hintH * 0.62)) + 'px' });
    // v1.8: the mini leaderboard sits at the bottom of the left column, the recipes fill the rest
    const mlb = $('minilb');
    const lbH = Math.round(Math.max(50, u * 4.3)); // 3 lines in the narrow column: rank, Top 3, the player ahead
    const colH = H - hudH - pad * 2;
    Object.assign(rec.style, { left: pad + 'px', top: hudH + pad + 'px', width: leftW + 'px', height: (colH - lbH - pad) + 'px', bottom: '' });
    rec.style.setProperty('--ri', Math.floor(Math.min((colH - lbH - pad) / 12.2, (leftW - pad) / 5.6)) + 'px');
    Object.assign(mlb.style, { left: pad + 'px', top: (H - pad - lbH) + 'px', width: leftW + 'px', height: lbH + 'px' });
    rec.classList.remove('drawer', 'open');
    Object.assign(ctl.style, { left: (W - rightW - pad) + 'px', top: hudH + pad + 'px', width: rightW + 'px', height: (H - hudH - pad * 2) + 'px' });
    // v1.3: the market sits in the right-hand column above Summon; AUTO-WAVE tops the intel panel
    if (mkt.parentElement !== ctl) ctl.insertBefore(mkt, $('btnSummon'));
    mkt.removeAttribute('style');
    if (auto.parentElement !== ctl) ctl.insertBefore(auto, ctl.firstChild);
    $('toast').style.top = '';
  } else {
    $('keyhints').classList.add('hidden'); document.body.classList.remove('kb');
    const ctlH = Math.round(Math.min(H * 0.15, u * 7));
    // v1.8: the fixed recipes box (~22% of the height) became a slim always-on mini leaderboard bar (~5%) with a
    // 📖 Recipes toggle; the freed height goes to the board and to a toast strip above it
    const lbH = Math.round(Math.max(36, u * 3.0));
    const breakH = Math.round(u * 3.2);
    // v1.3: 3-slot market row between the bar and the break bar / controls
    const mktH = Math.round(Math.min(H * 0.09, u * 3.8));
    const availW = W - pad * 2;
    // the portal and the core glow reach ~0.4 world units past the board edge: keep them on screen
    // (v1.8: 0.5 instead of 0.8 of margin — bigger tiles, the glow still fits)
    const csW = availW / (WORLD_W + 0.5);
    const availH = H - hudH - ctlH - lbH - breakH - mktH - pad * 5;
    cs = Math.min(csW, availH / WORLD_H);
    bx = (W - cs * WORLD_W) / 2;
    // tall phones: the leftover height goes 60% above the board (the toast strip: banners never cover a tile)
    const spare = Math.max(0, availH - cs * WORLD_H);
    by = hudH + pad + spare * 0.6;
    const lbTop = Math.round(Math.min(H - ctlH - lbH - mktH - pad * 3 - breakH, by + cs * WORLD_H + pad));
    const mlb = $('minilb');
    Object.assign(mlb.style, { left: pad + 'px', top: lbTop + 'px', width: (W - pad * 2) + 'px', height: lbH + 'px' });
    // recipes: a drawer that opens upward from the bar (over the lower board) with the 📖 toggle
    const recH = Math.round(Math.min(H * 0.2, u * 9));
    Object.assign(rec.style, { left: pad + 'px', top: (lbTop - pad * 0.5 - recH) + 'px', width: (W - pad * 2) + 'px', height: recH + 'px', bottom: '' });
    rec.style.setProperty('--ri', Math.floor(Math.min((W - pad * 4) / 13.8, recH / 3.7)) + 'px');
    rec.classList.add('drawer'); rec.classList.toggle('open', S.rcpOpen);
    Object.assign(ctl.style, { left: pad + 'px', top: (H - ctlH - pad) + 'px', width: (W - pad * 2) + 'px', height: ctlH + 'px' });
    if (mkt.parentElement !== $('app')) $('app').appendChild(mkt);
    Object.assign(mkt.style, { position: 'absolute', left: pad + 'px', top: (H - ctlH - pad - breakH - pad - mktH) + 'px', width: (W - pad * 2) + 'px', height: mktH + 'px' });
    if (auto.parentElement !== hud) hud.insertBefore(auto, hud.querySelector('.spacer'));
    // toasts live in the strip between the HUD and the board
    $('toast').style.top = (hudH + Math.round(pad * 0.5)) + 'px';
    $('toast').style.setProperty('--tzh', Math.max(0, Math.round(by - hudH - pad * 0.5)) + 'px');
  }
  R.resize(W, H, { x: bx, y: by, cs });
  placeCoach();
}

// ------------------------------------------------------------------ static UI
function icon(c: Col | 'J') { return isSupport(c) ? supportIconURL(c, 96) : isHidden(c) ? hiddenIconURL(c, 96) : unitIconURL(SPRITE[c], 96); }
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
  // v1.6.1 growth menus and the ranking are one tap away during play (the game pauses while they are open)
  $('btnGrow').onclick = () => { click(); openFromPlay(back => showUpgrades(back)); };
  $('btnRank').onclick = () => { click(); openFromPlay(back => showLeaderboard(back, curMode())); };
  // v1.6 mode badge: opens the pause sheet, whose top line lists the other maps and the Daily
  $('btnMode').onclick = () => { click(); $('btnMode').classList.remove('pulse'); openPause(); };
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
  $('btnAuto').onclick = () => toggleAutoWave();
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
  // v1.8 mini leaderboard: tap = the full ranking sheet (the game pauses); 📖 = the recipes drawer (portrait)
  $('mlbMain').onclick = () => { click(); setRecipes(false); openFromPlay(back => showLeaderboard(back, curMode())); };
  $('btnRecipes').onclick = (e) => { e.stopPropagation(); click(); setRecipes(!S.rcpOpen); };
  $('recipes').addEventListener('click', () => { if (S.rcpOpen) { click(); setRecipes(false); } });
  R.onRoulette = onRouletteLand;
  refreshMute();
}
/** v1.8 portrait recipes drawer (the 📖 button); landscape keeps the recipes in the left column */
function setRecipes(open: boolean) {
  S.rcpOpen = open && document.body.classList.contains('port');
  const rec = $('recipes');
  rec.classList.toggle('open', S.rcpOpen);
  $('btnRecipes').classList.toggle('on', S.rcpOpen);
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
  $('btnSpeed').title = t('speed') + ' (F)';
  $('btnGrow').innerHTML = `<i class="ic ic-up"></i><span>${t('upgrades')}</span><i class="dot"></i>`;
  $('btnGrow').title = `${t('upgrades')} · ${t('blueprints')} · ${t('hiddenTitle')} (U)`;
  $('btnRank').innerHTML = `<span>🏆</span><span>${t('lbShort')}</span>`;
  $('btnRank').title = t('lbTitle') + ' (L)';
  $('btnSummon').title = t('summon') + ' (4 / S)';
  renderKeyHints();
  $('btnSkipTut').textContent = t('skip') + ' ✕';
  $('btnRecipes').textContent = t('recipesBtn');
  mlbSig = '';
  $('adJoker').innerHTML = `<i class="ic ic-ad"></i><img src="${JOKER_ICON}" style="width:1.5em;height:1.5em" alt=""><span>${t('supplyDrop')}</span>`;
  $('adBoost').innerHTML = `<i class="ic ic-ad"></i><i class="ic ic-speed"></i><span>${t('boost')}</span>`;
  $('resumeTxt').textContent = t('tapResume');
  $('adLoadingTxt').textContent = t('adLoading');
}
/** v1.4 desktop key hint bar (built once per language; layout() decides whether it shows) */
function renderKeyHints() {
  const k = (s: string) => `<kbd>${s}</kbd>`;
  const items = [
    `${k('1')}${k('2')}${k('3')} ${t('kBuy')}`, `${k('4')} ${t('kSummon')}`, `${k('Space')} ${t('kWave')}`,
    `${k('R')} ${t('kReroll')}`, `${k('A')} ${t('kAuto')}`, `${k('Esc')} ${t('kCancel')}`, `${k('F')} ${t('kSpeed')}`,
  ];
  $('keyhints').innerHTML = items.map(x => `<span>${x}</span>`).join('');
}
function toggleAutoWave() {
  click();
  const on = !game.autoWave;
  game.setAutoWave(on); save.settings.autoWave = on; writeSave(); updateHUD(true);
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
  // v1.6 wave clock: seconds until the next wave is forced in (shown from 30 s left, red at 10)
  const tl = game.waveTimeLeft();
  const wt = $('waveTimer');
  const showT = tl !== null && tl <= 30 && !game.over;
  wt.classList.toggle('hidden', !showT);
  if (showT) {
    const txt = `⏱${Math.ceil(tl!)}`;
    if (wt.textContent !== txt) wt.textContent = txt;
    wt.classList.toggle('low', tl! <= 10);
  }
  // v1.6 mode badge: from wave 2 on, the current mode (map / Daily) — tap it to switch
  const mb = $('btnMode');
  const showM = game.wave >= 2 && S.tut === 0;
  mb.classList.toggle('hidden', !showM);
  if (showM) {
    const ml = `${S.daily ? '📅' : '🗺'}<span class="ml">${S.daily ? t('dailyShort') : t('map_' + game.map.id)}</span>`;
    if (mb.innerHTML !== ml) mb.innerHTML = ml;
  }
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
  const gr = growReady();
  $('btnGrow').classList.toggle('ready', gr);
  // v1.8: until the first permanent upgrade is bought, an affordable one makes the button shine
  $('btnGrow').classList.toggle('shine', gr && firstUpgrade());
  const sc = $('sumCost'); if (sc) sc.textContent = String(game.summonCost());
  const jc = $('jokCost'); if (jc) jc.textContent = String(game.jokerCost());
  ($('btnSummon') as HTMLButtonElement).disabled = !game.canSummon() || S.mode !== 'play';
  ($('btnJoker') as HTMLButtonElement).disabled = game.gold < game.jokerCost() || game.randomEmpty() < 0 || S.mode !== 'play';
  $('btnSummon').classList.toggle('pulse', S.tut === 2 || S.tut === 3 || goldLoopCue());
  // speed label
  const sp = speeds()[S.speedIdx] || 1;
  $('btnSpeed').innerHTML = `<i class="ic ic-speed"></i>${sp}x${S.boostLeft > 0 ? ` <span class="sub">${fmtTime(S.boostLeft)}</span>` : ''}`;
  // break bar (between waves only: rewarded offers never show during active combat)
  const showBreak = S.mode === 'play' && game.phase === 'break' && game.wave >= 1 && !game.pendingSkill && !game.over;
  $('breakBar').classList.toggle('hidden', !showBreak);
  $('controls').classList.toggle('brk', showBreak);
  if (showBreak) {
    // v1.7 Early Call: the gold paid for starting now sits on the button as a badge
    const ec = game.earlyCallGold();
    const ecb = ec > 0 ? ` <span class="ecall" title="${t('earlyCall')}">+${ec}G</span>` : '';
    $('btnNext').innerHTML = game.prepPaused
      ? `⚔ ${t('fightWave')} ${game.wave + 1} ▶${ecb}`
      : `${t('nextWave')} ▶▶ <span class="sub">${Math.ceil(game.phaseT)}</span>${ecb}`;
    $('btnNext').dataset.ecall = String(ec);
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
  updateMiniLb();
}
/** v1.8: no permanent upgrade bought yet (the Upgrades button shines when one is affordable) */
function firstUpgrade() { return Object.values(save.upg).every(v => !v); }

// ------------------------------------------------------------------ v1.8 mini leaderboard
/** refresh the Top 20 of this run's mode in the background: at run start and on wave clears, at most once a minute */
function mlbFetch(force = false) {
  const mode = curMode();
  if (!LB || !LB.online || !mode) return;
  const now = performance.now();
  if (!force && now - S.lbFetchAt < 60000) return;
  S.lbFetchAt = now;
  LB.fetchTop({ mode }).then(() => { mlbSig = ''; }).catch(() => { });
}
const shortNick = (n: string) => { const a = Array.from(n); return a.length > 9 ? a.slice(0, 8).join('') + '…' : n; };
interface MiniLb { l1: string; l2: string; rank: number; online: boolean; ahead: { nickname: string; wave: number } | null; best: number; cut: number }
/** the bar's two lines: estimated rank + Top 3 (online) or the local best (offline), and the next target */
function miniLbState(): MiniLb {
  const my = Math.max(0, game.wave);
  const mode = curMode();
  const cached = LB && LB.online && mode ? LB.cached(mode) : null;
  if (cached) {
    const mine = S.lbMine;
    const rows = cached.filter(r => !(mine && r.nickname === mine.nickname && r.wave === mine.wave)).slice().sort((a, b) => b.wave - a.wave);
    const above = rows.filter(r => r.wave > my);
    const rank = above.length + 1;
    const out = rows.length >= LB_TOP && rank > LB_TOP;
    const medals = ['🥇', '🥈', '🥉'];
    const top3 = rows.slice(0, 3).map((r, i) => `${medals[i]}W${r.wave}`).join(' ');
    const l1 = `🏆 <b>${out ? t('mlbOut') : tf('mlbRank', { r: rank })}</b>${top3 ? ` <span class="t3">${top3}</span>` : ''}`;
    let l2: string;
    const ahead = above.length ? above[above.length - 1] : null;
    if (!rows.length) l2 = t('mlbEmpty');
    else if (out) l2 = tf('mlbCut', { w: rows[LB_TOP - 1].wave, k: rows[LB_TOP - 1].wave - my + 1 });
    else if (ahead) l2 = tf('mlbAhead', { nk: esc(shortNick(ahead.nickname)), w: ahead.wave, k: ahead.wave - my });
    else l2 = tf('mlbTop', { k: my - rows[0].wave }); // nobody above: #1, ahead of the best other row
    return { l1, l2, rank: out ? LB_TOP + 1 : rank, online: true, ahead, best: 0, cut: out ? rows[LB_TOP - 1].wave : 0 };
  }
  const best = S.prevBest;
  const l1 = `🏆 <b>${tf('mlbBest', { w: best })}</b>`;
  const l2 = !best ? t('mlbFirst') : my > best ? tf('mlbNewBest', { w: my }) : tf('mlbBestLeft', { k: best - my });
  return { l1, l2, rank: 0, online: false, ahead: null, best, cut: 0 };
}
let mlbSig = '';
function updateMiniLb() {
  if (!game || !R) return;
  const st = miniLbState();
  const sig = st.l1 + '|' + st.l2;
  if (sig !== mlbSig) {
    mlbSig = sig;
    const b = $('mlbMain');
    b.querySelector('.l1')!.innerHTML = st.l1;
    b.querySelector('.l2')!.innerHTML = st.l2;
  }
  // rank up (online: the estimated rank improved during this run) / new best (offline: passed the local best once)
  if (st.online && game.wave >= 1) {
    if (S.mlbRank > 0 && st.rank < S.mlbRank && st.rank <= LB_TOP) rankUpFx(tf('rankUp', { a: S.mlbRank > LB_TOP ? `${LB_TOP}+` : S.mlbRank, b: st.rank }));
    S.mlbRank = st.rank;
  } else if (!st.online && st.best > 0 && game.wave > st.best && !S.mlbBestHit) {
    S.mlbBestHit = true;
    rankUpFx(t('newBestUp'));
  }
}
/** gold pulse on the bar + a rising badge with sparks + the rank-up chime */
function rankUpFx(text: string) {
  const bar = $('minilb');
  bar.classList.remove('rankup'); void bar.offsetWidth; bar.classList.add('rankup');
  setTimeout(() => bar.classList.remove('rankup'), 1500);
  bar.querySelectorAll('.rankfx, .spk').forEach(e => e.remove());
  const fx = document.createElement('div');
  fx.className = 'rankfx'; fx.textContent = text;
  bar.appendChild(fx);
  for (let i = 0; i < 10; i++) {
    const sp = document.createElement('i');
    sp.className = 'spk';
    const a = (i / 10) * Math.PI * 2;
    sp.style.setProperty('--dx', `${Math.round(Math.cos(a) * 60)}px`); sp.style.setProperty('--dy', `${Math.round(Math.sin(a) * 26 - 12)}px`);
    sp.style.left = `${30 + Math.random() * 40}%`;
    bar.appendChild(sp);
  }
  setTimeout(() => bar.querySelectorAll('.rankfx, .spk').forEach(e => e.remove()), 1800);
  AUDIO.play('rankup');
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
  const col = game.market[i]?.col || null;
  const idx = game.buyMarketSlot(i);
  if (idx < 0) { AUDIO.play('invalid'); if (game.randomEmpty() < 0) toast(t('noSpace')); return; }
  tutAfterPlace(idx, col);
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
  // v1.4: what comes next (always visible on desktop, also during the break) + the grid links on the board
  const nn = game.phase === 'break' ? game.wave + 1 : Math.max(1, game.wave) + 1;
  const nAff = game.phase === 'break' && game.nextN === nn ? game.nextAff : null;
  const nBoss = game.bossAt(nn);
  const nextRow = `<div class="ix next${nBoss ? ' bossnext' : ''}"><div class="ixt"><b>${tf('nextWaveRow', { n: nn })}${nBoss ? ` · <span class="bt">${t('boss')}</span>` : ''}</b><span>${nBoss ? t('e_' + nBoss) : nAff ? `${t('weakTo')}: ${t('n_' + COMPLEMENT[nAff])}` : ''}</span></div>${nAff
    ? `<span class="wk"><img class="crest" src="${crestURL(nAff)}" alt=""><span class="op">◀</span><img src="${icon(COMPLEMENT[nAff])}" alt=""></span>` : nBoss ? `<img class="bi" src="${enemyIconURL(nBoss)}" alt="">` : ''}</div>`;
  const cnt = { A: 0, L: 0, M: 0 } as Record<string, number>;
  game.grid.forEach(u => { if (u && (u.col === 'A' || u.col === 'L' || u.col === 'M')) cnt[u.col]++; });
  const links = game.conduits.length;
  const synRow = `<div class="ix syn"><div class="ixt"><b>${t('synergyRow')} ×${links}</b><span>${links || cnt.A + cnt.L + cnt.M
    ? (['A', 'L', 'M'] as const).filter(c => cnt[c]).map(c => `${t('n_' + c)} ${cnt[c]}`).join(' · ') || '—' : t('noSynergy')}</span></div></div>`;
  const comboRow = `<div class="ix combo${S.combo >= 5 ? ' hot' : ''}"><div class="ixt"><b>${t('combo')} ×${S.combo}</b><span>${'✦'.repeat(Math.min(3, Math.floor(S.combo / 8)))}</span></div><div class="bar"><i style="width:${Math.round(100 * Math.max(0, Math.min(1, S.comboT / 2.2)))}%"></i></div></div>`;
  return bossRow + waveRow + nextRow + synRow + comboRow;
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
  if (!playing) vs.hover = -1;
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
  tutAfterPlace(idx, null);
  updateHUD();
}
/** tutorial step 4: the Yellow★1 and Red★1 we handed out */
function tutFusionPair(): [number, number] | null {
  let y = -1, r = -1;
  game.grid.forEach((u, i) => { if (u && u.tier === 1 && u.col === 'Y' && y < 0) y = i; if (u && u.tier === 1 && u.col === 'R' && r < 0) r = i; });
  return y >= 0 && r >= 0 ? [y, r] : null;
}
/**
 * tutorial after a summon or a market buy: a Yellow★1 next to a Red★1 is the fusion step (4).
 * A bought tower of a guided color stands in for that guided summon.
 */
function tutAfterPlace(idx: number, bought: Col | null) {
  if (!S.tut) return;
  if (bought) { const k = game.forced.indexOf(bought); if (k >= 0) game.forced.splice(k, 1); }
  if (tutFusionPair()) {
    if (S.tut !== 4) { S.tut = 4; const [x, y] = cellCenter(idx); R.text(x, y - 0.8, t('mixHint'), '#ffe14d', 0.6, 2.2); }
  } else if (S.tut === 2) S.tut = 3;
}
function endTutorial() {
  S.tut = 0; vs.finger = null; vs.fingerPt = null;
  if (game) game.forced = [];
  if (!save.tutorialDone) { save.tutorialDone = true; writeSave(); }
}

// ------------------------------------------------------------------ input (drag & drop merge)
let down: { x: number; y: number; idx: number; id: number; moved: boolean } | null = null;
/** tutorial follow-ups after a drop / click-merge */
function afterDrop(res: string, over: number, fused = false) {
  if (res === 'merge') {
    // v1.5: the first color fusion ends the tutorial whichever step it came from (bought Yellow, early summon…)
    if (S.tut && fused) { const c = game.grid[over]?.col || 'O'; endTutorial(); const [x, y] = cellCenter(over); R.text(x, y - 0.9, t('t_' + c), '#ffb347', 0.45, 2.4); }
    else if (S.tut === 1) { S.tut = 2; vs.finger = null; R.text(3.5, 2.2, t('merged'), '#ffe14d', 0.7, 1.2); }
  } else if (res !== 'none') AUDIO.play('click');
  updateHUD();
}
/**
 * v1.4 desktop: with a tower selected, a click on another cell finishes the move — an empty tile moves it,
 * a matching tower merges / fuses (the hover preview showed the result), any other tower becomes the selection.
 * Returns true when the click was used.
 */
function clickPlace(idx: number): boolean {
  const from = vs.selected;
  if (!clickPlaceOn() || from < 0 || !game.grid[from] || idx < 0 || idx === from) return false;
  if (game.locked[idx] || game.blocked[idx]) return false;
  const b = game.grid[idx];
  if (b && !game.previewMerge(from, idx)) return false; // a non-matching tower: select it instead of swapping
  const f0 = game.stats.fusions;
  const res = game.drop(from, idx);
  vs.selected = -1; hideTip();
  afterDrop(res, idx, game.stats.fusions > f0);
  return res !== 'none';
}
function cancelSelection() { vs.selected = -1; vs.drag = null; down = null; hideTip(); }
function bindInput() {
  const cv = $<HTMLCanvasElement>('cv');
  cv.addEventListener('pointerdown', (e) => {
    AUDIO.unlock();
    hideCoach();
    if (S.mode !== 'play' || S.adActive) return;
    const idx = R.pick(e.offsetX, e.offsetY);
    hideTip();
    if (clickPlace(idx)) return;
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
    // v1.4 hover (mouse only): range circle, and the merge preview while a tower is selected
    if (e.pointerType === 'mouse') vs.hover = S.mode === 'play' ? R.pick(e.offsetX, e.offsetY) : -1;
    if (!down || e.pointerId !== down.id) return;
    const dx = e.offsetX - down.x, dy = e.offsetY - down.y;
    if (!down.moved && Math.hypot(dx, dy) > 8) { down.moved = true; vs.selected = -1; S.idleT = 0; vs.guide = null; }
    if (down.moved) {
      if (!game.grid[down.idx]) { down = null; vs.drag = null; return; }
      vs.drag = { from: down.idx, sx: e.offsetX, sy: e.offsetY, over: R.pick(e.offsetX, e.offsetY) };
    }
  });
  cv.addEventListener('pointerleave', () => { vs.hover = -1; });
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
    const f0 = game.stats.fusions;
    const res = game.drop(d.idx, over);
    afterDrop(res, over, game.stats.fusions > f0);
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', () => { down = null; vs.drag = null; });

  window.addEventListener('keydown', (e) => {
    // typing a nickname (ranking form): the game keeps its hands off every key
    const tg = e.target as HTMLElement | null;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.isContentEditable)) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    AUDIO.unlock();
    hideCoach();
    if (e.repeat && e.code !== 'KeyS' && e.code !== 'Digit4') return;
    if (introOpen && (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape')) { closeIntro(); return; }
    if (S.mode === 'play' && !S.adActive) {
      // v1.4 desktop keys: 1-3 market slots, 4 / S summon, Space start the wave (break) or pause (combat),
      // R reroll, A AUTO-WAVE, Esc cancel the selection, F speed, N next wave, P pause
      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
        const i = Number(e.code.slice(5)) - 1;
        if (game.market[i] && game.canBuy(i)) buyMarket(i); else AUDIO.play('invalid');
      }
      else if (e.code === 'Digit4' || e.code === 'KeyS') doSummon();
      else if (e.code === 'Space') { if (game.phase === 'break' && !game.pendingSkill && !game.over) { click(); game.skipBreak(); } else openPause(); }
      else if (e.code === 'KeyR') rerollMarket(game.freeRerollsLeft() > 0 ? 'free' : 'gold');
      else if (e.code === 'KeyA') toggleAutoWave();
      else if (e.code === 'Escape') cancelSelection();
      else if (e.code === 'KeyF') { click(); cycleSpeed(); }
      else if (e.code === 'KeyN') game.skipBreak();
      else if (e.code === 'KeyP') openPause();
      else if (e.code === 'KeyU') openFromPlay(back => showUpgrades(back));
      else if (e.code === 'KeyL') openFromPlay(back => showLeaderboard(back, curMode()));
    } else if (S.mode === 'pause' && (e.code === 'KeyP' || (e.code === 'Space' && pauseShowing))) resumePlay();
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
let pauseShowing = false;
function openModal(html: string, bind: (sheet: HTMLElement) => void) {
  const m = $('modal'), sh = $('sheet');
  pauseShowing = false;
  sh.className = 'sheet';
  sh.innerHTML = html;
  m.classList.remove('hidden');
  $('app').classList.add('modal-open');
  bind(sh);
  sh.scrollTop = 0;
}
function closeModal(all = false) { $('modal').classList.add('hidden'); $('app').classList.remove('modal-open'); if (all) S.modalStack = []; }
/** open a menu sheet straight from play: the game pauses, its Back button resumes the run */
function openFromPlay(show: (back: () => void) => void) {
  if (S.mode !== 'play' || S.adActive || !game || game.over) return;
  S.mode = 'pause'; refreshGameplay(); hideTip();
  vs.drag = null; vs.selected = -1;
  show(() => resumePlay());
}
/** something in the growth menus can be bought right now (dot on the play-screen button) */
function growReady(): boolean {
  if (UPGRADES.some(u => (save.upg[u.id] || 0) < u.max && save.shards >= upgCost(u, save.upg[u.id] || 0))) return true;
  if (HIDDEN.some(h => !save.hidden.owned.includes(h.col) && save.shards >= h.cost)) return true;
  return BLUEPRINTS.some(c => { const b = save.blueprints[c]; return !!b && b.lv < BP_MAX && b.cards >= BP_CARDS[b.lv - 1] && save.shards >= bpShardCost(b.lv); });
}
function openPause() {
  if (S.mode !== 'play' || S.adActive) return;
  S.mode = 'pause'; refreshGameplay(); hideTip();
  showPause();
}
function showPause() {
  openModal(`<h2>${t('paused')}</h2>
    <button class="btn wide gold" data-a="resume"><i class="ic ic-play"></i>${t('resume')}</button>
    <div class="pgrid"><div class="pcol">
    ${modeLineHTML()}
    ${goalBadgeHTML()}
    ${missionsHTML()}
    </div><div class="pcol">
    ${settingsHTML()}
    <div class="btnrow"><button class="btn" data-a="upg"><i class="ic ic-up"></i>${t('upgrades')}</button><button class="btn" data-a="bp">📘 ${t('blueprints')}</button><button class="btn" data-a="rank">🏆 ${t('lbTitle')}</button>${questBtnHTML()}<button class="btn danger" data-a="restart"><i class="ic ic-reroll"></i>${t('restart')}</button></div>
    <button class="btn wide giveup" data-a="giveup"><i class="ic ic-map"></i>${t('giveUp')}</button></div></div>`,
    (sh) => {
      sh.classList.add('pausesheet');
      bindSettings(sh, showPause);
      sh.querySelector<HTMLElement>('[data-a=rank]')!.onclick = () => { click(); showLeaderboard(showPause, curMode()); };
      sh.querySelector<HTMLElement>('[data-a=quests]')!.onclick = () => { click(); showQuests(showPause); };
      sh.querySelector<HTMLElement>('[data-a=bp]')!.onclick = () => { click(); showBlueprints(showPause); };
      sh.querySelector<HTMLElement>('[data-a=giveup]')!.onclick = () => { click(); confirmGiveUp(showPause); };
      sh.querySelectorAll<HTMLElement>('[data-a=modes]').forEach(b => b.onclick = () => { click(); confirmGiveUp(showPause); });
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
  pauseShowing = true;
  tickGoalBadge();
}
function resumePlay() { closeModal(); S.mode = 'play'; refreshGameplay(); }
function settingsHTML() {
  // v1.6.1: one compact row of setting chips, so the pause sheet fits without scrolling
  const tg = (k: string, ic: string, on: boolean) => `<button class="setchip${on ? ' on' : ''}" data-t="${k}">${ic} ${t(k)} <b>${on ? t('on') : t('off')}</b></button>`;
  return `<div class="setrow">${tg('music', '🎵', save.settings.music)}${tg('sfx', '🔊', save.settings.sfx)}<button class="setchip on" data-t="lang">🌐 <b>${getLang() === 'en' ? 'English' : '한국어'}</b></button>${holidayOn() || save.holiday.claimed ? tg('holidaySkin', '🎄', save.settings.holidaySkin !== false) : ''}</div>`;
}
function bindSettings(sh: HTMLElement, reopen: () => void) {
  sh.querySelectorAll<HTMLElement>('[data-t]').forEach(b => b.onclick = () => {
    click();
    const k = b.dataset.t!;
    if (k === 'music') { save.settings.music = !save.settings.music; AUDIO.musicOn = save.settings.music; }
    if (k === 'sfx') { save.settings.sfx = !save.settings.sfx; AUDIO.sfxOn = save.settings.sfx; }
    if (k === 'holidaySkin') { save.settings.holidaySkin = save.settings.holidaySkin === false; applyHolidaySkin(); }
    if (k === 'lang') { const l: Lang = getLang() === 'en' ? 'ko' : 'en'; save.settings.lang = l; setLang(l); renderRecipes(); renderButtons(); }
    AUDIO.apply(); writeSave(); refreshMute(); updateHUD(true); reopen();
  });
}
/** tab strip shared by the three growth sheets (Upgrades · Blueprints · Hidden towers) */
function growTabsHTML(on: 'upg' | 'bp' | 'hid') {
  const tab = (k: string, label: string) => `<button class="lbtab${k === on ? ' on' : ''}" data-gt="${k}">${label}</button>`;
  return `<div class="growhead"><span class="gem"><i class="ic ic-gem"></i><b id="gemCount">${save.shards}</b></span><div class="lbtabs growtabs">${tab('upg', `⬆ ${t('upgrades')}`)}${tab('bp', `📘 ${t('blueprints')}`)}${tab('hid', `✦ ${t('hiddenShort')}`)}</div><button class="xbtn" data-a="back" aria-label="${t('close')}">✕</button></div>`;
}
function bindGrowTabs(sh: HTMLElement, back: () => void) {
  sh.classList.add('wide');
  sh.querySelectorAll<HTMLElement>('[data-gt]').forEach(b => b.onclick = () => {
    click();
    const k = b.dataset.gt;
    if (k === 'upg') showUpgrades(back); else if (k === 'bp') showBlueprints(back); else showHidden(back);
  });
}
function showHidden(back: () => void) {
  openModal(`${growTabsHTML('hid')}${hiddenShopHTML()}<div class="note">${t('nextRun')}</div>`, (sh) => {
    bindGrowTabs(sh, back);
    bindHiddenShop(sh, () => showHidden(back));
    sh.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { click(); back(); };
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
  openModal(`${growTabsHTML('upg')}<div class="upgrid">${rows}</div><div class="note">${t('nextRun')}</div>`, (sh) => {
    bindGrowTabs(sh, back);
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
  openModal(`<h2>${game.pendingStarter ? t('firstCard') : t('pickSkill')}</h2><div class="cards">${S.offer.map(cardHTML).join('')}</div>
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
  dailyRunQuest();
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
/** v1.8: the shard price of a paid continue (the 2nd one): 10 + 1 per wave, at most 45 (was 30 + 3 per wave) */
function reviveCost() { return Math.min(45, 10 + game.wave); }
/** a continue is still on the table (max 2 a run) and the player did not choose to post the run instead */
function canContinue() { return game.canRevive() && !S.reviveForfeit; }
/** v1.8 game-over nudge: the shards just earned + how far the run was from the player ahead (mini leaderboard) */
function overNudgeHTML(): string {
  const st = miniLbState();
  const my = game.wave;
  let line: string;
  if (st.online) {
    if (st.ahead) line = tf('overNudge', { who: esc(shortNick(st.ahead.nickname)), w: st.ahead.wave, k: st.ahead.wave - my });
    else if (st.cut) line = tf('overNudge', { who: 'Top 20', w: st.cut, k: st.cut - my + 1 });
    else line = t('overNudgeTop');
  } else line = st.best > 0 && my <= st.best ? tf('overNudgeBest', { w: st.best, k: st.best - my }) : t('overNudgeNew');
  return `<div class="overnudge"><span class="gem"><i class="ic ic-gem"></i>+${S.shardsAwarded}</span><span>${line}</span></div>`;
}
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
  // v1.4: "post to ranking" at a revivable game over ends the run there (a revive would raise the wave
  // after a row that can never be updated), so the revive offer goes away with it
  const canRevive = canContinue();
  if (!canRevive && S.lb === 'none') S.lb = 'ask';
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
  // v1.8: the first continue of a run is free (no ad, one big button); the 2nd is an ad or a few shards
  const reviveRow = !canRevive ? '' : game.revivesUsed === 0
    ? `<div class="btnrow"><button class="btn gold freecont" data-a="revfree">▶ ${t('freeContinue')}<span class="sub">${t('freeContinueSub')} · ${t('reviveDesc')}</span></button></div>`
    : adsShowable()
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
    ${overNudgeHTML()}
    ${bpHTML}
    ${goalBadgeHTML()}
    <div id="lbBox" class="lbbox">${lbBoxHTML(canRevive)}</div>
    ${missionsHTML()}
    ${unlockHTML}${dailyHTML}
    ${reviveRow}
    ${dblBtn}
    ${dailyCard}
    <div class="btnrow"><button class="btn${growReady() && firstUpgrade() ? ' shine' : ''}" data-a="upg"><i class="ic ic-up"></i>${t('upgrades')}</button>
    <button class="btn" data-a="bp">📘 ${t('blueprints')}</button>
    <button class="btn" data-a="maps"><i class="ic ic-map"></i>${t('maps')}</button>
    ${questBtnHTML()}
    <button class="btn gold" data-a="again"><i class="ic ic-play"></i>${t('playAgain')}</button></div>`, (sh) => {
    bindLbBox(sh);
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
    sh.querySelector<HTMLElement>('[data-a=quests]')!.onclick = () => { click(); showQuests(showGameOver); };
    sh.querySelector<HTMLElement>('[data-a=daily]')!.onclick = () => { click(); closeModal(); midgame(() => newRun(false, { daily: true })); };
    sh.querySelector<HTMLElement>('[data-a=upg]')!.onclick = () => { click(); showUpgrades(showGameOver); };
    sh.querySelector<HTMLElement>('[data-a=maps]')!.onclick = () => { click(); showMaps(showGameOver, false); };
    sh.querySelector<HTMLElement>('[data-a=again]')!.onclick = () => { click(); closeModal(); const d = S.daily; midgame(() => newRun(false, d ? { daily: true } : { map: S.runMap })); };
  });
  tickGoalBadge();
  // the Top 10 cut for this run's map / the daily, fetched in the background (never awaited by the sheet)
  const mode = curMode();
  if (LB.online && mode && !LB.cached(mode)) LB.fetchTop({ mode }).then(() => refreshLbBox()).catch(() => { });
  // desktop: the nickname field is ready to type
  if (FINE.matches) { const inp = $('sheet').querySelector<HTMLInputElement>('#lbNick'); if (inp && !inp.value) inp.focus({ preventScroll: true }); }
}

// ------------------------------------------------------------------ v1.4 D1 goal badge
/** the closest thing shards buy: the cheapest upgrade (or blueprint level with its cards in hand) */
function nextShardGoal(): { name: string; need: number } | null {
  let best: { name: string; need: number; cost: number } | null = null;
  for (const u of UPGRADES) {
    const lvl = save.upg[u.id] || 0;
    if (lvl >= u.max) continue;
    const cost = upgCost(u, lvl);
    const name = t('upg' + u.id[0].toUpperCase() + u.id.slice(1));
    if (!best || cost < best.cost) best = { name, need: Math.max(0, cost - save.shards), cost };
  }
  for (const c of BLUEPRINTS) {
    const b = save.blueprints[c];
    if (!b || b.lv >= BP_MAX || b.cards < BP_CARDS[b.lv - 1]) continue;
    const cost = bpShardCost(b.lv);
    if (!best || cost < best.cost) best = { name: `📘 ${t('n_' + c)} Lv.${b.lv + 1}`, need: Math.max(0, cost - save.shards), cost };
  }
  return best ? { name: best.name, need: best.need } : null;
}
function untilMidnight(): string {
  const now = new Date(), m = new Date(now); m.setHours(24, 0, 0, 0);
  const s = Math.max(0, Math.floor((m.getTime() - now.getTime()) / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
/** one line: the next shard goal and the Daily Challenge reset countdown */
function goalBadgeHTML(): string {
  const g = nextShardGoal();
  const goal = !g ? t('goalAllMax') : g.need <= 0 ? tf('goalUpgReady', { name: g.name }) : tf('goalUpg', { name: g.name, n: `💎${g.need}` });
  return `<div class="goalbadge" id="goalBadge"><span class="g1">🎯 ${goal}</span><span class="g2">📅 <span id="dailyReset">${tf('dailyResets', { t: untilMidnight() })}</span></span></div>`;
}
let goalTimer = 0;
function tickGoalBadge() {
  clearInterval(goalTimer);
  goalTimer = window.setInterval(() => {
    const el = document.getElementById('dailyReset'), qr = document.getElementById('questReset');
    if ((!el && !qr) || $('modal').classList.contains('hidden')) { clearInterval(goalTimer); return; }
    if (el) el.textContent = tf('dailyResets', { t: untilMidnight() });
    if (qr) qr.textContent = tf('questsReset', { t: untilUtcMidnight() });
  }, 1000);
}

// ------------------------------------------------------------------ v1.4 optional online ranking
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
function curMode(): LbMode | null { return game ? modeFor(S.daily, game.map.id) : null; }
function modeLabel(m: string): string {
  if (m === 'daily') return t('dailyShort');
  if (m.startsWith('map:')) return t('map_' + m.slice(4));
  return t('lbModeAll');
}
function localBest(mode: LbMode | null): number {
  if (!mode) return save.best;
  if (mode === 'daily') return save.daily.date === dateKey() ? save.daily.best : 0;
  return save.maps[mode.slice(4)]?.best || 0;
}
/** the ranking block of the game-over sheet: post form (final game over only), status line, Top 10 cut */
function lbBoxHTML(canRevive: boolean): string {
  const mode = curMode();
  const view = `<button class="btn small" data-a="lbview">🏆 ${t('lbTitle')}</button>`;
  if (!LB.online) return `<div class="lbline"><span class="note">${tf('lbOffline', { n: localBest(mode) })}</span>${view}</div>`;
  const rows = mode ? LB.cached(mode) : null;
  const cut = rows ? (rows.length >= 10 ? tf('lbTop10', { n: rows[9].wave }) : t('lbTop10Open')) : '';
  const cutHTML = cut ? `<span class="note lbcut">${cut}</span>` : '';
  if (canRevive) {
    // a revive is still on the table: no form yet (the row would be written before the run really ends)
    const post = mode && game.wave >= 1 ? `<button class="btn small" data-a="lbforfeit">${t('lbPostNow')}</button>` : '';
    return `<div class="lbline">${cutHTML}${view}${post}</div>`;
  }
  if (S.lb === 'ask' && mode && game.wave >= 1) {
    const draft = S.lbDraft || loadNick();
    return `<div class="lbform">
      <div class="lbq">🏆 ${tf('lbAsk', { n: game.wave })}${cut ? ` <span class="note">· ${cut}</span>` : ''}</div>
      <div class="lbrow"><input id="lbNick" type="text" maxlength="${NICK_MAX}" placeholder="${esc(t('lbNickPh'))}" value="${esc(draft)}" autocomplete="off" spellcheck="false" enterkeyhint="send" aria-label="${esc(t('lbNick'))}">
      <button class="btn gold" data-a="lbpost" ${cleanNickname(draft) ? '' : 'disabled'}>${t('lbSubmit')}</button>
      <button class="btn" data-a="lbskip">${t('lbSkip')}</button></div>
      <div class="note lbnotice">${t('lbNotice')}</div></div>`;
  }
  const msg = S.lb === 'sending' ? t('lbSending') : S.lb === 'sent' ? '✓ ' + t('lbSent') : S.lb === 'failed' ? t('lbFail') : '';
  return `<div class="lbline">${msg ? `<span class="note lbmsg">${msg}</span>` : cutHTML}${view}</div>`;
}
function refreshLbBox() {
  const box = document.getElementById('lbBox');
  if (!box || S.mode !== 'over') return;
  const inp = box.querySelector<HTMLInputElement>('#lbNick');
  const hadFocus = !!inp && document.activeElement === inp;
  box.innerHTML = lbBoxHTML(canContinue());
  bindLbBox(box);
  if (hadFocus) box.querySelector<HTMLInputElement>('#lbNick')?.focus({ preventScroll: true });
}
function bindLbBox(root: HTMLElement) {
  const view = root.querySelector<HTMLElement>('[data-a=lbview]');
  if (view) view.onclick = () => { click(); showLeaderboard(showGameOver, curMode()); };
  const forfeit = root.querySelector<HTMLElement>('[data-a=lbforfeit]');
  if (forfeit) forfeit.onclick = () => { click(); S.reviveForfeit = true; showGameOver(); };
  const inp = root.querySelector<HTMLInputElement>('#lbNick');
  const post = root.querySelector<HTMLButtonElement>('[data-a=lbpost]');
  if (inp && post) {
    inp.addEventListener('input', () => { S.lbDraft = inp.value; post.disabled = !cleanNickname(inp.value); });
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !post.disabled) { e.preventDefault(); post.click(); } });
    post.onclick = () => { click(); submitRun(inp.value); };
  }
  const skip = root.querySelector<HTMLElement>('[data-a=lbskip]');
  if (skip) skip.onclick = () => { click(); if (S.lb === 'ask') S.lb = 'skipped'; refreshLbBox(); };
}
/** the one INSERT of a run; anything but 'ask' means it was posted, skipped or is in flight */
async function submitRun(raw: string) {
  const nick = cleanNickname(raw);
  const mode = curMode();
  if (S.lb !== 'ask' || !nick || !mode || game.wave < 1) return;
  S.lb = 'sending';
  storeNick(nick); S.lbDraft = nick;
  const wave = game.wave;
  refreshLbBox();
  const r = await LB.submitScore({ mode, nickname: nick, wave });
  S.lb = r.ok ? 'sent' : 'failed';
  if (r.ok) { S.lbMine = { nickname: nick, wave, mode }; toast(t('lbSent')); AUDIO.play('card'); LB.fetchTop({ mode, fresh: true }).then(() => refreshLbBox()).catch(() => { }); }
  refreshLbBox();
}
/** Top 20 sheet: mode tabs, rank · nickname · wave · mode badge, the local best; requests run in the background */
function showLeaderboard(back: () => void, mode: LbMode | null) {
  const tabs = [null, ...LB_MODES].map(m => `<button class="lbtab${m === mode ? ' on' : ''}" data-m="${m || ''}">${modeLabel(m || '')}</button>`).join('');
  openModal(`<h2>🏆 ${t('lbTitle')}</h2>
    <div class="lbtabs">${tabs}</div>
    <div class="lbbest note">${t('lbMyBest')}: <b>${t('wave')} ${localBest(mode)}</b>${mode ? ` · ${modeLabel(mode)}` : ''}</div>
    <div id="lbList" class="lblist"><div class="note center">${LB.online ? t('lbLoading') : tf('lbOffline', { n: localBest(mode) })}</div></div>
    <div class="btnrow">${LB.online ? `<button class="btn" data-a="lbref">↻ ${t('lbRefresh')}</button>` : ''}<button class="btn" data-a="back">${t('back')}</button></div>`, (sh) => {
    sh.querySelectorAll<HTMLElement>('[data-m]').forEach(b => b.onclick = () => { click(); showLeaderboard(back, (b.dataset.m || null) as LbMode | null); });
    sh.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { click(); back(); };
    const ref = sh.querySelector<HTMLElement>('[data-a=lbref]');
    if (ref) ref.onclick = () => { click(); loadList(true); };
  });
  const loadList = (fresh: boolean) => {
    if (!LB.online) return;
    const list = document.getElementById('lbList');
    if (list && fresh) list.innerHTML = `<div class="note center">${t('lbLoading')}</div>`;
    LB.fetchTop({ mode, fresh }).then(r => {
      const el = document.getElementById('lbList');
      if (!el) return; // the sheet was closed or replaced meanwhile
      el.innerHTML = r.ok ? lbRowsHTML(r.rows, mode) : `<div class="note center">${tf('lbOffline', { n: localBest(mode) })}</div>`;
    }).catch(() => { });
  };
  loadList(false);
}
function lbRowsHTML(rows: LbRow[], mode: LbMode | null): string {
  if (!rows.length) return `<div class="note center">${t('lbEmpty')}</div>`;
  let meDone = false;
  return `<div class="lbcols">${rows.map((r, i) => {
    const me = !meDone && !!S.lbMine && r.nickname === S.lbMine.nickname && r.wave === S.lbMine.wave && (!r.mode || r.mode === S.lbMine.mode);
    if (me) meDone = true;
    return `<div class="lbr${i < 3 ? ' top' + (i + 1) : ''}${me ? ' me' : ''}"><span class="rk">${i + 1}</span><span class="nk">${esc(r.nickname)}${me ? ` <span class="you">${t('lbYou')}</span>` : ''}</span>${!mode && r.mode ? `<span class="md">${esc(modeLabel(r.mode))}</span>` : ''}<span class="wv">${t('wave')} ${r.wave}</span></div>`;
  }).join('')}</div>`;
}
function doRevive() {
  if (!game.revive()) return;
  // shards already granted for this run stay granted; later earnings add the difference only
  closeModal();
  S.mode = 'play'; refreshGameplay(); AUDIO.play('revive'); updateHUD(true);
  // v1.8 counterattack: 4 s of +60% attack speed, announced
  R.banner(t('counter'), '#7fe9ff', 0.6, 1.6, '#2a8cff');
  setTimeout(() => AUDIO.play('counter'), 250);
}

// ------------------------------------------------------------------ v1.3.1 intro sheet (first 60 s + D1 hook)
let introOpen = false;
let introTimer = 0;
let introPrepPaused = false;
let afterIntro: (() => void) | null = null;
function flushAfterIntro() { const cb = afterIntro; afterIntro = null; cb?.(); maybeShowCoach(); }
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
/**
 * v1.7: a toast that waits for the stack to be empty (and for no sheet to be open), so one-time nudges never pile on
 * top of the toasts already showing. Checked every 300 ms, given up after 12 s.
 */
function queueToast(msg: string, ms = 2700, then?: () => void, waited = 0) {
  const busy = $('toast').children.length > 0 || document.body.classList.contains('modal-open') || S.mode !== 'play';
  if (busy && waited < 12000) { setTimeout(() => queueToast(msg, ms, then, waited + 300), 300); return; }
  if (busy) return;
  toast(msg, ms);
  then?.();
}

/**
 * v1.7 first-minute loop: on the first run, once the tutorial fusion is done and kills have paid out, the Summon
 * button pulses whenever a summon is affordable and nothing can be merged, until the player buys a second upgrade
 * with earned gold (waves 1-2 only). The first time it lights up, one toast says why.
 */
function goldLoopCue(): boolean {
  if (!S.coachLoop || S.tut !== 0 || game.wave > 2 || game.stats.kills === 0 || !game.canSummon()) return false;
  if (!save.hints.goldLoop) { save.hints.goldLoop = true; writeSave(); queueToast(t('goldLoop'), 3000); }
  return true;
}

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
  // v1.6.1: the next frame is booked first, so one bad draw can never freeze the game
  requestAnimationFrame(frame);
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
  if (S.tut === 1 && running && tutFusionPair()) S.tut = 4; // v1.5: a bought / summoned Yellow skips to the fusion
  if (S.tut === 1 && running && !introOpen) {
    const m = game.hasMergeAvailable();
    vs.finger = m ? { a: m[0], b: m[1] } : null;
    if (!m) S.tut = 2;
  } else vs.finger = null;
  if (S.tut === 4 && running) {
    const p = tutFusionPair();
    if (p) vs.finger = { a: p[0], b: p[1] }; else endTutorial();
  }
  // v1.8 drag guide in waves 1-4: after 6 s without a merge, a dotted arrow shows a merge that is ready
  if (S.tut === 0 && running && game.wave <= 4 && !vs.drag && vs.selected < 0) {
    S.idleT += dt; S.guideT -= dt;
    if (S.idleT > 6 && S.guideT <= 0) { S.guideT = 0.5; const m = game.hasMergeAvailable(); vs.guide = m ? { a: m[0], b: m[1] } : null; }
  } else if (vs.guide && (game.wave > 4 || vs.drag || S.tut !== 0)) vs.guide = null;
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
}
function handleEvent(ev: Ev) {
  R.consume(ev, game);
  switch (ev.t) {
    case 'shoot': {
      const m: Partial<Record<Col, Parameters<typeof AUDIO.play>[0]>> = { R: 'fire', B: 'beam', Y: 'zap', O: 'zap', G: 'pool', P: 'void', K: 'execute', Z: 'zap', Q: 'void', U: 'beam', T: 'void', N: 'fire' };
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
      S.idleT = 0; vs.guide = null;
      AUDIO.play(ev.kind === 'prism' ? 'prism' : ev.kind === 'fusion' ? 'fusion' : 'merge', ev.tier);
      // v1.8 roulette: the reel ticks while it spins (faster at first, slowing down with it)
      if (ev.spin) for (let i = 0; i < 9; i++) setTimeout(() => AUDIO.play('tick', i), 1000 * 1.25 * (1 - Math.pow(1 - (i + 1) / 10, 1 / 3)));
      // v1.3.1 first 60 s: the first color fusion is the moment the game clicks — keep the note 5 s
      if (ev.kind === 'fusion' && !save.hints.autofight) {
        save.hints.autofight = true; writeSave(); toast(t('autoFight'), 5000);
      }
      if (ev.kind === 'fusion' || ev.kind === 'prism') questBump('fuse', 1, 'add');
      break;
    case 'core': if (ev.guarded) toast(t('coreGuard'), 3200); else AUDIO.play('core'); break;
    case 'bossspawn': {
      AUDIO.play('boss'); AUDIO.intense = true;
      const b = game.enemies.find(e => e.boss && e.alive);
      toast(b ? t('bi_' + b.kind) : t('bossWave'));
      break;
    }
    case 'bosskill': {
      AUDIO.play('slain'); SDK.happytime(); AUDIO.intense = game.bossAlive;
      // v1.3 boss blueprint chest
      const n = Math.min(6, 2 + Math.floor(game.wave / 5));
      grantBlueprints(n);
      setTimeout(() => toast(`📘 ${tf('bpChest', { n })}`), 600);
      break;
    }
    case 'lucky': break; // v1.8: the fanfare plays when the roulette lands (onRouletteLand)
    case 'jackpot': break;
    case 'mcombo': {
      // v1.8 merge combo: 🔥 MERGE xN! over the tile, a rising note, +15% attack speed for 3 s
      const [x, y] = cellCenter(ev.idx);
      const ctext = ev.n >= 3 ? tf('mergeCombo2', { p: ev.n - 1, n: ev.n }) : tf('mergeCombo', { n: ev.n });
      R.txts = R.txts.filter(x2 => !x2.s.startsWith('🔥')); // the new step replaces the last popup
      R.text(x, y - 1.0, ctext, ev.n >= 4 ? '#ff5a3c' : '#ffb347', 0.46 + Math.min(0.2, 0.04 * ev.n), 1.2, '#ff4b1a');
      AUDIO.play('combo', ev.n);
      break;
    }
    case 'newcol':
      // v1.8 first secondary / prism of each color this run: ✨ NEW! [color] banner over the light pillar
      R.banner(tf('newCol', { n: t('n_' + ev.col) }), ev.col === 'K' ? '#d4b0ff' : ev.col === 'W' ? '#ffffff' : HEX[ev.col], 0.7, 1.4, '#ffffff');
      AUDIO.play('newcol');
      break;
    case 'unlock': AUDIO.play('unlock'); break;
    case 'mint': AUDIO.play('coin'); break;
    case 'reroll': AUDIO.play('reroll'); break;
    case 'buy': AUDIO.play('summon'); break;
    case 'wave':
      AUDIO.play('wave');
      if (ev.boss) R.banner(t('bossWave'), '#ff7aa0', 0.9, 1.6); else R.banner(`${t('wave')} ${ev.n}`, '#ffffff', 0.8, 1.2);
      // one-time color-affinity lesson on the first crested wave
      if (game.waveAff && !save.hints.aff) { save.hints.aff = true; writeSave(); hintToast(game.waveAff); }
      questBump('wave', ev.n, 'max');
      break;
    case 'bossphase': AUDIO.play(ev.kind === 'shift' ? 'prism' : 'boss'); break;
    case 'shieldbreak': AUDIO.play('boom'); break;
    case 'waveclear':
      AUDIO.play('coin'); R.text(3.5, 5.0, `+${ev.bonus}`, '#ffd84a', 0.6, 1.0);
      // v1.3.1: wave 3 cleared = the tutorial waves are over, tell them they are set up for the long run
      if (ev.n === 3) toast(t('readyToast'), 3200);
      // v1.7: wave 1 cleared, still at 1x: one light nudge toward 2x speed (the 2x boost in the break bar, or the
      // speed button when 2x is already owned). Queued so it never stacks on other toasts.
      if (ev.n === 1 && !save.hints.speed2x && (speeds()[S.speedIdx] || 1) < 2) {
        save.hints.speed2x = true; writeSave();
        queueToast(t('speedNudge'), 3200, () => {
          const tgt = !$('adBoost').classList.contains('hidden') ? $('adBoost') : $('btnSpeed');
          tgt.classList.add('pulse'); setTimeout(() => tgt.classList.remove('pulse'), 5000);
        });
      }
      // v1.6: after the first wave, point once at the other maps and the Daily Challenge (mode badge)
      if (ev.n === 1 && !save.hints.modes && S.tut === 0) {
        save.hints.modes = true; writeSave();
        setTimeout(() => queueToast(t('modesHint'), 4200, () => { $('btnMode').classList.add('pulse'); setTimeout(() => $('btnMode').classList.remove('pulse'), 6000); }), 1200);
      }
      // v1.5 retention hook: wave 5 cleared = the first boss is down, show what the next stretch is worth
      if (ev.n === 5) showRunBadge();
      mlbFetch();
      if (game.pendingSkill) setTimeout(startSkillFlow, 900);
      if (game.prepPaused && !S.prepHinted) { S.prepHinted = true; toast(t('prep')); }
      break;
    case 'over': onGameOver(); break;
    case 'gold': AUDIO.play('coin'); break;
    case 'earlycall': AUDIO.play('coin'); R.text(3.5, 5.6, `+${ev.v}G`, '#ffd84a', 0.55, 1.0); break;
    case 'timeout':
      // v1.6: the 60 s wave clock ran out — the next wave is on its way with the old foes still out
      AUDIO.play('boss');
      R.banner(t('timeUp'), '#ffb347', 0.75, 1.3);
      if (!save.hints.timeout) { save.hints.timeout = true; writeSave(); toast(t('timeUpHint'), 4200); }
      break;
  }
}

/** v1.8 a merge roulette landed: hit stop + fanfare (★+1), jackpot (hidden tower) or a plain chime */
function onRouletteLand(r: Roulette) {
  if (r.spin === 'star') {
    game.hitStop = Math.max(game.hitStop, 0.15);
    AUDIO.play('fanfare');
  } else if (r.spin === 'hidden') {
    game.hitStop = Math.max(game.hitStop, 0.2);
    AUDIO.play('jackpot');
    R.banner(tf('jackpot', { n: t('n_' + r.col) }), HEX[r.col], 0.8, 1.6, '#ffffff');
  } else AUDIO.play('merge', r.tier);
}

// ------------------------------------------------------------------ v1.5 desktop click coach
/**
 * Desktop first 15 s: one 3 s card over the top of the board — "click a tower -> click an empty tile" —
 * before the first wave, once per save (save.hints.clickCoach). The first wave waits at least 3.2 s
 * for it; any click or key closes it. It sits inside the board, so it never meets the key hint bar.
 */
let coachOpen = false, coachTimer = 0;
function maybeShowCoach() {
  if (coachOpen || !game || save.hints.clickCoach || !clickPlaceOn() || introOpen) return;
  if (S.mode !== 'play' || game.wave !== 0 || game.phase !== 'break') return;
  save.hints.clickCoach = true; writeSave();
  const el = $('coach');
  el.innerHTML = `<b>🖱 ${t('coach1')}</b><span>${t('coach2')}</span>`;
  el.classList.remove('hidden');
  coachOpen = true;
  placeCoach();
  if (!game.prepPaused) game.phaseT = Math.max(game.phaseT, 3.2);
  clearTimeout(coachTimer);
  coachTimer = window.setTimeout(hideCoach, 3000);
}
function placeCoach() {
  if (!coachOpen) return;
  const el = $('coach'), bw = R.cs * WORLD_W;
  Object.assign(el.style, { left: (R.bx + bw / 2) + 'px', top: (R.by + R.cs * 0.12) + 'px', maxWidth: Math.round(bw * 0.92) + 'px' });
}
function hideCoach() {
  if (!coachOpen) return;
  coachOpen = false; clearTimeout(coachTimer);
  $('coach').classList.add('hidden');
}

// ------------------------------------------------------------------ v1.5 wave-5 badge
/** one line after wave 5 is cleared: waves to the next boss + shards to the cheapest upgrade (goal badge logic) */
function runBadgeText(): string {
  let bw = game.wave + 1;
  while (bw % 5) bw++;
  const b = bw - game.wave;
  const g = nextShardGoal();
  return '🎯 ' + (!g ? tf('w5BadgeMax', { b }) : g.need <= 0 ? tf('w5BadgeReady', { b }) : tf('w5Badge', { b, n: `💎${g.need}` }));
}
function showRunBadge() {
  if (!game) return;
  document.getElementById('runBadge')?.remove();
  const el = document.createElement('div');
  el.className = 'toast runbadge'; el.id = 'runBadge';
  el.textContent = runBadgeText();
  $('toast').appendChild(el);
  setTimeout(() => el.remove(), 6000);
}

// ------------------------------------------------------------------ v1.5 daily quests + 3-day streak
/** core-loop quests only; a new set every UTC midnight */
const QUESTS = [
  { id: 'daily', n: 1, reward: 15 },
  { id: 'fuse', n: 3, reward: 15 },
  { id: 'wave', n: 5, reward: 20 },
] as const;
type QuestId = typeof QUESTS[number]['id'];
const STREAK_BONUS = 50;
function utcDay(offsetDays = 0) { return new Date(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10); }
function dayDiff(a: string, b: string) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
function untilUtcMidnight(): string {
  const now = Date.now(), m = new Date(now); m.setUTCHours(24, 0, 0, 0);
  const s = Math.max(0, Math.floor((m.getTime() - now) / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
/**
 * New UTC day: fresh quests. The streak survives one missed day by spending the restore ticket
 * (automatically, with a friendly toast); with no ticket, or after a longer gap, it quietly starts over.
 */
function questRoll(): boolean {
  const q = save.quests, today = utcDay();
  if (q.day === today) return false;
  if (q.streak > 0 && q.lastFull) {
    const gap = dayDiff(q.lastFull, today);
    if (gap === 2 && q.tickets > 0) { q.tickets--; q.lastFull = utcDay(-1); setTimeout(() => toast(t('ticketUsed'), 3200), 900); }
    else if (gap >= 2) q.streak = 0;
  }
  q.day = today; q.prog = { daily: 0, fuse: 0, wave: 0 }; q.claimed = [];
  writeSave();
  return true;
}
function questBump(id: QuestId, v: number, how: 'add' | 'max') {
  questRoll();
  const p = save.quests.prog, before = p[id];
  p[id] = how === 'add' ? p[id] + v : Math.max(p[id], v);
  if (p[id] !== before) { writeSave(); checkQuests(); }
}
/** a Daily Challenge run that got going counts once it ends (game over or leaving it) */
function dailyRunQuest() {
  if (S.daily && game.wave >= 1) questBump('daily', 1, 'max');
  // v1.5.1 holiday: any run that reached wave 1 counts as today's holiday day
  if (game.wave >= 1) holidayCredit();
}
/** pays finished quests at once; all three done = a streak day (every 3rd day: bonus + ticket refill) */
function checkQuests() {
  const q = save.quests;
  let changed = false;
  for (const d of QUESTS) {
    if (q.claimed.includes(d.id) || q.prog[d.id] < d.n) continue;
    q.claimed.push(d.id);
    save.shards += d.reward; save.totalShards += d.reward;
    changed = true;
    toast(`✓ ${t('questDone')} · ${t('q_' + d.id)} · +${d.reward}💎`);
    AUDIO.play('card');
  }
  if (changed && QUESTS.every(d => q.claimed.includes(d.id)) && q.lastFull !== q.day) {
    q.streak = q.lastFull && dayDiff(q.lastFull, q.day) === 1 ? q.streak + 1 : 1;
    q.lastFull = q.day;
    holidayCredit();
    if (q.streak % 3 === 0) {
      save.shards += STREAK_BONUS; save.totalShards += STREAK_BONUS; q.tickets = 1;
      setTimeout(() => toast(tf('streakBonus', { n: STREAK_BONUS }), 3600), 900);
    } else setTimeout(() => toast(`🔥 ${tf('streakDays', { n: q.streak })} · ${t('allDoneToday')}`, 3200), 900);
  }
  if (changed) writeSave();
}
function questsDone() { return QUESTS.filter(d => save.quests.claimed.includes(d.id)).length; }
function questBtnHTML() {
  questRoll();
  const q = save.quests;
  return `<button class="btn questbtn" data-a="quests">📋 ${tf('questBtn', { d: questsDone() })} · 🔥${q.streak}${holidayOn() ? ` · 🎄${holidayCount()}/5` : ''}</button>`;
}
/** streak days inside the current 3-day cycle (0..3) */
function streakCycle(): number {
  const q = save.quests;
  if (!q.streak) return 0;
  const r = q.streak % 3;
  return r ? r : q.lastFull === q.day ? 3 : 0;
}
function showQuests(back: () => void) {
  questRoll();
  const q = save.quests;
  const rows = QUESTS.map(d => {
    const v = Math.min(d.n, q.prog[d.id]), done = q.claimed.includes(d.id);
    return `<div class="mission quest${done ? ' done' : ''}" data-q="${d.id}"><span class="mt">${done ? '✓ ' : ''}${t('q_' + d.id)} <span class="note">${v}/${d.n}</span></span><span class="mr"><i class="ic ic-gem"></i>${d.reward}</span><div class="bar"><i style="width:${Math.round(100 * v / d.n)}%"></i></div></div>`;
  }).join('');
  const cyc = streakCycle();
  const pips = [0, 1, 2].map(i => `<span class="sp${i < cyc ? ' on' : ''}">🔥</span>`).join('');
  openModal(`<h2>📋 ${t('questsTitle')}</h2>
    <div class="note center" id="questReset">${tf('questsReset', { t: untilUtcMidnight() })}</div>
    <div class="missions quests">${rows}</div>
    <div class="streakbox" id="streakBox"><div class="sthead"><b>${t('streakTitle')}</b><span class="pips">${pips}</span><span class="note">${tf('streakDays', { n: q.streak })}</span></div>
      <div class="note">${tf('streakDesc', { n: STREAK_BONUS })}</div>
      <div class="note">${tf('ticketLine', { n: q.tickets })}</div></div>
    ${holidayBoxHTML()}
    <div class="btnrow"><button class="btn gold" data-a="qrank">🏆 ${t('todayRanking')}</button><button class="btn" data-a="back">${t('back')}</button></div>`, (sh) => {
    sh.querySelector<HTMLElement>('[data-a=qrank]')!.onclick = () => { click(); showLeaderboard(() => showQuests(back), 'daily'); };
    sh.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { click(); back(); };
  });
  tickGoalBadge();
}

// ------------------------------------------------------------------ v1.5.1 holiday event (Dec 20 - Jan 5, UTC)
/** every year, UTC: 12-20 .. 12-31 and 01-01 .. 01-05 */
function holidayInSeason(now = Date.now()): boolean {
  const md = new Date(now).toISOString().slice(5, 10);
  return (md >= '12-20' && md <= '12-31') || (md >= '01-01' && md <= '01-05');
}
/** ?holiday=1 forces the event on, ?holiday=0 off (QA); otherwise the UTC calendar decides */
function holidayOn(now = Date.now()): boolean {
  const o = qs.get('holiday');
  if (o === '1') return true;
  if (o === '0') return false;
  return holidayInSeason(now);
}
/** the event year a day belongs to (Dec 20 2026 .. Jan 5 2027 -> 2026) */
function holidaySeason(day: string): number { const y = Number(day.slice(0, 4)); return day.slice(5) <= '01-05' ? y - 1 : y; }
/** holiday days of the current event only (days from an earlier year's event no longer count) */
function holidayDays(): string[] {
  const cur = holidaySeason(utcDay());
  return save.holiday.days.filter(d => holidaySeason(d) === cur);
}
function holidayCount() { return Math.min(5, holidayDays().length); }
/** the visual skin: during the event (or once the frame is won) and only while the setting is on */
function applyHolidaySkin() {
  if (!R) return;
  const on = save.settings.holidaySkin !== false;
  const winter = on && holidayOn();
  const frame = on && save.holiday.claimed;
  if (R.winter !== winter || R.holidayFrame !== frame) { R.winter = winter; R.holidayFrame = frame; R.bg = null; }
}
/**
 * Credits today (UTC) once while the event runs; the 5th day pays +100 shards and unlocks the frame,
 * once ever (claimed). Independent of the skin setting.
 */
function holidayCredit(): boolean {
  if (!holidayOn()) return false;
  const today = utcDay();
  const h = save.holiday;
  if (h.days.includes(today)) return false;
  const cur = holidaySeason(today);
  h.days = [...h.days.filter(d => holidaySeason(d) === cur), today].sort();
  const n = holidayCount();
  if (n >= 5 && !h.claimed) {
    h.claimed = true;
    save.shards += 100; save.totalShards += 100;
    setTimeout(() => toast(`🎄 ${t('holidayDone')}`, 3800), 1200);
    AUDIO.play('card');
    applyHolidaySkin();
  } else setTimeout(() => toast(tf('holidayDay', { n })), 1200);
  writeSave();
  return true;
}
function holidayBoxHTML(): string {
  if (!holidayOn()) return '';
  const n = holidayCount();
  const dots = [0, 1, 2, 3, 4].map(i => `<span class="hd${i < n ? ' on' : ''}"></span>`).join('');
  return `<div class="holidaybox" id="holidayBox"><div class="sthead"><b>🎄 ${t('holidayTitle')}</b><span class="hdots">${dots}</span><span class="note">${tf('holidayDays', { n })}</span></div>
    <div class="note">${t('holidayDesc')}</div>
    <div class="note">${save.holiday.claimed ? t('holidayClaimed') : t('holidayReward')}</div></div>`;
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
    get LB() { return LB; }, showLeaderboard: (m: LbMode | null = null) => showLeaderboard(() => closeModal(), m),
    showGameOver, keyHintsOn, clickPlaceOn, world: { W: WORLD_W, H: WORLD_H },
    questRoll, questBump, checkQuests, utcDay, showQuests: () => showQuests(() => closeModal()), showRunBadge, maybeShowCoach,
    get coachOpen() { return coachOpen; },
    get holiday() { return { on: holidayOn(), days: holidayDays(), allDays: [...save.holiday.days], claimed: save.holiday.claimed, skin: R.winter, frame: R.holidayFrame, snow: R.snowCount }; },
    holidayInSeason, holidayCredit, applyHolidaySkin,
    // v1.6
    // v1.8
    miniLbState, updateMiniLb, setRecipes, mlbFetch, reviveCost, canContinue, overNudgeHTML, onRouletteLand,
    data: { ENEMY, HIDDEN, cellCenter }, deckCols, openPause, showHidden: () => showHidden(() => closeModal()), growReady, showUpgrades: () => showUpgrades(() => closeModal()), confirmGiveUp: () => confirmGiveUp(() => closeModal()),
  };
}

// ------------------------------------------------------------------ maps, daily challenge, missions
/** abandon the current run: keep its shards, missions and best wave */
function leaveRun() { checkMissions(); dailyRunQuest(); endRunAwardShards(); recordRunBest(); writeSave(); }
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
    // v1.8: the shard reward pops over the board too
    if (R && S.mode === 'play') { R.text(WORLD_W / 2, 2.6, `💎 +${done.reward}`, '#7fe9ff', 0.75, 1.8, '#2a8cff'); R.burst(WORLD_W / 2, 2.8, '#7fe9ff', 26, 3.4); R.ring(WORLD_W / 2, 2.8, 2.4, '#7fe9ff', false, 0.6, 0.14); }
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
function showMaps(back: () => void, midRun: boolean | 'gaveup') {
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
  const self = () => showMaps(back, midRun);
  openModal(`<h2>${midRun === 'gaveup' ? t('pickMode') : t('maps')}</h2>${deckRowHTML()}${dailyCard}${cards}<button class="btn wide" data-a="back">${t('back')}</button>`, (sh) => {
    const start = (opts: { map?: string; daily?: boolean }) => {
      click();
      if (midRun === true) { leaveRun(); newRun(false, opts); }
      else { closeModal(); midgame(() => newRun(false, opts)); }
    };
    bindDeckRow(sh, self);
    sh.querySelectorAll<HTMLElement>('[data-map]').forEach(b => b.onclick = () => start({ map: b.dataset.map }));
    sh.querySelector<HTMLElement>('[data-daily]')!.onclick = () => start({ daily: true });
    sh.querySelector<HTMLElement>('[data-a=back]')!.onclick = () => { click(); back(); };
  });
}

// ------------------------------------------------------------------ v1.6 modes, give up, hidden towers
/** pause sheet: the mode being played + chips for the other modes (each one goes through the give-up confirm) */
function modeLineHTML(): string {
  const cur = S.daily ? `📅 ${t('daily')}` : `🗺 ${t('map_' + game.map.id)}`;
  const dailyDone = save.daily.date === dateKey() && save.daily.claimed;
  const others = MAPS.filter(m => isUnlocked(m) && (S.daily || m.id !== game.map.id));
  const locked = MAPS.filter(m => !isUnlocked(m)).length;
  return `<div class="modeline"><div><span class="note">${t('nowPlaying')}</span> <b>${cur}</b></div>
    <div class="modechips">${S.daily ? '' : `<button class="chip daily" data-a="modes">📅 ${t('dailyShort')}${dailyDone ? ' ✓' : ''}</button>`}${others.map(m => `<button class="chip" data-a="modes">🗺 ${t('map_' + m.id)}</button>`).join('')}${locked ? `<span class="chip off">🔒 ${locked}</span>` : ''}</div></div>`;
}
/** "give up and pick a mode/map": settle the shards earned so far, then straight to the map sheet */
function confirmGiveUp(back: () => void) {
  const gain = Math.max(0, game.shardsEarned() - S.shardsAwarded);
  openModal(`<h2>${t('giveUpTitle')}</h2>
    <div class="note">${tf('giveUpDesc', { w: Math.max(1, game.wave) })}</div>
    <div class="gemline"><i class="ic ic-gem"></i><b>+${gain}</b></div>
    <div class="btnrow eq"><button class="btn danger" data-a="y">${t('giveUpYes')}</button><button class="btn" data-a="n">${t('back')}</button></div>`, (sh) => {
    sh.querySelector<HTMLElement>('[data-a=y]')!.onclick = () => { click(); giveUp(); };
    sh.querySelector<HTMLElement>('[data-a=n]')!.onclick = () => { click(); back(); };
  });
}
function giveUp() {
  const before = save.shards;
  leaveRun();
  S.mode = 'over'; refreshGameplay();
  const got = save.shards - before;
  const again = S.daily ? { daily: true } : { map: S.runMap };
  // the back button replays the same mode, so the sheet never leaves them without a run
  showMaps(() => { click(); closeModal(); newRun(false, again); }, 'gaveup');
  if (got > 0) toast(`💎 +${got}`);
}
// ---- hidden towers ----
function hiddenOwned(): Col[] { return HIDDEN.filter(h => save.hidden.owned.includes(h.col)).map(h => h.col); }
/** the 3 hidden towers of the next run: all owned ones when 3 or fewer, else the saved pick (topped up in shop order) */
function deckCols(): Col[] {
  const owned = hiddenOwned();
  if (owned.length <= HIDDEN_DECK) return owned;
  const deck = owned.filter(c => save.hidden.deck.includes(c));
  for (const c of owned) { if (deck.length >= HIDDEN_DECK) break; if (!deck.includes(c)) deck.push(c); }
  return deck.slice(0, HIDDEN_DECK);
}
function hiddenShopHTML(): string {
  const rows = HIDDEN.map(h => {
    const own = save.hidden.owned.includes(h.col);
    return `<div class="upg hid"><img class="hicon" src="${icon(h.col)}" alt=""><div class="nm"><span style="color:${HEX[h.col]}">${t('n_' + h.col)}</span><div class="note">${t('t_' + h.col)}</div></div>
      <button class="btn${own ? '' : ' gold'}" data-h="${h.col}" ${own || save.shards < h.cost ? 'disabled' : ''}>${own ? '✓' : `<i class="ic ic-gem"></i>${h.cost}`}</button></div>`;
  }).join('');
  return `<div class="note">${tf('hiddenDesc', { n: HIDDEN_DECK })}</div><div class="upgrid">${rows}</div>`;
}
function bindHiddenShop(sh: HTMLElement, reopen: () => void) {
  sh.querySelectorAll<HTMLElement>('[data-h]').forEach(b => b.onclick = () => {
    const h = HIDDEN.find(x => x.col === b.dataset.h)!;
    if (save.hidden.owned.includes(h.col) || save.shards < h.cost) return;
    save.shards -= h.cost; save.hidden.owned.push(h.col);
    // a fresh unlock joins the deck while there is room, so it shows up in the very next run
    if (save.hidden.deck.length < HIDDEN_DECK) save.hidden.deck.push(h.col);
    writeSave();
    AUDIO.unlock(); AUDIO.play('prism');
    toast(`✦ ${tf('hiddenGot', { n: t('n_' + h.col) })}`);
    reopen();
  });
}
/** map sheet: the hidden-tower deck for the next run (tap to change); nothing when none is owned */
function deckRowHTML(): string {
  const owned = hiddenOwned();
  if (!owned.length) return '';
  return `<div class="deckrow"><span class="note">✦ ${t('deck')}</span>${deckCols().map(c => `<img class="hicon" src="${icon(c)}" alt="" title="${t('n_' + c)}">`).join('')}
    ${owned.length > HIDDEN_DECK ? `<button class="btn small" data-a="deck">${t('change')}</button>` : ''}<span class="note dnote">${t('deckDaily')}</span></div>`;
}
function bindDeckRow(sh: HTMLElement, back: () => void) {
  const b = sh.querySelector<HTMLElement>('[data-a=deck]');
  if (b) b.onclick = () => { click(); showDeck(back); };
}
function showDeck(back: () => void) {
  const owned = hiddenOwned();
  const pick = deckCols();
  const cards = owned.map(c => `<button class="deckcard${pick.includes(c) ? ' on' : ''}" data-d="${c}"><img src="${icon(c)}" alt=""><b style="color:${HEX[c]}">${t('n_' + c)}</b><span class="note">${t('t_' + c)}</span></button>`).join('');
  openModal(`<h2>✦ ${t('deck')}</h2><div class="note">${tf('deckPick', { n: HIDDEN_DECK })}</div><div class="deckgrid">${cards}</div>
    <div class="note" id="deckN">${pick.length}/${HIDDEN_DECK}</div><button class="btn wide gold" data-a="ok">${t('ok')}</button>`, (sh) => {
    const sel = new Set<string>(pick);
    sh.querySelectorAll<HTMLElement>('[data-d]').forEach(b => b.onclick = () => {
      const c = b.dataset.d!;
      if (sel.has(c)) sel.delete(c);
      else if (sel.size < HIDDEN_DECK) sel.add(c);
      else { AUDIO.play('invalid'); return; }
      click();
      b.classList.toggle('on', sel.has(c));
      $('deckN').textContent = `${sel.size}/${HIDDEN_DECK}`;
    });
    sh.querySelector<HTMLElement>('[data-a=ok]')!.onclick = () => {
      click();
      // fewer than 3 picked: deckCols() tops it up, so a run always gets three
      save.hidden.deck = owned.filter(c => sel.has(c));
      writeSave(); back();
    };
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
    return `<div class="upg bp${b.lv >= 10 ? ' l10' : b.lv >= 5 ? ' l5' : ''}"><img src="${unitIcon(c)}" alt=""><div class="nm">${t('n_' + c)} <span class="lv">Lv.${b.lv}</span> <span class="note">+${Math.round((b.lv - 1) * BP_STEP * 100)}%</span> <span class="note cards">${maxed ? t('max') : `${b.cards}/${need} ${t('bpCards')}`}</span>
      <div class="bar"><i style="width:${pct}%"></i></div></div>
      <button class="btn gold" data-bp="${c}" ${can ? '' : 'disabled'}>${maxed ? t('max') : `${t('bpUp')} <i class="ic ic-gem"></i>${cost}`}</button></div>`;
  }).join('');
  openModal(`${growTabsHTML('bp')}<div class="note">${t('bpDesc')} ${t('nextRun')}</div><div class="bpgrid">${rows}</div>`, (sh) => {
    bindGrowTabs(sh, back);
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
