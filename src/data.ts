// Static game data: colors, towers, enemies, recipes, skill cards, meta upgrades.

export type Col = 'R' | 'B' | 'Y' | 'O' | 'G' | 'P' | 'W' | 'K' | 'J';
export const PRIMARY: Col[] = ['R', 'B', 'Y'];
export const SECONDARY: Col[] = ['O', 'G', 'P'];
export const ULTIMATE: Col[] = ['W', 'K'];
export const MAX_TIER = 5;

export const HEX: Record<Col, string> = {
  R: '#ff4b4b', B: '#3c8cff', Y: '#ffd23c', O: '#ff9630', G: '#36d36a', P: '#a65cff',
  W: '#f2f6ff', K: '#5a2a8c', J: '#ff7ad9',
};
/** sprite key in units atlas */
export const SPRITE: Record<Col, string> = {
  R: 'red', B: 'blue', Y: 'yellow', O: 'orange', G: 'green', P: 'purple', W: 'white', K: 'black', J: 'white',
};
export const UNIT_ORDER = ['red', 'blue', 'yellow', 'orange', 'green', 'purple', 'white', 'black', 'grey'];

export function isPrimary(c: Col) { return c === 'R' || c === 'B' || c === 'Y'; }
export function isSecondary(c: Col) { return c === 'O' || c === 'G' || c === 'P'; }
export function isUltimate(c: Col) { return c === 'W' || c === 'K'; }

/** components of a color (for prism rules) */
export const PARTS: Partial<Record<Col, Col[]>> = { O: ['R', 'Y'], G: ['B', 'Y'], P: ['R', 'B'] };

export function fuse(a: Col, b: Col): Col | null {
  const k = [a, b].sort().join('');
  switch (k) {
    case 'RY': return 'O';
    case 'BY': return 'G';
    case 'BR': return 'P';
  }
  // secondary + complementary primary -> White (all three lights)
  if (isSecondary(a) && isPrimary(b) && !PARTS[a]!.includes(b)) return 'W';
  if (isSecondary(b) && isPrimary(a) && !PARTS[b]!.includes(a)) return 'W';
  // secondary + different secondary -> Black (over-mixed pigment)
  if (isSecondary(a) && isSecondary(b) && a !== b) return 'K';
  return null;
}

export type MergeResult = { col: Col; tier: number; kind: 'tier' | 'fusion' | 'prism' | 'joker' } | null;

/** What happens if unit A is dropped on unit B. */
export function mergeResult(a: Col, at: number, b: Col, bt: number): MergeResult {
  if (a === 'J' && b === 'J') return null;
  if (a === 'J' || b === 'J') {
    const c = a === 'J' ? b : a;
    const t = a === 'J' ? bt : at;
    if (t < MAX_TIER) return { col: c, tier: t + 1, kind: 'joker' };
    if (isPrimary(c)) return { col: 'W', tier: MAX_TIER, kind: 'prism' };
    if (isSecondary(c)) return { col: 'K', tier: MAX_TIER, kind: 'prism' };
    return null;
  }
  if (at !== bt) return null;
  if (a === b) {
    if (at < MAX_TIER) return { col: a, tier: at + 1, kind: 'tier' };
    // two max-tier towers collapse into an ultimate
    if (isPrimary(a)) return { col: 'W', tier: MAX_TIER, kind: 'prism' };
    if (isSecondary(a)) return { col: 'K', tier: MAX_TIER, kind: 'prism' };
    return null;
  }
  const f = fuse(a, b);
  if (!f) return null;
  return { col: f, tier: at, kind: isUltimate(f) ? 'prism' : 'fusion' };
}

export interface TowerDef {
  dmg: number; interval: number; range: number;
}
export const TOWER: Record<Col, TowerDef> = {
  R: { dmg: 11, interval: 1.0, range: 3.2 },   // fireball, 3x3 splash
  B: { dmg: 7, interval: 0.8, range: 3.6 },    // piercing beam + slow
  Y: { dmg: 7, interval: 0.75, range: 3.3 },   // chain x4
  O: { dmg: 24, interval: 0.95, range: 3.4 },  // chain + mini explosions + stun
  G: { dmg: 22, interval: 1.5, range: 3.4 },   // acid pool (dps), armor shred, spreads
  P: { dmg: 20, interval: 2.3, range: 3.4 },   // gravity well (dps), pull back
  W: { dmg: 26, interval: 2.4, range: 99 },    // map-wide laser + adjacent haste aura
  K: { dmg: 70, interval: 1.15, range: 3.8 },  // execute / % boss damage
  J: { dmg: 0, interval: 9, range: 0 },
};
export const TIER_DMG = 2.25;      // damage multiplier per tier
export const TIER_RATE = 0.93;     // interval multiplier per tier
export const TIER_RANGE = 0.12;    // +range per tier

export type EnemyKind = 'blot' | 'dart' | 'brick' | 'shell' | 'wisp' | 'king';
export interface EnemyDef { hp: number; speed: number; armor: number; core: number; size: number; gold: number; flying?: boolean; boss?: boolean }
export const ENEMY: Record<EnemyKind, EnemyDef> = {
  blot: { hp: 1, speed: 1.55, armor: 0, core: 1, size: 0.34, gold: 1 },
  dart: { hp: 0.55, speed: 2.5, armor: 0, core: 1, size: 0.27, gold: 1 },
  brick: { hp: 3.2, speed: 0.95, armor: 0.1, core: 2, size: 0.44, gold: 3 },
  shell: { hp: 1.5, speed: 1.3, armor: 0.45, core: 2, size: 0.36, gold: 2 },
  wisp: { hp: 0.85, speed: 1.75, armor: 0, core: 1, size: 0.3, gold: 2, flying: true },
  king: { hp: 34, speed: 0.6, armor: 0.2, core: 12, size: 0.7, gold: 30, boss: true },
};

// ---------- Skill cards (picked after every boss) ----------
export interface CardDef { id: string; icon: Col | 'gold' | 'core' | 'all'; max: number; rarity: 0 | 1 | 2 }
export const CARDS: CardDef[] = [
  { id: 'inferno', icon: 'R', max: 3, rarity: 0 },     // red splash radius +25%
  { id: 'redfury', icon: 'R', max: 5, rarity: 0 },     // red dmg +30%
  { id: 'riptide', icon: 'B', max: 3, rarity: 0 },     // blue slow stronger/longer
  { id: 'lance', icon: 'B', max: 5, rarity: 0 },       // blue dmg +30%
  { id: 'overcharge', icon: 'Y', max: 3, rarity: 1 },  // yellow chain +2
  { id: 'storm', icon: 'Y', max: 5, rarity: 0 },       // yellow dmg +30%
  { id: 'magma', icon: 'O', max: 3, rarity: 1 },       // orange stun +, dmg +25%
  { id: 'corrode', icon: 'G', max: 3, rarity: 1 },     // green shred +, dps +30%
  { id: 'horizon', icon: 'P', max: 3, rarity: 1 },     // purple radius & duration
  { id: 'prismlight', icon: 'W', max: 3, rarity: 2 },  // white laser +40%, faster
  { id: 'voidhunger', icon: 'K', max: 3, rarity: 2 },  // black execute +5%
  { id: 'refund', icon: 'gold', max: 3, rarity: 1 },   // fusion refunds gold
  { id: 'bounty', icon: 'gold', max: 5, rarity: 0 },   // +20% kill gold
  { id: 'bulk', icon: 'gold', max: 3, rarity: 1 },     // summon cost -12%
  { id: 'lucky', icon: 'all', max: 3, rarity: 1 },     // +8% secondary chance
  { id: 'doubletap', icon: 'all', max: 3, rarity: 2 }, // 10% summon is tier 2
  { id: 'haste', icon: 'all', max: 5, rarity: 0 },     // +12% attack speed
  { id: 'fortify', icon: 'core', max: 5, rarity: 0 },  // +6 max core & heal 6
  { id: 'crit', icon: 'all', max: 3, rarity: 1 },      // 10% crit x2.5
  { id: 'interest', icon: 'gold', max: 3, rarity: 1 }, // +6% gold at wave end
  { id: 'scope', icon: 'all', max: 3, rarity: 0 },     // +12% range
];

// ---------- Meta upgrades (Chroma Shards) ----------
export interface UpgDef { id: string; max: number; base: number; growth: number }
export const UPGRADES: UpgDef[] = [
  { id: 'atk', max: 10, base: 20, growth: 1.45 },     // +8% base attack
  { id: 'gold', max: 5, base: 25, growth: 1.6 },      // +25 starting gold
  { id: 'second', max: 5, base: 30, growth: 1.6 },    // +4% secondary summon chance
  { id: 'core', max: 5, base: 25, growth: 1.55 },     // +4 core HP
  { id: 'discount', max: 5, base: 35, growth: 1.6 },  // -4% summon cost
  { id: 'shard', max: 5, base: 40, growth: 1.7 },     // +12% shards
  { id: 'headstart', max: 3, base: 60, growth: 2.0 }, // +1 starting tower
  { id: 'overdrive', max: 1, base: 400, growth: 1 },  // unlock 2x speed permanently
];
export function upgCost(u: UpgDef, lvl: number) { return Math.round(u.base * Math.pow(u.growth, lvl)); }
