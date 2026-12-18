// Optional online leaderboard (IMPROVEMENTS.md "Supabase 공용 선택형 리더보드 연동"). One shared table for several of
// the owner's games, so this game only ever reads and inserts rows with game_slug 'chroma-frontier'. The key is the
// project's publishable (client) key; the table allows SELECT and INSERT only (no UPDATE/DELETE).
// NOTE: scores are client-side and could be forged. There is no server-side check and none is attempted here.
// Every call is best-effort: it never throws, never blocks the game, and is skipped entirely when offline.

export const BASE = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/leaderboards';
export const KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';
export const GAME_SLUG = 'chroma-frontier';
export const LB_TIMEOUT_MS = 3500;
export const LB_TOP = 20;
export const NICK_MAX = 20;
/** a fresh list is reused for this long, per mode filter (reopening the sheet does not ask again) */
export const LB_CACHE_MS = 30_000;
/** valid modes: 'map:<id>' for the three maps, 'daily' for the Daily Challenge */
export const LB_MODES = ['map:ring', 'map:cross', 'map:twin', 'daily'] as const;
export type LbMode = typeof LB_MODES[number];

export interface LbRow { nickname: string; wave: number; mode: string; createdAt: string }
export type TopResult = { ok: true; rows: LbRow[] } | { ok: false; reason: 'offline' | 'failed' };
export type SubmitResult = { ok: true } | { ok: false; reason: 'offline' | 'failed' | 'invalid' };

export function isLbMode(m: unknown): m is LbMode { return typeof m === 'string' && (LB_MODES as readonly string[]).includes(m); }

/** the run's mode: the Daily Challenge or the map it was played on */
export function modeFor(daily: boolean, mapId: string): LbMode | null {
  const m = daily ? 'daily' : 'map:' + mapId;
  return isLbMode(m) ? m : null;
}

/** trim, line breaks/tabs to spaces, drop control and invisible format characters, at most 20 characters; null when empty */
export function cleanNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/[\t\n\v\f\r]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return Array.from(s).slice(0, NICK_MAX).join('').trim() || null;
}

/** a reached wave as a safe integer >= 1, or null */
export function cleanWave(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const n = Math.floor(v);
  return n >= 1 && n <= 1_000_000 ? n : null;
}

/** rows from the shared table, defensively: anything malformed is dropped and names are cleaned like ours */
export function parseRows(data: unknown): LbRow[] {
  if (!Array.isArray(data)) return [];
  const out: LbRow[] = [];
  for (const r of data) {
    if (typeof r !== 'object' || r === null) continue;
    const o = r as Record<string, unknown>;
    const nickname = cleanNickname(o.nickname);
    const wave = cleanWave(typeof o.wave === 'number' && o.wave > 0 ? o.wave : o.score);
    if (!nickname || wave === null) continue;
    out.push({ nickname, wave, mode: typeof o.mode === 'string' ? o.mode : '', createdAt: typeof o.created_at === 'string' ? o.created_at : '' });
  }
  return out;
}

export function topQuery(mode?: LbMode | null, limit = LB_TOP): string {
  const q = new URLSearchParams({
    select: 'nickname,score,wave,created_at,mode',
    game_slug: `eq.${GAME_SLUG}`,
    order: 'score.desc,created_at.asc',
    limit: String(limit),
  });
  if (mode) q.set('mode', `eq.${mode}`);
  return `${BASE}?${q.toString()}`;
}

/** what the module needs from the page; injectable so the e2e page can drive it */
export interface LbHost {
  fetch(url: string, init: { method?: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<{ status: number; json(): Promise<unknown> }>;
  /** true -> no request at all (SDK offline mode, navigator.onLine === false, stub / ?nosdk=1) */
  offline(): boolean;
  now(): number;
  warn(msg: string): void;
}

export class Leaderboard {
  private cache = new Map<string, { at: number; rows: LbRow[] }>();
  private warned = false;
  constructor(private readonly host: LbHost) { }

  get online(): boolean { try { return !this.host.offline(); } catch { return false; } }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { apikey: KEY, Authorization: `Bearer ${KEY}`, ...extra };
  }
  /** one console line per session at most: a failing leaderboard is not the player's problem */
  private warn(msg: string) { if (!this.warned) { this.warned = true; try { this.host.warn(`[leaderboard] ${msg}`); } catch { /* */ } } }

  /** fetch with a hard timeout; resolves null on any failure, never throws */
  private async call(url: string, init: { method?: string; headers: Record<string, string>; body?: string }) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = 0;
    const timeout = new Promise<null>((done) => { timer = window.setTimeout(() => { ctrl?.abort(); done(null); }, LB_TIMEOUT_MS); });
    try {
      const req = this.host.fetch(url, ctrl ? { ...init, signal: ctrl.signal } : init)
        .then((r) => r, (e: unknown) => { this.warn(e instanceof Error ? e.message : 'request failed'); return null; });
      const r = await Promise.race([req, timeout]);
      if (r === null) this.warn('request timed out or failed');
      return r;
    } catch (e) {
      this.warn(e instanceof Error ? e.message : 'request failed');
      return null;
    } finally { window.clearTimeout(timer); }
  }

  /** cached rows for a filter (no request), for the game-over "Top 10 cut" line */
  cached(mode?: LbMode | null): LbRow[] | null {
    const c = this.cache.get(mode || 'all');
    return c ? c.rows : null;
  }

  /** Top N by wave (ties: earlier first), optionally for one mode. Cached for LB_CACHE_MS unless `fresh`. */
  async fetchTop({ mode = null, limit = LB_TOP, fresh = false }: { mode?: LbMode | null; limit?: number; fresh?: boolean } = {}): Promise<TopResult> {
    if (!this.online) return { ok: false, reason: 'offline' };
    const key = mode || 'all';
    const c = this.cache.get(key);
    if (!fresh && c && this.host.now() - c.at < LB_CACHE_MS) return { ok: true, rows: c.rows };
    const r = await this.call(topQuery(mode, limit), { headers: this.headers() });
    if (!r || r.status < 200 || r.status >= 300) { if (r) this.warn(`top: HTTP ${r.status}`); return { ok: false, reason: 'failed' }; }
    let data: unknown;
    try { data = await r.json(); } catch { this.warn('top: bad JSON'); return { ok: false, reason: 'failed' }; }
    const rows = parseRows(data);
    this.cache.set(key, { at: this.host.now(), rows });
    return { ok: true, rows };
  }

  /** one INSERT (score = wave = reached wave). The caller makes sure it happens at most once per run. */
  async submitScore({ mode, nickname, wave }: { mode: LbMode; nickname: string; wave: number }): Promise<SubmitResult> {
    const nick = cleanNickname(nickname);
    const w = cleanWave(wave);
    if (!nick || w === null || !isLbMode(mode)) return { ok: false, reason: 'invalid' };
    if (!this.online) return { ok: false, reason: 'offline' };
    const body = JSON.stringify({ game_slug: GAME_SLUG, mode, nickname: nick, score: w, wave: w });
    const r = await this.call(BASE, { method: 'POST', headers: this.headers({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body });
    if (!r || r.status < 200 || r.status >= 300) { if (r) this.warn(`submit: HTTP ${r.status}`); return { ok: false, reason: 'failed' }; }
    this.cache.clear();
    return { ok: true };
  }
}

/** the owner's own games portal: the ranking is live there too (the portal build has no SDK, so the stub runs) */
export const OWN_SITES: readonly string[] = ['mhsssshin.github.io'];
export function isOwnSite(hostname: string): boolean { return OWN_SITES.includes(hostname.toLowerCase()); }

/**
 * The page host. Requests only with the real SDK (CrazyGames, or its local environment) outside its offline mode
 * and while the browser is online, or on the owner's portal (OWN_SITES); the stub elsewhere (`?nosdk=1`, other sites) stays offline. `force` is a QA flag
 * (`?test=1&lb=on`) so the e2e suite can exercise the online paths against a mocked endpoint.
 */
export function browserLbHost(sdk: { real: boolean; offline: boolean }, force = false): LbHost {
  return {
    fetch: (url, init) => window.fetch(url, init as RequestInit),
    offline: () => (typeof navigator !== 'undefined' && navigator.onLine === false) || (!force && !(sdk.real ? !sdk.offline : isOwnSite(location.hostname))),
    now: () => performance.now(),
    warn: (m) => console.warn(m),
  };
}

/** last nickname used, remembered on this device only */
export const NICK_KEY = 'chroma-frontier.lb.nick';
export function loadNick(): string {
  try { return cleanNickname(localStorage.getItem(NICK_KEY)) ?? ''; } catch { return ''; }
}
export function storeNick(n: string) {
  try { localStorage.setItem(NICK_KEY, n); } catch { /* private mode: just not remembered */ }
}
