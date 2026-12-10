// Image assets (reused from the author's own Chroma Frontier repo, packed by scripts/build_atlas.py)
import { UNIT_ORDER } from './data';

export const IMG: Record<string, HTMLImageElement> = {};
const FILES = ['units', 'fx', 'finger', 'gem', 'logo'];
export const FX_ROWS: Record<string, { row: number; frames: number }> = {
  burst: { row: 0, frames: 6 }, zap: { row: 1, frames: 4 }, void: { row: 2, frames: 6 }, splash: { row: 3, frames: 5 },
  holy: { row: 4, frames: 6 }, ring: { row: 5, frames: 5 }, sparkle: { row: 6, frames: 4 },
};
export const FX_SIZE = 64;
export const UNIT_W = 192, UNIT_H = 224;
export function unitIndex(key: string) { return UNIT_ORDER.indexOf(key); }

export function loadAssets(onProgress?: (p: number) => void): Promise<void> {
  let done = 0;
  return Promise.all(FILES.map(f => new Promise<void>((res) => {
    const im = new Image();
    im.onload = () => { done++; onProgress?.(done / FILES.length); res(); };
    im.onerror = () => { console.warn('asset failed', f); done++; res(); };
    im.src = `assets/${f}.png`;
    IMG[f] = im;
  }))).then(() => undefined);
}

/** A unit sprite as a standalone data URL (for DOM icons such as the recipe table). */
const iconCache: Record<string, string> = {};
export function unitIconURL(key: string, size = 48): string {
  const k = key + size;
  if (iconCache[k]) return iconCache[k];
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d')!;
  const i = unitIndex(key);
  const s = size / UNIT_H;
  g.drawImage(IMG.units, i * UNIT_W, 0, UNIT_W, UNIT_H, (size - UNIT_W * s) / 2, 0, UNIT_W * s, size);
  return (iconCache[k] = c.toDataURL());
}
