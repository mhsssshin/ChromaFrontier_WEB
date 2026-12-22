// Static game data: colors, towers, enemies, recipes, skill cards, meta upgrades.

// v1.3: A / L / M are the Iron Grid support modules (Chroma Amplifier, Spectrum Relay, Chroma Mint).
// v1.6: Z / Q / U / T / N are the hidden towers (unlocked with shards, 3 picked per run).
export type Col = 'R' | 'B' | 'Y' | 'O' | 'G' | 'P' | 'W' | 'K' | 'J' | 'A' | 'L' | 'M' | 'Z' | 'Q' | 'U' | 'T' | 'N';
export const PRIMARY: Col[] = ['R', 'B', 'Y'];
export const SECONDARY: Col[] = ['O', 'G', 'P'];
export const ULTIMATE: Col[] = ['W', 'K'];
export const SUPPORTS: Col[] = ['A', 'L', 'M'];
export const MAX_TIER = 5;

export const HEX: Record<Col, string> = {
  R: '#ff4b4b', B: '#3c8cff', Y: '#ffd23c', O: '#ff9630', G: '#36d36a', P: '#a65cff',
  W: '#f2f6ff', K: '#5a2a8c', J: '#ff7ad9', A: '#ff8a3c', L: '#5ff0ff', M: '#ffd84a',
  Z: '#ffc531', Q: '#ff5fa8', U: '#ffe9a6', T: '#6fe3cf', N: '#9b8cff',
};
/** sprite key in units atlas */
export const SPRITE: Record<Col, string> = {
  R: 'red', B: 'blue', Y: 'yellow', O: 'orange', G: 'green', P: 'purple', W: 'white', K: 'black', J: 'white',
  A: 'white', L: 'white', M: 'white', // supports are drawn procedurally (see render.ts drawSupport)
  Z: 'white', Q: 'white', U: 'white', T: 'white', N: 'white', // hidden towers: render.ts drawHidden
};
export const UNIT_ORDER = ['red', 'blue', 'yellow', 'orange', 'green', 'purple', 'white', 'black', 'grey'];

export function isPrimary(c: Col) { return c === 'R' || c === 'B' || c === 'Y'; }
export function isSecondary(c: Col) { return c === 'O' || c === 'G' || c === 'P'; }
export function isUltimate(c: Col) { return c === 'W' || c === 'K'; }
export function isSupport(c: Col) { return c === 'A' || c === 'L' || c === 'M'; }
export function isHidden(c: Col) { return c === 'Z' || c === 'Q' || c === 'U' || c === 'T' || c === 'N'; }
/** towers that shoot (everything except the Joker and the support modules) */
export function isAttacker(c: Col) { return c !== 'J' && !isSupport(c); }
/** element tags a Spectrum Relay can copy (1 hop, attack towers R/B/Y/O/G/P only) */
export type Elem = 'splash' | 'slow' | 'chain' | 'stun' | 'shred' | 'pull' | 'burn';
// v1.6 color roles: Orange is fire multi-hit (blasts + burn), no longer a stun tower
export const ELEM: Partial<Record<Col, Elem>> = { R: 'splash', B: 'slow', Y: 'chain', O: 'burn', G: 'shred', P: 'pull' };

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
    if (isSupport(c) || isHidden(c)) return null;
    if (isPrimary(c)) return { col: 'W', tier: MAX_TIER, kind: 'prism' };
    if (isSecondary(c)) return { col: 'K', tier: MAX_TIER, kind: 'prism' };
    return null;
  }
  if (at !== bt) return null;
  // support modules and hidden towers only merge with the same kind of the same tier (★1 -> ★5)
  if (isSupport(a) || isSupport(b) || isHidden(a) || isHidden(b)) return a === b && at < MAX_TIER ? { col: a, tier: at + 1, kind: 'tier' } : null;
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
// v1.6 color roles: R area fire + stacking burn · B piercing slow (no knockback) · Y multi chain + shield
// shatter · O fire multi-hit (blasts + burn) · G armor break + acid pool · P a weakened gravity well
export const TOWER: Record<Col, TowerDef> = {
  R: { dmg: 11, interval: 1.0, range: 3.2 },   // fireball, 3x3 splash, small stacking burn
  B: { dmg: 7, interval: 0.8, range: 3.6 },    // piercing beam + slow
  Y: { dmg: 7, interval: 0.75, range: 3.3 },   // chain x4, shatters shields 3x
  O: { dmg: 24, interval: 0.95, range: 3.4 },  // chain of fire blasts + burn
  G: { dmg: 22, interval: 1.5, range: 3.4 },   // acid pool (dps), armor shred, spreads
  P: { dmg: 20, interval: 2.3, range: 3.4 },   // gravity well (dps), gentle capped pull
  W: { dmg: 26, interval: 2.4, range: 99 },    // map-wide laser + adjacent haste aura
  K: { dmg: 70, interval: 1.15, range: 3.8 },  // execute / % boss damage
  J: { dmg: 0, interval: 9, range: 0 },
  A: { dmg: 0, interval: 9, range: 0 },
  L: { dmg: 0, interval: 9, range: 0 },
  M: { dmg: 0, interval: 9, range: 0 },
  // v1.6 hidden towers: own gimmicks, no affinity bonus, merge only with themselves
  // v1.8: base damage raised so every hidden tower out-hits the regular towers of its tier (was 14 / 9 / 34 / 12 / 16)
  Z: { dmg: 26, interval: 0.9, range: 3.4 },   // Midas: marked foes pay extra gold when they die
  Q: { dmg: 22, interval: 1.3, range: 3.2 },    // Hexer: area hex, foes take more damage
  U: { dmg: 46, interval: 1.6, range: 4.3 },   // Sunlance: long pierce at the toughest foe, +35% vs bosses
  T: { dmg: 24, interval: 3.0, range: 2.6 },   // Chrono: time-stop pulse around it
  N: { dmg: 28, interval: 1.0, range: 3.4 },   // Nova: +5% damage per wave it survives (max +60%)
};
/** v1.6 hidden towers: shard price for the permanent unlock (shop order) */
export interface HiddenDef { col: Col; id: string; cost: number }
export const HIDDEN: HiddenDef[] = [
  { col: 'Z', id: 'midas', cost: 120 },
  { col: 'Q', id: 'hexer', cost: 150 },
  { col: 'U', id: 'sunlance', cost: 180 },
  { col: 'T', id: 'chrono', cost: 220 },
  { col: 'N', id: 'nova', cost: 260 },
];
export const HIDDEN_DECK = 3;
/** chance that a summon / a regular market slot is one of the run's hidden towers */
export const HIDDEN_SUMMON = 0.07;
export const HIDDEN_MARKET = 0.1;
/** v1.8 every hidden tower, in shop order (the merge roulette's jackpot can turn a tower into any of them) */
export const HIDDEN_COLS: Col[] = ['Z', 'Q', 'U', 'T', 'N'];

// ---------- v1.3 Iron Grid: support modules (adjacent 4-way conduit synergies) ----------
export interface SupportDef { id: string; code: 'AMP' | 'REL' | 'MNT'; tiers: number[] }
export const SUPPORT: Record<'A' | 'L' | 'M', SupportDef> = {
  /** attack speed bonus for adjacent towers (+ 2x Chroma tint speed) */
  A: { id: 'amp', code: 'AMP', tiers: [0.20, 0.28, 0.38, 0.50, 0.65] },
  /** share of a neighbor's element effect copied onto the other adjacent towers' attacks */
  L: { id: 'rel', code: 'REL', tiers: [0.35, 0.45, 0.55, 0.65, 0.75] },
  /** wave-end gold (+15% per adjacent ★3+ tower) */
  M: { id: 'mnt', code: 'MNT', tiers: [12, 20, 32, 45, 60] },
};
/** gold to open the run's 1st / 2nd / 3rd / 4th locked prism tile */
export const UNLOCK_COSTS = [80, 160, 280, 400];
/** an unlocked outer tile is a mini prism: +15% damage */
export const UNLOCK_BONUS = 0.15;
export const AD_UNLOCKS_PER_RUN = 2;
export const TIER_DMG = 2.25;      // damage multiplier per tier
export const TIER_RATE = 0.93;     // interval multiplier per tier
export const TIER_RANGE = 0.12;    // +range per tier

export type EnemyKind = 'blot' | 'dart' | 'brick' | 'shell' | 'wisp' | 'bubble' | 'splitter' | 'mini' | 'king' | 'shifter' | 'bulwark';
export const ENEMY_KINDS: EnemyKind[] = ['blot', 'dart', 'brick', 'shell', 'wisp', 'bubble', 'splitter', 'mini', 'king', 'shifter', 'bulwark'];
export interface EnemyDef { hp: number; speed: number; armor: number; core: number; size: number; gold: number; flying?: boolean; boss?: boolean; shield?: number }
export const ENEMY: Record<EnemyKind, EnemyDef> = {
  blot: { hp: 1, speed: 1.55, armor: 0, core: 1, size: 0.34, gold: 1 },
  dart: { hp: 0.55, speed: 2.5, armor: 0, core: 1, size: 0.27, gold: 1 },
  brick: { hp: 3.2, speed: 0.95, armor: 0.1, core: 2, size: 0.44, gold: 3 },
  shell: { hp: 1.5, speed: 1.3, armor: 0.45, core: 2, size: 0.36, gold: 2 },
  wisp: { hp: 0.85, speed: 1.75, armor: 0, core: 1, size: 0.3, gold: 2, flying: true },
  // shield absorbs damage first; lightning (Yellow / Orange) shatters it 3x faster
  bubble: { hp: 0.9, speed: 1.35, armor: 0, core: 2, size: 0.36, gold: 2, shield: 1.1 },
  // splits into two minis on death: splash damage (Red) is the answer
  splitter: { hp: 1.5, speed: 1.2, armor: 0, core: 2, size: 0.4, gold: 2 },
  mini: { hp: 0.4, speed: 2.0, armor: 0, core: 1, size: 0.23, gold: 0 },
  // bosses (one every 5th wave, rotating): see Game.bossTick for their phases
  // v1.6: boss HP -22% (34 / 30 / 20 -> 26.5 / 23.4 / 15.6) for ~1 minute boss fights
  king: { hp: 26.5, speed: 0.6, armor: 0.2, core: 12, size: 0.7, gold: 30, boss: true },
  shifter: { hp: 23.4, speed: 0.62, armor: 0.1, core: 12, size: 0.66, gold: 34, boss: true },
  bulwark: { hp: 15.6, speed: 0.55, armor: 0.3, core: 14, size: 0.72, gold: 38, boss: true, shield: 0.35 },
};
export const BOSS_CYCLE: EnemyKind[] = ['king', 'shifter', 'bulwark'];

// ---------- Color affinity ----------
// From wave 3 many invaders carry a primary-color crest. They RESIST their own color and are
// WEAK to the complementary secondary (the mix of the other two primaries):
// Red foe <- Green, Blue foe <- Orange, Yellow foe <- Purple. Ultimates ignore affinity.
export type Aff = 'R' | 'B' | 'Y';
export const AFFS: Aff[] = ['R', 'B', 'Y'];
export const COMPLEMENT: Record<Aff, Col> = { R: 'G', B: 'O', Y: 'P' };
export const WEAK_MUL = 2.0;
export const RESIST_MUL = 0.5;

// ---------- Skill cards (picked after every boss) ----------
export type CardTag = 'burn' | 'chain' | 'frost' | 'gold' | 'prism' | 'power' | 'grid';
export interface CardDef { id: string; icon: Col | 'gold' | 'core' | 'all'; max: number; rarity: 0 | 1 | 2; tag: CardTag }
export const CARDS: CardDef[] = [
  // Burn (Red) archetype
  { id: 'inferno', icon: 'R', max: 3, rarity: 0, tag: 'burn' },     // red splash radius +25%
  { id: 'redfury', icon: 'R', max: 5, rarity: 0, tag: 'burn' },     // red dmg +30%
  { id: 'ignite', icon: 'R', max: 3, rarity: 1, tag: 'burn' },      // red hits burn (DoT)
  { id: 'wildfire', icon: 'R', max: 1, rarity: 2, tag: 'burn' },    // burning foes explode on death
  { id: 'magma', icon: 'O', max: 3, rarity: 1, tag: 'burn' },       // orange stun +, dmg +25%
  // Frost (Blue) archetype
  { id: 'riptide', icon: 'B', max: 3, rarity: 0, tag: 'frost' },    // blue slow stronger/longer
  { id: 'lance', icon: 'B', max: 5, rarity: 0, tag: 'frost' },      // blue dmg +30%
  { id: 'frostbite', icon: 'B', max: 3, rarity: 1, tag: 'frost' },  // slowed/stunned foes take +15% dmg
  { id: 'deepfreeze', icon: 'B', max: 1, rarity: 2, tag: 'frost' }, // blue beams can freeze
  { id: 'horizon', icon: 'P', max: 3, rarity: 1, tag: 'frost' },    // purple radius & duration
  // Chain (Yellow) archetype
  { id: 'overcharge', icon: 'Y', max: 3, rarity: 1, tag: 'chain' }, // yellow chain +2
  { id: 'storm', icon: 'Y', max: 5, rarity: 0, tag: 'chain' },      // yellow dmg +30%
  { id: 'conductor', icon: 'Y', max: 3, rarity: 1, tag: 'chain' },  // chains +1 & less falloff (Y + O)
  { id: 'supercell', icon: 'Y', max: 1, rarity: 2, tag: 'chain' },  // every 4th chain: x2 dmg, +4 targets
  { id: 'corrode', icon: 'G', max: 3, rarity: 1, tag: 'chain' },    // green shred +, dps +30%
  // Prism (color mastery) archetype
  { id: 'prismatic', icon: 'all', max: 2, rarity: 1, tag: 'prism' },// weakness hits x2 -> x2.5 -> x3
  { id: 'adaptive', icon: 'all', max: 1, rarity: 2, tag: 'prism' }, // resistances no longer apply
  { id: 'resonance', icon: 'all', max: 2, rarity: 1, tag: 'prism' },// +8% dmg per differently-colored neighbor
  { id: 'lucky', icon: 'all', max: 3, rarity: 1, tag: 'prism' },    // +8% secondary chance
  { id: 'doubletap', icon: 'all', max: 3, rarity: 2, tag: 'prism' },// 10% summon is tier 2
  { id: 'prismlight', icon: 'W', max: 3, rarity: 2, tag: 'prism' }, // white laser +40%, faster
  { id: 'voidhunger', icon: 'K', max: 3, rarity: 2, tag: 'prism' }, // black execute +5%
  // Economy
  { id: 'refund', icon: 'gold', max: 3, rarity: 1, tag: 'gold' },   // fusion refunds gold
  { id: 'bounty', icon: 'gold', max: 5, rarity: 0, tag: 'gold' },   // +20% kill gold
  { id: 'bulk', icon: 'gold', max: 3, rarity: 1, tag: 'gold' },     // summon cost -12%
  { id: 'interest', icon: 'gold', max: 3, rarity: 1, tag: 'gold' }, // +6% gold at wave end
  { id: 'prospector', icon: 'gold', max: 3, rarity: 0, tag: 'gold' },// wave-clear bonus +35%
  // Raw power
  { id: 'haste', icon: 'all', max: 5, rarity: 0, tag: 'power' },    // +12% attack speed
  { id: 'fortify', icon: 'core', max: 5, rarity: 0, tag: 'power' }, // +6 max core & heal 6
  { id: 'crit', icon: 'all', max: 3, rarity: 1, tag: 'power' },     // 10% crit x2.5
  { id: 'scope', icon: 'all', max: 3, rarity: 0, tag: 'power' },    // +12% range
  // v1.3 Iron Grid synergies
  { id: 'ampwide', icon: 'A', max: 1, rarity: 2, tag: 'grid' },     // AMP reaches all 8 neighbors
  { id: 'relayboost', icon: 'L', max: 2, rarity: 1, tag: 'grid' },  // REL transfer +30%
  { id: 'mintcrit', icon: 'M', max: 3, rarity: 1, tag: 'grid' },    // MNT: 15% chance per level to pay out x2
  { id: 'luckystar', icon: 'all', max: 3, rarity: 1, tag: 'grid' }, // Lucky Merge +5%
  { id: 'locksmith', icon: 'all', max: 3, rarity: 0, tag: 'grid' }, // unlock a locked tile now, free
  { id: 'flux', icon: 'all', max: 2, rarity: 1, tag: 'grid' },      // all conduit synergies +20%
];
export const TAG_COLOR: Record<CardTag, string> = { burn: '#ff6b4b', frost: '#5aa8ff', chain: '#ffd23c', prism: '#e08cff', gold: '#ffcf3a', power: '#9ff0c0', grid: '#7fe9ff' };

// ---------- Maps ----------
export interface MapDef {
  id: string;
  /** enemy paths in world units (board is 7 x 7.35, grid cells are [1..6] x [1..6]) */
  paths: [number, number][][];
  /** share of each wave that walks each path */
  split: number[];
  blocked: number[];      // grid cells covered by the path (no towers)
  boost: number[];        // Prism tiles: +35% damage, +0.4 range
  start: [number, number];// the two pre-placed Red towers
  hp: number;             // enemy HP multiplier
  shard: number;          // shard multiplier
  unlock: { map: string; wave: number } | null;
  /** v1.3: outer cells that start locked (open with gold / a rewarded ad during the run) */
  locked: number[];
}
export const MAPS: MapDef[] = [
  {
    id: 'ring', paths: [[[0.5, 7.35], [0.5, 0.5], [6.5, 0.5], [6.5, 6.75]]], split: [1],
    blocked: [], boost: [7, 17], start: [11, 13], hp: 1, shard: 1, unlock: null, locked: [0, 4, 20, 24],
  },
  {
    id: 'cross', paths: [[[0.5, 7.35], [0.5, 0.5], [3.5, 0.5], [3.5, 3.5], [6.5, 3.5], [6.5, 6.75]]], split: [1],
    blocked: [2, 7, 12, 13, 14], boost: [6, 18], start: [15, 17], hp: 1.4, shard: 1.25, unlock: { map: 'ring', wave: 10 }, locked: [0, 20, 24],
  },
  {
    id: 'twin', paths: [
      [[0.5, 7.35], [0.5, 3.5], [6.5, 3.5], [6.5, 6.75]],
      [[0.15, 0.5], [6.5, 0.5], [6.5, 3.5], [6.5, 6.75]],
    ], split: [0.55, 0.45],
    blocked: [10, 11, 12, 13, 14], boost: [2, 22], start: [16, 18], hp: 1.1, shard: 1.5, unlock: { map: 'cross', wave: 12 }, locked: [0, 4, 24],
  },
];
export function mapById(id: string) { return MAPS.find(m => m.id === id) || MAPS[0]; }
/** stars per map: reach these waves */
export const STAR_WAVES = [10, 20, 30];

// ---------- Daily challenge modifiers ----------
export const DAILY_MODS = ['swift', 'rich', 'glass', 'tide', 'armored', 'lucky', 'giants', 'frenzy'] as const;
export type DailyMod = typeof DAILY_MODS[number];

// ---------- Missions (3 active at a time, in order; shards on completion) ----------
export type MissionStat = 'fusions' | 'wave' | 'bosses' | 'weakKills' | 'whites' | 'blacks' | 'maxTier' | 'shields' | 'epics' | 'mapWave' | 'dailyWave' | 'noLeakWave';
export interface MissionDef { id: string; stat: MissionStat; n: number; reward: number; map?: string }
export const MISSIONS: MissionDef[] = [
  { id: 'm_fuse1', stat: 'fusions', n: 1, reward: 20 }, // v1.8: 10 -> 20, enough for Attack +8% right after run 1
  { id: 'm_wave5', stat: 'wave', n: 5, reward: 10 },
  { id: 'm_boss1', stat: 'bosses', n: 1, reward: 15 },
  { id: 'm_weak15', stat: 'weakKills', n: 15, reward: 15 },
  { id: 'm_white', stat: 'whites', n: 1, reward: 20 },
  { id: 'm_tier4', stat: 'maxTier', n: 4, reward: 20 },
  { id: 'm_wave10', stat: 'wave', n: 10, reward: 25 },
  { id: 'm_black', stat: 'blacks', n: 1, reward: 25 },
  { id: 'm_shield10', stat: 'shields', n: 10, reward: 20 },
  { id: 'm_daily', stat: 'dailyWave', n: 5, reward: 30 },
  { id: 'm_boss2', stat: 'bosses', n: 2, reward: 30 },
  { id: 'm_cross5', stat: 'mapWave', n: 5, reward: 30, map: 'cross' },
  { id: 'm_weak60', stat: 'weakKills', n: 60, reward: 30 },
  { id: 'm_epic', stat: 'epics', n: 1, reward: 25 },
  { id: 'm_wave15', stat: 'wave', n: 15, reward: 35 },
  { id: 'm_fuse10', stat: 'fusions', n: 10, reward: 30 },
  { id: 'm_noleak', stat: 'noLeakWave', n: 10, reward: 40 },
  { id: 'm_twin10', stat: 'mapWave', n: 10, reward: 50, map: 'twin' },
  { id: 'm_wave20', stat: 'wave', n: 20, reward: 50 },
  { id: 'm_boss4', stat: 'bosses', n: 4, reward: 60 },
  { id: 'm_tier5', stat: 'maxTier', n: 5, reward: 60 },
  { id: 'm_wave30', stat: 'wave', n: 30, reward: 90 },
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
  { id: 'starter', max: 1, base: 150, growth: 1 },    // extra skill pick after wave 2
  { id: 'overdrive', max: 1, base: 400, growth: 1 },  // unlock 2x speed permanently
  { id: 'luckyMerge', max: 5, base: 60, growth: 1.6 }, // v1.3: +3% chance a merge jumps one extra tier
  { id: 'marketSlot', max: 1, base: 300, growth: 1 },  // v1.3: 2 free market rerolls per wave
];
export function upgCost(u: UpgDef, lvl: number) { return Math.round(u.base * Math.pow(u.growth, lvl)); }

// ---------- v1.3 Blueprints (long-term meta: 8 towers + 3 supports) ----------
export const BLUEPRINTS: Col[] = ['R', 'B', 'Y', 'O', 'G', 'P', 'W', 'K', 'A', 'L', 'M'];
export const BP_MAX = 10;
/** +6% base stats per blueprint level above 1 */
export const BP_STEP = 0.06;
/** duplicate cards needed to go from level n to n+1 (index n-1) */
export const BP_CARDS = [2, 3, 5, 8, 12, 16, 22, 30, 40];
export function bpShardCost(lv: number) { return 15 * lv; }
