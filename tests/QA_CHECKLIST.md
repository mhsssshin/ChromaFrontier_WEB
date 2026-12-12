# QA checklist: what was actually run

## v1.3.0 (Iron Grid) — run on 2026-12-12 (KST), Windows 11, headless Chromium (Playwright 1.57), against `dist/`

**Automated e2e (`npm test`): 41/41 passed** (32 earlier checks + 9 new). Test contexts are now pinned to `locale: 'en-US'`: on a Korean-locale machine the four text-based v1.0–v1.2 checks otherwise read the (correct) Korean UI and fail.

| # | v1.3 check | Result |
|---|---|---|
| 33 | Market: 3 slots; a buy places the unit, charges the live price and raises the summon price; sold slot; free reroll then gold reroll at 15 + 3×wave; refresh + free reroll back at wave clear | PASS |
| 34 | Conduits: AMP★1 cuts the neighbor's interval by 1.2×; REL gives Red the Blue slow (35%) and Blue the Red splash; a Red shot applies the relayed slow; MNT★1 with two ★3 neighbors pays 16 | PASS |
| 35 | REL safety: three adjacent relays + 6 elemental towers. Modules get no relay, towers get ≤5 effects, 120 updates cause 0 recomputes, 600 recomputes < 400 ms | PASS |
| 36 | Locked tiles: Ring locks 0/4/20/24; 30 summons never land there; no drag onto them; a tap opens the sheet (game paused, `gameplayStop`); equal-size buttons; unlock 80 → next 160; +15% damage | PASS |
| 37 | Rewarded unlock: absent during combat; between waves the button has a video icon + `Ad` badge; 2 rewarded unlocks, then gold only | PASS |
| 38 | Basic Launch (`?adfail=1`): market ad reroll still granted on no-fill → `adsDown`; market / break-bar / unlock ad buttons withdrawn; gold reroll still works | PASS |
| 39 | Save v2 → v3: shards, upgrades, runs, maps, last map, missions, daily streak, hints and settings kept; 11 blueprints at Lv.1; `autoWave` defaults ON; re-read after reload | PASS |
| 40 | AUTO-WAVE: wave 1 → 2 automatic; toggle OFF is saved; break after wave 2 holds 4 s+ with FIGHT WAVE; tapping it starts wave 3; ON again resumes the countdown | PASS |
| 41 | Lucky Merge (luckyMerge 5): ~15% over 400 merges, identical for the same seed, 0% without it; blueprint level-up (2 cards + 15 shards); next run gets +6%; game over x2 doubles the run's cards; x2 / Claim 1× share one size and font | PASS |

**Build:** `npm run build` → 10 files, 646.5 KB (zip 532.2 KB) ≤ 1.5 MB / 1,500 files. Font re-subset with `npm run font` (81 KB, every new Korean glyph).

**Balance (`npm run balance`, 24 seeds):** fresh/good average wave 28.3 (v1.2: 24.3), 83% of runs end in waves 20–40; gold banked at wave 20 is 50–80 in every profile (no inflation, no wall); maxed/good 39.3 (10/24 runs pass 40: full meta incl. luckyMerge 5). `NOGRID=1` reproduces v1.2-style play for comparison.

---

## v1.1.0

v1.1.0 run on 2026-12-11 (KST) against the production build (`npm run build` → `dist/`) in headless Chromium (Playwright 1.57, linux-arm64) and with a Node balance bot. Raw results: `tests/e2e-report.json`, `tests/balance-report.json`.

**Automated e2e (`npm test`): 24/24 passed** (run in 5 chunks with `ONLY=` because of a 2-minute command limit in the build sandbox; all against the same final `dist/`)

| # | Check | How it was verified | Result |
|---|---|---|---|
| 1 | Boots straight into wave 1, no title screen, no console errors | 1216×684; wave ≥ 1 within 2 s, `loadingStart`/`loadingStop`/`gameplayStart` logged, loading screen hidden, no page scroll | PASS |
| 2 | First merge < 5 s, guided summons, guided first fusion | Finger 11→13; drag merges Red★1+Red★1 into Red★2; two Summon taps give Yellow★1 then Red★1 (finger is a DOM overlay above the button); finger shows Y→R; the drag makes Orange, saves the tutorial flag and completes the "Mix two colors" mission | PASS |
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
| 17 | Soak: 75 s at 2x with a merge bot | Reached wave 8, 109 kills, no errors | PASS |
| 18 | Color affinity | Blue-crested foe takes ×2 from Orange, ×0.5 from Blue, ×1 from Red; first weak/resist hit emits a labelled damage number; lightning removes 3× shield; a Splitter dies into 2 Minis that keep its crest; wave 7 is mostly crested | PASS |
| 19 | Boss mechanics | Rotation King/Shifter/Bulwark/King on waves 5/10/15/20; King summons at 60 %; Shifter Red→Blue at 75 %; Bulwark shield refills at 66 %; `bossphase` events fire | PASS |
| 20 | Maps + unlocks | Crossing/Twin Gates locked on a new save; reaching wave 10 on Ring shows "New map unlocked"; Crossing has 5 path cells (no drops/summons there) and 2 Prism tiles; Twin Gates spawns on both lanes; reload lands in the last map | PASS |
| 21 | Daily Challenge | Same map/modifiers as `dailyInfo(date)`; two daily runs generate identical waves; reaching wave 10 grants +40 shards once and starts a streak; daily best saved | PASS |
| 22 | Save migration | A v1.0 save keeps shards/upgrades/settings/best, gains `maps.ring.best`, missions, `v: 2`; Crossing unlocks from the migrated best; a corrupt save is sanitized without a crash | PASS |
| 23 | Skill cards + ad pacing | Cards show rarity ribbon + archetype; a boss cleared right after boot shows the cards with **no** midgame request (first 3 minutes) | PASS |
| 24 | Mobile portrait screens | 390×844: crested wave + tray preview, skill pick and game-over sheet (killer row, missions) fit the viewport with no errors | PASS |


**Balance (`npm run balance`, 40 seeds per row, 1x speed, real simulation)**

Bots: *casual* reacts every 1.6 s, merges anything, ignores crests, Prism tiles and synergy. *good* (a reasonable player) reacts every 0.7 s, prefers fusing the complement of the current/next crest, parks its strongest tower on a Prism tile and picks cards that fit its build. Neither uses revive. Target: the good bot survives past wave 10 in most runs and dies in waves 20–40.

| map/meta/bot | avg wave | median | range | past wave 10 | died in 20–40 | minutes | distribution | top cause of death |
|---|---|---|---|---|---|---|---|---|
| ring/fresh/casual | 18.3 | 19 | 10–32 | 90 % | 45 % | 8.6 | <10:0 10s:22 20s:16 30s:2 40+:0 | bulwark|(23) king|(8) |
| ring/fresh/good | 24.3 | 24 | 15–39 | 100 % | 78 % | 18 | <10:0 10s:9 20s:21 30s:10 40+:0 | bulwark|(20) wisp|Y(3) |
| ring/mid/casual | 27.4 | 27 | 19–42 | 100 % | 90 % | 17 | <10:0 10s:1 20s:29 30s:7 40+:3 | bulwark|(12) king|(8) |
| ring/mid/good | 29.1 | 28 | 20–43 | 100 % | 93 % | 17.2 | <10:0 10s:0 20s:25 30s:12 40+:3 | bulwark|(13) king|(7) |
| ring/maxed/casual | 33.9 | 33 | 26–47 | 100 % | 78 % | 24.9 | <10:0 10s:0 20s:12 30s:19 40+:9 | bulwark|(10) wisp|R(5) |
| ring/maxed/good | 34.6 | 33 | 28–47 | 100 % | 80 % | 21.9 | <10:0 10s:0 20s:8 30s:22 40+:10 | bulwark|(13) wisp|R(3) |
| cross/mid/good | 27.1 | 25 | 20–42 | 100 % | 93 % | 17.8 | <10:0 10s:0 20s:30 30s:7 40+:3 | bulwark|(11) king|(7) |
| twin/mid/good | 25.1 | 24 | 15–41 | 100 % | 83 % | 12.7 | <10:0 10s:5 20s:26 30s:7 40+:2 | bulwark|(15) king|(6) |

Result: on a fresh save the reasonable bot always passes wave 10 and 78 % of runs end in waves 20–40 (median 24, ~18 min per run); meta upgrades push that to the low/mid 30s. The Bulwark (wave 15/30) is the most common run-ender, by design the first "you need lightning/acid" check. Maps get harder in unlock order relative to their shard multiplier (Ring → Crossing → Twin Gates). A bot never misses a merge, so real first runs will end earlier (estimate: wave 10–18).

**Manual and visual checks (screenshots reviewed)**
- [x] Text is readable at 800×450, 907×510, 1216×684, 1920×1080 and 390×844 (DPR 1); v1.1 screens (crests, tray preview, maps, daily, skill rarity, game over, Korean) reviewed in `/workspace/chroma/screens/v1.1/`.
- [x] No custom fullscreen button; no external links, cross-promotion or own branding links; no login.
- [x] Right-click context menu, page scroll, pinch and double-tap zoom are prevented; `user-select: none`.
- [x] All URLs inside the build are relative (`./assets/...`); the only absolute URL is the CrazyGames SDK script.
- [x] Initial download: 10 files, 599 KB (well under the 20 MB mobile-homepage limit).
- [x] Audio is synthesized at runtime (WebAudio): no audio files and no third-party sounds.
- [x] Art: unit sprites, effects, finger and logo come from the author's own Chroma Frontier repository; enemies, the board and the UI are drawn in code; the font is Jua (SIL OFL 1.1, license shipped as `assets/Jua-OFL.txt`).

**Not testable here (do these in the CrazyGames Developer Portal preview / QA tool)**
- Real ad fill, adblock detection and `adCooldown` behavior on crazygames.com.
- Data-module cloud sync for logged-in users. The submission must enable "Progress save → Data module", or `SDK.data` throws and the game falls back to localStorage.
- Safari/iOS audio resume after a phone call (handled: `touchend` → `AudioContext.resume()`), Chromebook 4 GB performance.
