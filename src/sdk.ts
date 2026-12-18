// CrazyGames HTML5 SDK v3 wrapper with a local/dev stub.
// - Real SDK: window.CrazyGames.SDK (script tag in index.html).
// - Stub: used when the SDK script is missing/blocked, the environment is 'disabled',
//   or the page is opened with ?nosdk=1 (headless tests). Stub flags for QA:
//   ?adfail=1 (every ad errors with 'unfilled'), ?adblock=1 (hasAdblock -> true).

type AdType = 'midgame' | 'rewarded';
export interface AdCallbacks { adStarted?: () => void; adFinished?: () => void; adError?: (e: { code: string; message?: string }) => void }

const qs = new URLSearchParams(location.search);
const FORCE_STUB = qs.has('nosdk');

interface SdkLike {
  environment: string;
  init(): Promise<void>;
  game: {
    settings: { muteAudio?: boolean };
    /** SDK v3: true when the game runs in CrazyGames' offline mode (known after init(), fixed for the session) */
    isOfflineMode?: boolean;
    addSettingsChangeListener?(fn: (s: { muteAudio?: boolean }) => void): void;
    gameplayStart(): void; gameplayStop(): void; loadingStart(): void; loadingStop(): void; happytime(): void;
  };
  ad: { requestAd(type: AdType, cb: AdCallbacks): void; hasAdblock(): Promise<boolean> };
  data?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  user?: { systemInfo?: { locale?: string; device?: { type?: string } } };
}

function makeStub(): SdkLike {
  const log = (...a: unknown[]) => { if (qs.has('sdklog')) console.log('[sdk-stub]', ...a); };
  const stub: SdkLike = {
    environment: 'stub',
    async init() { },
    game: {
      settings: { muteAudio: qs.get('muteAudio') === 'true' },
      gameplayStart() { log('gameplayStart'); },
      gameplayStop() { log('gameplayStop'); },
      loadingStart() { log('loadingStart'); },
      loadingStop() { log('loadingStop'); },
      happytime() { log('happytime'); },
    },
    ad: {
      requestAd(type: AdType, cb: AdCallbacks) {
        log('requestAd', type);
        if (qs.has('adfail')) { setTimeout(() => cb.adError?.({ code: 'unfilled', message: 'No ad available' }), 250); return; }
        if (qs.has('adblock')) { setTimeout(() => cb.adError?.({ code: 'adblock', message: 'Adblock' }), 150); return; }
        const el = document.createElement('div');
        el.id = 'stub-ad';
        el.textContent = `AD (${type}) — local stub`;
        el.style.cssText = 'position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;background:#000c;color:#fff;font:24px sans-serif';
        setTimeout(() => { document.body.appendChild(el); cb.adStarted?.(); }, 200);
        setTimeout(() => { el.remove(); cb.adFinished?.(); }, qs.has('adfast') ? 400 : 1400);
      },
      async hasAdblock() { return qs.has('adblock'); },
    },
    user: { systemInfo: { locale: navigator.language, device: { type: matchMedia('(pointer:coarse)').matches ? 'mobile' : 'desktop' } } },
  };
  return stub;
}

class SdkWrap {
  sdk: SdkLike = makeStub();
  real = false;
  private playing = false;
  adblock = false;
  muteListeners: ((m: boolean) => void)[] = [];
  /** Call log (used by the QA tests). */
  calls: string[] = [];

  async init() {
    const w = window as unknown as { CrazyGames?: { SDK?: SdkLike } };
    const real = w.CrazyGames?.SDK;
    if (!FORCE_STUB && real) {
      try {
        // On foreign domains init() waits ~7s before resolving to 'disabled'.
        await Promise.race([real.init(), new Promise((_, rej) => setTimeout(() => rej(new Error('sdk timeout')), 9000))]);
        if (real.environment === 'crazygames' || real.environment === 'local') {
          this.sdk = real; this.real = true;
        }
      } catch (e) { console.warn('CrazyGames SDK unavailable, using stub', e); }
    }
    try { this.sdk.game.addSettingsChangeListener?.((s) => this.muteListeners.forEach(f => f(!!s.muteAudio))); } catch { /* */ }
    try { this.adblock = await this.sdk.ad.hasAdblock(); } catch { this.adblock = false; }
  }
  get env() { return this.sdk.environment; }
  /** CrazyGames offline mode (leaderboard requests are skipped; the stub is never "offline" by itself) */
  get offline(): boolean { try { return this.real && !!this.sdk.game.isOfflineMode; } catch { return false; } }
  get muteAudio(): boolean { try { return !!this.sdk.game.settings?.muteAudio; } catch { return false; } }
  get locale(): string { try { return this.sdk.user?.systemInfo?.locale || navigator.language || 'en'; } catch { return 'en'; } }
  get deviceType(): string { try { return this.sdk.user?.systemInfo?.device?.type || 'desktop'; } catch { return 'desktop'; } }
  loadingStart() { this.calls.push('loadingStart'); try { this.sdk.game.loadingStart(); } catch { /* */ } }
  loadingStop() { this.calls.push('loadingStop'); try { this.sdk.game.loadingStop(); } catch { /* */ } }
  happytime() { this.calls.push('happytime'); try { this.sdk.game.happytime(); } catch { /* */ } }
  /** Idempotent gameplay state: only calls the SDK on change. */
  setPlaying(on: boolean) {
    if (on === this.playing) return;
    this.playing = on;
    this.calls.push(on ? 'gameplayStart' : 'gameplayStop');
    try { on ? this.sdk.game.gameplayStart() : this.sdk.game.gameplayStop(); } catch { /* */ }
  }
  get isPlaying() { return this.playing; }
  requestAd(type: AdType, cb: AdCallbacks) {
    this.calls.push('requestAd:' + type);
    const orig = cb;
    const wrap: AdCallbacks = {
      adStarted: () => { this.calls.push('adStarted'); orig.adStarted?.(); },
      adFinished: () => { this.calls.push('adFinished'); orig.adFinished?.(); },
      adError: (e) => { this.calls.push('adError:' + (e?.code || '?')); orig.adError?.(e); },
    };
    try { this.sdk.ad.requestAd(type, wrap); }
    catch (e) { setTimeout(() => wrap.adError?.({ code: 'other', message: String(e) }), 0); }
  }
  // --- storage: SDK data module (synced to the CrazyGames account) mirrored into localStorage.
  // v1.3.1 D1 fix: the SDK module can answer null (first visit on a new account, cookies blocked, data
  // module unavailable). The old code returned that null and never looked at localStorage, so progress
  // looked lost. Read now falls through to the local mirror, and writes go to both stores.
  getItem(k: string): string | null {
    let v: string | null = null;
    try { if (this.real && this.sdk.data) v = this.sdk.data.getItem(k) ?? null; } catch (e) { console.warn('data.getItem', e); }
    if (v !== null) {
      // keep the local mirror in sync with the account copy
      try { localStorage.setItem(k, v); } catch { /* private mode */ }
      return v;
    }
    try { return localStorage.getItem(k); } catch { return null; }
  }
  setItem(k: string, v: string) {
    let stored = false;
    try { if (this.real && this.sdk.data) { this.sdk.data.setItem(k, v); stored = true; } } catch (e) { console.warn('data.setItem', e); }
    try { localStorage.setItem(k, v); stored = true; } catch { /* private mode / quota */ }
    if (!stored) console.warn('save: neither the SDK data module nor localStorage accepted the write');
  }
}

export const SDK = new SdkWrap();
