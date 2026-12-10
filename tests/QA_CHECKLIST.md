# QA checklist: what was actually run

Run on 2026-12-10 against the production build (`npm run build` → `dist/`) in headless Chromium (Playwright 1.57, linux-arm64) and with a Node balance bot. Raw results: `tests/e2e-report.json`, `tests/balance-report.json`.

**Automated e2e (`npm test`): 17/17 passed**

| # | Check | How it was verified | Result |
|---|---|---|---|
| 1 | Boots straight into wave 1, no title screen, no console errors | 1216×684; wave ≥ 1 within 2 s, `loadingStart`/`loadingStop`/`gameplayStart` logged, loading screen hidden, no page scroll | PASS |
| 2 | First merge in under 5 s with a finger guide; then the finger points at Summon | Finger animates from cell 11 to 13; mouse drag merges Red★1+Red★1 into Red★2; Summon clears the tutorial and saves the flag | PASS |
| 3 | Merge rules | R+Y=O, O+B=White, O+G=Black, Joker+P★3=P★4, mismatched tiers swap places | PASS |
| 4 | Waves progress; boss on wave 5; boss kill → `happytime` → midgame ad → 3 skill cards; ad reroll used once | Cleared waves 1–3 for real; wave 5 spawns the boss; during the midgame `adActive` is true and `gameplayStop` fires; 3 cards; rewarded reroll changes the cards; picking one resumes play (`gameplayStart`) | PASS |
| 5 | Rewarded 2x speed (wave break only) | Offer appears only in the between-wave bar; game time frozen and audio muted between `adStarted` and `adFinished`; then 180 s of 2x and audio unmuted | PASS |
| 6 | Unfilled ad never blocks the game | `?adfail=1`: Joker offer → `adError` → "No ad available" toast, no reward, blocker removed | PASS |
| 7 | Adblock | `?adblock=1`: rewarded buttons greyed with a notice, no ad request and no reward; Summon and the rest work | PASS |
| 8 | Game over → shards saved → revive (rewarded, once) → game over → Play again (midgame) | Shards written to storage; revive sets core to 50 % and pushes every enemy back to the portal; second game over hides revive; Play again requests exactly 1 midgame and resets the run | PASS |
| 9 | Meta upgrades persist and apply | Bought Attack and Start Gold with shards → reload → same shards/levels, new run has `meta.atk=1` and +25 gold | PASS |
| 10 | Pause on blur / visibility change | Window `blur` freezes the simulation and shows "Tap to resume"; a tap resumes; P opens the pause menu (`gameplayStop`), Resume sends `gameplayStart` | PASS |
| 11 | English default; Korean toggle persists | Recipe title "Recipes" → toggled → "조합표" → survives reload | PASS |
| 12 | SDK `muteAudio` respected | `?muteAudio=true` → audio master muted | PASS |
| 13 | Mobile portrait 390×844 (touch) | CDP touch drag merges; tap Summon works; controls stay inside the viewport; no horizontal overflow | PASS |
| 14 | Mobile landscape 800×450 and tablet 1080×607 | HUD, recipe and control panels stay inside the viewport | PASS |
| 15 | Runs inside an iframe (907×510) and at 1920×1080 | Boots inside an `<iframe>` with no page errors | PASS |
| 16 | Real CrazyGames SDK v3 (local environment) | The real `crazygames-sdk-v3.js` served on localhost → `environment=local`; sequence: loadingStart, loadingStop, gameplayStart, gameplayStop, requestAd:rewarded, adStarted, adFinished, gameplayStart; game resumes | PASS |
| 17 | Soak: 75 s at 2x with a merge bot | Reached wave 8, 101 kills, no errors | PASS |

**Balance (`npm run balance`, greedy bot, 8 seeds each, 1x speed)**

| Meta progress | Casual bot: avg wave / minutes | Good bot (uses revive): avg wave / minutes |
|---|---|---|
| Fresh save | 26 / 15.2 | 25 / 15.0 |
| Mid upgrades | 32 / 17.2 | 32 / 15.6 |
| Maxed upgrades | 39 / 27.3 | 36 / 21.7 |

A bot never misses a merge, so real first runs will be shorter (estimate: wave 10–20). Combined with quick restarts, that still fits the 15–20 minute session target.

**Manual and visual checks (screenshots reviewed)**
- [x] Text is readable at 800×450, 907×510, 1216×684, 1920×1080 and 390×844 (DPR 1).
- [x] No custom fullscreen button; no external links, cross-promotion or own branding links; no login.
- [x] Right-click context menu, page scroll, pinch and double-tap zoom are prevented; `user-select: none`.
- [x] All URLs inside the build are relative (`./assets/...`); the only absolute URL is the CrazyGames SDK script.
- [x] Initial download: 10 files, 547 KB (well under the 20 MB mobile-homepage limit).
- [x] Audio is synthesized at runtime (WebAudio): no audio files and no third-party sounds.
- [x] Art: unit sprites, effects, finger and logo come from the author's own Chroma Frontier repository; enemies, the board and the UI are drawn in code; the font is Jua (SIL OFL 1.1, license shipped as `assets/Jua-OFL.txt`).

**Not testable here (do these in the CrazyGames Developer Portal preview / QA tool)**
- Real ad fill, adblock detection and `adCooldown` behavior on crazygames.com.
- Data-module cloud sync for logged-in users. The submission must enable "Progress save → Data module", or `SDK.data` throws and the game falls back to localStorage.
- Safari/iOS audio resume after a phone call (handled: `touchend` → `AudioContext.resume()`), Chromebook 4 GB performance.
