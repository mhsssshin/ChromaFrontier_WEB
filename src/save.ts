import { SDK } from './sdk';

const KEY = 'chromaFrontier.save.v1';

export interface SaveData {
  v: 1;
  shards: number;
  upg: Record<string, number>;
  settings: { music: boolean; sfx: boolean; lang: '' | 'en' | 'ko' };
  tutorialDone: boolean;
  best: number;
  runs: number;
  totalShards: number;
}

export function defaultSave(): SaveData {
  return { v: 1, shards: 0, upg: {}, settings: { music: true, sfx: true, lang: '' }, tutorialDone: false, best: 0, runs: 0, totalShards: 0 };
}

export let save: SaveData = defaultSave();

export function loadSave(): SaveData {
  const raw = SDK.getItem(KEY);
  if (raw) {
    try {
      const d = JSON.parse(raw);
      const base = defaultSave();
      save = { ...base, ...d, settings: { ...base.settings, ...(d.settings || {}) }, upg: { ...(d.upg || {}) } };
    } catch (e) { console.warn('bad save, resetting', e); save = defaultSave(); }
  } else save = defaultSave();
  return save;
}

export function writeSave() {
  try { SDK.setItem(KEY, JSON.stringify(save)); } catch (e) { console.warn('save failed', e); }
}
