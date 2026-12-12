import { SDK } from './sdk';
import { BLUEPRINTS, BP_MAX } from './data';

// Same key as v1.0 so existing progress (on CrazyGames: SDK.data, synced to the account) is kept;
// the version field drives the migration.
const KEY = 'chromaFrontier.save.v1';

export interface DailyState { date: string; best: number; claimed: boolean; streak: number; last: string }
export interface Blueprint { lv: number; cards: number }
export const SAVE_VERSION = 3;
export interface SaveData {
  v: 3;
  shards: number;
  upg: Record<string, number>;
  settings: { music: boolean; sfx: boolean; lang: '' | 'en' | 'ko'; autoWave: boolean };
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
}
function defaultBlueprints(): Record<string, Blueprint> {
  const o: Record<string, Blueprint> = {};
  for (const c of BLUEPRINTS) o[c] = { lv: 1, cards: 0 };
  return o;
}

export function defaultSave(): SaveData {
  return {
    v: 3, shards: 0, upg: {}, settings: { music: true, sfx: true, lang: '', autoWave: true }, tutorialDone: false, best: 0, runs: 0, totalShards: 0,
    maps: {}, lastMap: 'ring', missions: [], daily: { date: '', best: 0, claimed: false, streak: 0, last: '' }, hints: {},
    blueprints: defaultBlueprints(),
  };
}

export let save: SaveData = defaultSave();

const num = (x: unknown, d = 0) => (typeof x === 'number' && isFinite(x) && x >= 0 ? x : d);

/** Accepts any older/partial/corrupt save (v1, v2, v3) and returns a valid v3 save without losing progress. */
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
  };
  if (typeof out.settings.autoWave !== 'boolean') out.settings.autoWave = true;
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
  out.v = 3;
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
