import { SDK } from './sdk';
import { BLUEPRINTS, BP_MAX, HIDDEN, HIDDEN_DECK } from './data';

// Same key as v1.0 so existing progress (on CrazyGames: SDK.data, synced to the account) is kept;
// the version field drives the migration.
const KEY = 'chromaFrontier.save.v1';

export interface DailyState { date: string; best: number; claimed: boolean; streak: number; last: string }
export interface Blueprint { lv: number; cards: number }
/** v4 (game v1.5): daily quests (UTC day) + a 3-day streak with one restore ticket */
export interface QuestState {
  day: string;                                   // UTC YYYY-MM-DD the progress belongs to
  prog: { daily: number; fuse: number; wave: number };
  claimed: string[];                             // quest ids already paid out today
  streak: number;                                // consecutive UTC days with all 3 quests done
  lastFull: string;                              // last UTC day all 3 were done
  tickets: number;                               // restore tickets (0..1): cover one missed day
}
export const SAVE_VERSION = 4;
export interface SaveData {
  v: 4;
  shards: number;
  upg: Record<string, number>;
  settings: { music: boolean; sfx: boolean; lang: '' | 'en' | 'ko'; autoWave: boolean; holidaySkin: boolean };
  tutorialDone: boolean;
  best: number;
  runs: number;
  totalShards: number;
  // v2
  maps: Record<string, { best: number }>;
  lastMap: string;
  missions: string[];           // completed mission ids
  daily: DailyState;
  hints: Record<string, boolean>;
  // v3 (game v1.3): blueprint cards per tower / support module
  blueprints: Record<string, Blueprint>;
  // v4 (game v1.5): desktop click coach seen + daily quests / streak
  quests: QuestState;
  // v4, optional since game v1.5.1: holiday event days (UTC) + the one-time 5-day reward
  holiday: HolidayState;
  // v4, optional since game v1.6: hidden towers bought with shards + the 3 picked for the next runs
  hidden: HiddenState;
}
export interface HiddenState { owned: string[]; deck: string[] }
export interface HolidayState { days: string[]; claimed: boolean }
export function defaultQuests(): QuestState {
  return { day: '', prog: { daily: 0, fuse: 0, wave: 0 }, claimed: [], streak: 0, lastFull: '', tickets: 1 };
}
function defaultBlueprints(): Record<string, Blueprint> {
  const o: Record<string, Blueprint> = {};
  for (const c of BLUEPRINTS) o[c] = { lv: 1, cards: 0 };
  return o;
}

export function defaultSave(): SaveData {
  return {
    v: 4, shards: 0, upg: {}, settings: { music: true, sfx: true, lang: '', autoWave: true, holidaySkin: true }, tutorialDone: false, best: 0, runs: 0, totalShards: 0,
    maps: {}, lastMap: 'ring', missions: [], daily: { date: '', best: 0, claimed: false, streak: 0, last: '' }, hints: {},
    blueprints: defaultBlueprints(),
    quests: defaultQuests(),
    holiday: { days: [], claimed: false },
    hidden: { owned: [], deck: [] },
  };
}

export let save: SaveData = defaultSave();

const num = (x: unknown, d = 0) => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : d);

/** Accepts any older/partial/corrupt save (v1, v2, v3, v4) and returns a valid v4 save without losing progress. */
export function migrate(d: Record<string, unknown> | null): SaveData {
  const base = defaultSave();
  if (!d || typeof d !== 'object') return base;
  const out: SaveData = {
    ...base,
    shards: num(d.shards), best: num(d.best), runs: num(d.runs), totalShards: num(d.totalShards),
    tutorialDone: !!d.tutorialDone,
    upg: { ...((d.upg as Record<string, number>) || {}) },
    settings: { ...base.settings, ...((d.settings as object) || {}) },
    maps: { ...((d.maps as Record<string, { best: number }>) || {}) },
    lastMap: typeof d.lastMap === 'string' ? d.lastMap : 'ring',
    missions: Array.isArray(d.missions) ? (d.missions as unknown[]).filter(x => typeof x === 'string') as string[] : [],
    daily: { ...base.daily, ...((d.daily as object) || {}) },
    hints: { ...((d.hints as Record<string, boolean>) || {}) },
    blueprints: defaultBlueprints(),
    quests: defaultQuests(),
  };
  if (typeof out.settings.autoWave !== 'boolean') out.settings.autoWave = true;
  if (typeof out.settings.holidaySkin !== 'boolean') out.settings.holidaySkin = true;
  // v1.6 (still save v4): hidden towers — known ids only, no duplicates, the deck only holds owned ones (max 3)
  const hs = d.hidden as Partial<HiddenState> | undefined;
  if (hs && typeof hs === 'object') {
    const known = new Set(HIDDEN.map(h => h.col as string));
    const clean = (a: unknown) => Array.isArray(a) ? [...new Set(a.filter((x): x is string => typeof x === 'string' && known.has(x)))] : [];
    const owned = clean(hs.owned);
    out.hidden = { owned, deck: clean(hs.deck).filter(x => owned.includes(x)).slice(0, HIDDEN_DECK) };
  }
  // v1.5.1 (still save v4): holiday days are YYYY-MM-DD, unique, sorted; claimed must be a real boolean
  const hd = d.holiday as Partial<HolidayState> | undefined;
  if (hd && typeof hd === 'object') {
    const days = Array.isArray(hd.days) ? hd.days.filter((x): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)) : [];
    out.holiday = { days: [...new Set(days)].sort(), claimed: hd.claimed === true };
  }
  // v2 -> v3: everything above is kept as is; blueprints start at Lv.1 with no cards
  const bp = d.blueprints as Record<string, Partial<Blueprint>> | undefined;
  if (bp && typeof bp === 'object') {
    for (const c of BLUEPRINTS) {
      const b = bp[c];
      if (b && typeof b === 'object') out.blueprints[c] = { lv: Math.max(1, Math.min(BP_MAX, Math.floor(num(b.lv, 1)) || 1)), cards: Math.floor(num(b.cards)) };
    }
  }
  for (const k of Object.keys(out.upg)) out.upg[k] = num(out.upg[k]);
  // v1 -> v2: the single best wave was earned on the original map
  if (!d.v || d.v === 1) {
    out.maps.ring = { best: Math.max(out.best, out.maps.ring?.best || 0) };
    // v1 players already know merging; give them the color-affinity hint once
    if (out.tutorialDone) out.hints.v11 = false;
  }
  for (const k of Object.keys(out.maps)) out.maps[k] = { best: num(out.maps[k]?.best) };
  // v3 -> v4: quests start empty with one restore ticket; a stored quest block is validated field by field
  const q = d.quests as Partial<QuestState> | undefined;
  if (q && typeof q === 'object') {
    const day = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : '');
    const p = (q.prog || {}) as Partial<QuestState['prog']>;
    out.quests = {
      day: day(q.day), lastFull: day(q.lastFull),
      prog: { daily: Math.floor(num(p.daily)), fuse: Math.floor(num(p.fuse)), wave: Math.floor(num(p.wave)) },
      claimed: Array.isArray(q.claimed) ? q.claimed.filter(x => typeof x === 'string') : [],
      streak: Math.floor(num(q.streak)), tickets: Math.min(1, Math.floor(num(q.tickets, 1))),
    };
  }
  out.v = 4;
  return out;
}

export function loadSave(): SaveData {
  const raw = SDK.getItem(KEY);
  if (raw) {
    try { save = migrate(JSON.parse(raw)); }
    catch (e) { console.warn('bad save, resetting', e); save = defaultSave(); }
  } else save = defaultSave();
  return save;
}

export function writeSave() {
  try { SDK.setItem(KEY, JSON.stringify(save)); } catch (e) { console.warn('save failed', e); }
}
