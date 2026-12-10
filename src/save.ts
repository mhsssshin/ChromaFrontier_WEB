import { SDK } from './sdk';

// Same key as v1.0 so existing progress (on CrazyGames: SDK.data, synced to the account) is kept;
// the version field drives the migration.
const KEY = 'chromaFrontier.save.v1';

export interface DailyState { date: string; best: number; claimed: boolean; streak: number; last: string }
export interface SaveData {
  v: 2;
  shards: number;
  upg: Record<string, number>;
  settings: { music: boolean; sfx: boolean; lang: '' | 'en' | 'ko' };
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
}

export function defaultSave(): SaveData {
  return {
    v: 2, shards: 0, upg: {}, settings: { music: true, sfx: true, lang: '' }, tutorialDone: false, best: 0, runs: 0, totalShards: 0,
    maps: {}, lastMap: 'ring', missions: [], daily: { date: '', best: 0, claimed: false, streak: 0, last: '' }, hints: {},
  };
}

export let save: SaveData = defaultSave();

const num = (x: unknown, d = 0) => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : d);

/** Accepts any older/partial/corrupt save and returns a valid v2 save without losing progress. */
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
  };
  for (const k of Object.keys(out.upg)) out.upg[k] = num(out.upg[k]);
  // v1 -> v2: the single best wave was earned on the original map
  if (!d.v || d.v === 1) {
    out.maps.ring = { best: Math.max(out.best, out.maps.ring?.best || 0) };
    // v1 players already know merging; give them the color-affinity hint once
    if (out.tutorialDone) out.hints.v11 = false;
  }
  for (const k of Object.keys(out.maps)) out.maps[k] = { best: num(out.maps[k]?.best) };
  out.v = 2;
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
