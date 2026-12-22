# Chroma Frontier: Color-Mixing Merge Defense (HTML5)

A web merge-defense game built for **CrazyGames**: summon primary-color elementals, merge same colors to tier up, **mix different colors** into secondary towers, and fuse them into **White / Black ultimates**, all to stop grey invaders that get painted in the color of whatever hits them.

It is a web reimagining of the original *Chroma Frontier* (R/B/Y element identity, 2nd-color fusion, white/black ultimates). It uses that project's own art and the OFL-licensed Jua font.

- Plain TypeScript + Canvas 2D, bundled with Vite. No game framework.
- **Build: 10 files, ~718 KB** (zip ~562 KB). Initial download is far below the 20 MB mobile limit.
- CrazyGames **HTML5 SDK v3**: loading/gameplay events, happytime, midgame + rewarded ads, Data-module saves, `muteAudio` setting, locale.
- Desktop + mobile, landscape + portrait, mouse/touch/keyboard, inside an iframe.

| Crested waves (Twin Gates) | Skill pick (rarity + archetype) | Mobile |
|---|---|---|
| ![](docs/screens/desktop_gameplay_crests.jpg) | ![](docs/screens/desktop_skill_pick.jpg) | ![](docs/screens/mobile_portrait_390x844.jpg) |
| **Maps + Daily Challenge** | **Chroma Shifter boss** | **Game over: cause, missions, unlocks** |
| ![](docs/screens/desktop_maps_daily.jpg) | ![](docs/screens/desktop_boss_shifter.jpg) | ![](docs/screens/mobile_game_over.jpg) |

## v1.8.0 (roulette merges, mini leaderboard, free continue, hidden towers)

- **Merge roulette**: the first 3 merges of a run spin a 1.3 s slot reel over the merged tile. Combat keeps running while it spins.
  - Merge 1 always wins **★+1**. Merges 2–3 win at least 30% of the time. From merge 4 the regular Lucky Merge chance applies (0 without the upgrade).
  - A win gets: hit stop, a gold + rainbow double shock ring, spark shards, a light shake, the `✨ LUCKY ★+1!` banner and a rising fanfare.
  - **Hidden jackpot**: 15% of wins turn the merged tower into a random hidden tower (Z/Q/U/T/N) at the merged tier, instead of the ★+1. The reel shows hidden silhouettes, and a win plays the `🌟 HIDDEN! <name>` jackpot. This works whether or not the hidden tower is unlocked.
- **First skill card at wave 3**: players without the Starter upgrade get one 3-card pick after wave 3, with no ad.
- **Drag guide**: a curved dashed arrow from the source tower to its partner, with a pulsing gold frame on the destination.
  - It shows in the tutorial, and again in waves 1–4 after 6 s without a merge. A drag clears it.
- **Phone layout (390×844)**:
  - The wave-3 crest hint (and every toast) sits in the strip between the HUD and the board, so it never covers a tile or the Wave banner.
  - The fixed recipes box is replaced by an always-on **mini leaderboard bar** showing:
    - your estimated rank and the Top 3;
    - the player ahead, e.g. `Ahead: Nick (W12) · -3 Wave`, or the waves to the ranking cut when outside it.
  - Passing someone fires a gold pulse, `🚀 RANK UP! #9 → #8`, sparks and a rising chime. A tap opens the full ranking; offline, the bar tracks your local best.
  - The recipes moved to a `📖 Recipes` drawer beside the bar. The freed height goes to larger board tiles (≈50 px on 390×844).
- **Combat dopamine**:
  - Merges within 5 s chain into `🔥 MERGE x2 → x3!`, with rising-pitch SFX and +15% attack speed for 3 s.
  - The first secondary or prism color of a run gets a light pillar, a ring and `✨ NEW! <color>`.
  - A boss last hit gets a 0.2 s hit stop, 0.6 s of slow motion, `💥 BOSS SLAIN!` and a gold + shard shower.
- **Second run**:
  - The first mission pays **20 shards**, so Attack +8% can be bought right after the first run. The Upgrades button shines until the first upgrade.
  - The final game over shows the shards just earned, plus the gap to the player ahead (or to your best when offline).
- **Continues**: up to 2 a run.
  - The 1st is **free**: one big gold button, no ad.
  - The 2nd costs an ad or `min(45, 10 + wave)` shards.
  - A continue restores the full core, pushes foes back with a 0.8 s stun, and adds a 4 s **counterattack** (+60% attack speed).
  - The ranking form only shows at the final game over ("post now" still ends the run).
- **Pacing** (`npm run balance`, 24 seeds; bots take the free continue):

  | Config | Before continue | With continue | avg wave | die 20–40 |
  |---|---|---|---|---|
  | fresh/casual | 9.7 min | 12.5 min | 25.4 | 92% |
  | mid/good | 12.1 min | 12.9 min | 35.8 | 100% |

  The enemy HP curve flattens at waves 19–32 (×0.92 per wave), then climbs ×1.2 per wave after wave 32.
- **Hidden towers**:
  - Base damage is raised: Z 26, Q 22, U 46, T 24, N 28 (was 14, 9, 34, 12, 16).
  - They get a breathing radial aura, a rotating rune ring and twinkling star points. These get stronger with tier and are cached for mobile.
- **QA**:
  - 9 new e2e tests (`v1.8 …`).
  - `node scripts/smoke_v18.mjs` plays every feature on the real build and checks overlap, clipped text and console errors; `VP=844x390,1280x720` covers the other layouts.

## v1.7.0 (first minute on mobile, Early Call gold)

- **A faster first minute**:
  - Wave 1 now starts 1.2 s after the run begins (was 2 s).
  - Waves 1–2 pay **+1 gold a kill**, so the second upgrade bought with earned gold comes during wave 1.
  - On the first run, after the tutorial fusion, the **Summon button pulses** whenever kill gold makes a summon affordable (waves 1–2), with one toast explaining why ("Gold from kills! Summon again to power up").
- **Measured** with `node scripts/first_minute.mjs` (first run, human-paced bot, 8 seeds, before → after):

  | Beat | Before | After |
  |---|---|---|
  | First kill | 5.0 s | 4.2 s |
  | Second upgrade with earned gold | 11.0 s | 7.7 s |
  | Wave 1 cleared | 10.6 s | 8.6 s |
  | Wave 2 cleared | 22.1 s | 18.3 s |

  The full loop (summon → fusion → kill + gold → second upgrade) fits in 60 s in 8 of 8 runs.
- **2× nudge**: one toast after wave 1 is cleared, if still below 2×: "⏩ Try 2× speed to play faster". It pulses the 2× boost in the break bar, or the speed button when 2× is owned. It shows once per save.
- **Toast queue**: the nudge and the "other maps" hint wait for an empty toast stack (`queueToast`), so they never pile onto other toasts.
- **Early Call gold**: during a break, the Next wave / FIGHT WAVE button carries a **+3G / +4G / +5G** badge.
  - The more break time is left, the more it pays: +3, then +4 with ≥ 2 s left, +5 with ≥ 4 s left. A held prep break (AUTO-WAVE off) pays +5.
  - The gold is paid on the tap or on Space.
  - Nothing is paid outside a break, before wave 1, while skill cards are pending, or a second time on the same break.

## v1.6.2 (hotfix: hidden towers froze the game)

- **Fix**: a foe hit by a hidden tower (Midas, Hexer, Sunlance, Chrono, Nova) is painted in that tower's colour, but those five colours had no tinted enemy sprite. `drawEnemy` threw on the missing sprite, and because the next frame was only booked after drawing, the whole game froze.
  - The five colours now get tinted sprites.
  - A missing sprite is skipped instead of drawn.
  - The frame loop books its next frame first, so one bad draw can never stop the game again.
- New e2e `v1.6.1 fix: each hidden tower fights on the live screen …`. It puts all five hidden towers in a live run with a foe painted in their colour; the frame loop keeps running and no errors are logged.

## v1.6.1 (growth menus and ranking from the play screen, no scrollbars)

- **Play-screen buttons**: **⬆ Upgrades** and **🏆 Ranking** sit under Speed / Joker in the control panel. On phones they are small buttons stacked over Speed and Joker, at least 30 px tall on touch.
  - Either one pauses the run. Closing the sheet (✕ / Back) resumes it.
  - Keys: `U` opens Upgrades, `L` opens Ranking.
  - A red dot on Upgrades shows that a meta upgrade, blueprint level or hidden tower can be bought.
- **Growth sheets**: Upgrades, Blueprints and Hidden towers are one sheet with three tabs. The shard count and a ✕ sit in the tab row. On screens at least 760 px wide the lists run in two columns, and Blueprints use three columns from 1100 px.
- **No scrollbars**: every scrollbar in the game is hidden (`scrollbar-width: none` and `::-webkit-scrollbar`).
  - The menu sheets are laid out to fit without scrolling at 1280×720, 390×844, 360×640 and 844×390.
  - The pause sheet uses two columns on wide screens and one compact row of setting chips.
  - Blueprint rows are one line shorter, and short landscape screens get tighter spacing.

## v1.6.0 (boss tempo, color roles, 60 s wave clock, mode switch, hidden towers)

- **Boss HP −22%**: `king 34 → 26.5`, `shifter 30 → 23.4`, `bulwark 20 → 15.6` (shield 35% kept). Balance bots (`npm run balance`, 12 seeds): average boss fight (spawn → kill) went from 25–41 s to 8–23 s depending on meta and skill. The good bot still dies between waves 20 and 40 in 92–100% of runs.
- **Purple nerf**: well pull `1.3 → 0.5`. Each foe has a lifetime pull budget (1.6 tiles, bosses 0.5), and each pull is weaker the more of it is used. Overlapping wells pull a foe only once per step, and the slow while pulled is `×0.55` (was `×0.3`). The relay pull uses the same budget.
- **Color roles**:
  - **R**: area fire plus a small burn that stacks up to 15% of a hit.
  - **B**: piercing slow specialist, slow 40%/1.3 s base, no knockback.
  - **Y**: 4-chain, shatters shields ×3.
  - **O**: chain of fire blasts that set every foe hit burning (24% of the blast per second for 2.5 s). **It no longer stuns**; the Magma card lengthens the burn.
  - **G**: armor shred plus acid pool.
  - **P**: the weakened gravity well.
- **60 s wave clock**: a wave that is not cleared within 60 s (boss waves 78 s) starts the next wave on top, with the foes still on the board (classic TD).
  - The HUD shows a `⏱` countdown from 30 s left, red from 10.
  - A boss wave that runs out of time still pays its skill pick at the next clear.
  - Spawns wait while 90 foes are alive, to keep 60 fps.
- **Modes**:
  - The first load still drops straight into play.
  - After wave 1, a one-time toast points at the new HUD **mode badge** (current map / Daily, from wave 2). Tapping the badge opens the pause sheet.
  - The pause sheet's top line shows the mode being played and chips for the Daily and the other maps.
  - **Give up · pick mode/map** shows the shards earned so far, banks them (plus missions and best wave), and opens the map sheet. Its Back button replays the same mode.
- **Hidden towers**: five new towers (procedural sigil art), bought once with shards in the Upgrades sheet:
  - **Midas** (120💎): foes it marks pay +1 gold per tier when they die.
  - **Hexer** (150💎): area hex, foes take +12–27% damage.
  - **Sunlance** (180💎): long lance at the toughest foe, +35% vs bosses.
  - **Chrono** (220💎): time-stop pulse around it, short on bosses.
  - **Nova** (260💎): +5% damage per wave it survives, up to +60%.
- **Hidden tower deck**: each run takes a **deck of 3**, picked in the map sheet. With 3 or fewer owned, all of them are equipped; a missing pick is topped up in shop order and kept for quick starts.
- **Hidden towers in play**: they show up in summons (7%) and in regular market slots from wave 3 (10%). They merge only with the same tower, or with a Joker. They are not part of the Daily Challenge, so the shared seed stays fair.
- **Save**: still v4. Adds `hidden: { owned, deck }`: only known ids, no duplicates, the deck only holds owned towers, at most 3.

## v1.5.1 (holiday event: winter skin + 5-day holiday streak)

- **When**: every year from Dec 20 to Jan 5 (UTC), automatically (`holidayOn()` in `src/main.ts`). QA overrides: `?holiday=1` forces it on, `?holiday=0` off. Rewards and the streak run whenever the event does; the look follows the **Holiday skin** setting (on by default, in the settings part of the pause sheet while the event runs or once the frame is won).
- **Winter skin**: a winter night sky (deep navy → ice blue) in `buildBg()`, a frost rim on the board slab and frosted tile tops/corners, a screen-fixed snow layer (40–60 flakes by width, 30 on phones; dots plus small six-pointed crystals, one pass at the end of `draw()` from a reused `Float32Array`), and thin accents — a snow pile behind each tower and the core, a twinkle, a frost ring outside the core's HP ring. Tower colours, enemies, tier stars, damage numbers and WEAK labels are drawn exactly as before. Turning the skin off rebuilds the normal background at once (`R.bg = null`) and removes the snow and accents.
- **Holiday streak (5 days)**: each UTC day of the event counts once when the player finishes all 3 daily quests or plays any run that reached wave 1. The 5th day pays +100💎 and unlocks the **Holiday frame** (a candy-cane board frame and a berry wreath round the core), once ever (`save.holiday.claimed`); the reward does not depend on the skin setting. The quest button shows `🎄 N/5` and the quest sheet a 5-dot holiday box only during the event; after Jan 5 nothing more is credited and the UI hides itself. Days from an earlier year's event do not count.
- **Fix**: lost background caches (GPU context loss) are now checked every 300 ms of wall time instead of every 45 frames, so a slow, large canvas no longer shows an empty board for over a second.
- **Save**: still v4; adds `settings.holidaySkin` (boolean, default on) and `holiday: { days, claimed }` (dates checked and de-duplicated, `claimed` only when `true`). v1–v4 saves load with nothing lost.

## v1.5.0 (first 15 seconds on desktop, wave-5 hook, daily quests + streak)

- **Desktop click coach**: on a mouse (`pointer: fine`) or a view ≥ 900 px wide, one 3 s card at the top of the board before wave 1 — *Click a tower → click an empty tile / Click a matching tower to merge* — once per save (`save.hints.clickCoach`). The first wave waits at least 3.2 s for it, any click or key closes it, and it sits inside the board, so it never meets the key bar. Phones never see it.
- **First fusion within 10 s**: on the first run, market slot 1 is a Yellow★1, so buying it (one click, `1` or a tap) is an instant Orange fusion with a starting Red; a bought tower of a guided colour replaces that guided summon, and the first colour fusion from any tutorial step ends the tutorial with the existing *Your towers fight on their own now!* toast. Measured in e2e: 2.7 s by the market path, 6.1 s by the guided merge → summon → summon → fuse path at a human pace on a phone.
- **Wave-5 badge**: right after wave 5 is cleared, a one-line toast — *Next boss in 5 waves · 💎N to the cheapest upgrade* (or *An upgrade is ready*) — using the game-over goal badge logic. Checked clear of the HUD at 390×844, 844×390 and 1280×720 in EN and KO.
- **Daily quests** (new set at UTC midnight): play 1 Daily Challenge run (+15💎), fuse towers 3 times (+15💎), reach wave 5 (+20💎). Each pays once, the moment it is done. Finishing all three is a streak day; every 3rd day in a row pays +50💎 and refills the **restore ticket** (max 1), which covers one missed day automatically. With no ticket, or after a longer gap, the streak quietly starts again — no penalty toast. The 📋 *Quests* button sits in the pause menu and on the game-over sheet; its sheet shows the progress bars, the UTC countdown, the streak pips, the ticket and one *Today's ranking* button that opens the 🏆 ranking on the Daily tab (no login).
- **Save v4**: adds `quests` (validated field by field); v1–v3 saves migrate with nothing lost.

## v1.4.0 (desktop controls, D1 goal badge, optional online ranking)

- **Mouse play without dragging** (`pointer: fine` or a view ≥ 900 px wide): click a tower to select it, then click an empty tile to move it or a matching tower to merge / fuse. A non-matching tower just becomes the new selection (no accidental swaps). Dragging works as before, and phones keep their tap-to-inspect behaviour.
- **Hover feedback**: the tower under the mouse shows its range circle; with a tower selected, hovering another one shows the same merge preview as a drag (glowing targets, result icon and `R★1 + Y★1 → O★1` label), and hovering an empty tile previews the conduit links.
- **Keyboard**: `1`–`3` buy a market slot, `4` / `S` summon, `Space` fights the next wave in the break or pauses during a wave (and resumes from the pause menu), `R` rerolls the market, `A` toggles AUTO-WAVE, `Esc` cancels the selection, `F` changes speed, `N` / `P` / `M` as before. A small translucent key bar sits in its own strip under the board (mouse + landscape ≥ 900 px only; the board is laid out above it, so it never covers a tile) and is hidden on phones.
- **Right-hand intel**: a *Next: wave N* row (boss name + icon, or the next wave's crest and the tower it is weak to) that stays visible during the break on desktop, plus a *Grid links* summary (AMP / REL / MNT modules and conduit count).
- **D1 goal badge** on the pause and game-over sheets: one line with the nearest shard goal (`Attack +8%: 💎12 more`, or *Ready to buy*) and a live *Daily resets in h:mm:ss* countdown.
- **Optional online ranking** (shared Supabase table, `game_slug: 'chroma-frontier'`, modes `map:ring` / `map:cross` / `map:twin` / `daily`, score = wave): a 🏆 Ranking sheet from the pause menu and the game-over sheet (mode tabs, Top 20, mode badges, your local best), and a nickname form at the **final** game over only — a game over that still offers a revive shows no form (a revive would raise the wave after a row that can never be updated), only an explicit *Post to ranking (ends the run)* button. One post per run, Skip always available, nothing is sent before *Post*, the last nickname is remembered (`chroma-frontier.lb.nick`). Requests are made only with the real SDK outside `isOfflineMode`, or on the owner's portal `mhsssshin.github.io` (`OWN_SITES` in `src/leaderboard.ts`; the portal build has no SDK), and only while `navigator.onLine`; the stub elsewhere (`?nosdk=1`, other sites) shows *Ranking unavailable · Your best: N*. Every call has a 3.5 s timeout and never throws or blocks the game. QA flag: `?test=1&lb=on` forces the online path for the mocked e2e tests.

## v1.3.2 (top-bar HUD on phones)

- **The wave pill stopped spilling over its neighbours.** On a 390-wide phone the `Wave 5 · BOSS` / `웨이브 5 · 보스` pill was a flex item that shrank below its text, so the label ran out of the rounded border and printed across the core-HP pill. HUD items now keep their own content width (no shrink), the label is never truncated, and the type scale is capped against the viewport (`#hud { font-size: min(1em, 3.4vw) }`), so `Wave 100 · BOSS` and `웨이브 100 · 보스` stay inside the pill down to 320 px.
- **Portrait wave progress moved onto the pill itself** as a thin underline (yellow→red gradient), which frees the ~36 px the inline bar used to take and is still readable mid-wave.
- **AUTO-WAVE chip is compact in portrait** (`AUTO: ON` / `자동: 켜짐` instead of `AUTO-WAVE: ON` / `자동 웨이브: 켜짐`); desktop keeps the long label.
- **Sound and pause buttons** keep a fixed tap size (`2.2rem`) independent of the HUD text scale.
- Verified at 390×844, 360×640, 412×915 and 320×568 (EN + KO, waves 1/5/15/100/1000 — 18 px of clearance left in the worst case), 844×390 and 720×360 landscape, and 1280×720: no pill content wider than its box, no overlap, nothing past the screen edge. New e2e `v1.3.2 HUD: the Wave/BOSS pill never overflows …`.

## v1.3.1 (first 60 seconds + D1)

- **First-run goal card**: the very first run opens one 3-step card (grey invaders → the Prism Core, same colour = upgrade / different colour = evolve, drag to merge) with today's Daily Challenge underneath. The wave countdown is frozen (`prepPaused`) while it is up, a tap closes it immediately, otherwise it leaves after 3 s, and the guided finger starts only afterwards.
- **Waves 1-2 cannot end the run**: the first time the core would drop below 1 HP in wave 1 or 2 it is healed to 25%, shielded for 5 s (visible ring) and the run continues — once per run. The walk-in burst of the opening waves is also clamped so portal → core always stays ≥ 4 s.
- **Teaching beats**: the first colour fusion (Orange / Green / Purple) shows a 5 s "your towers fight on their own now" note once per save, and clearing wave 3 says you are ready.
- **D1 / save hardening**: `SDK.data` reads fall through to `localStorage` (and mirror the account copy back), and every write goes to both stores, so progress survives an anonymous or cookie-blocked environment. A restored save greets with a 1.2 s "welcome back · best wave N" toast, and the first load of a session opens the Daily Challenge card one tap before the first wave.

## v1.3 (Iron Grid: conduit synergies, market, locked tiles, blueprints)

- **Support modules** (they merge ★1→★5 like towers, never attack, and feed their 4 up/down/left/right neighbors):
  - **AMP (Chroma Amplifier):** neighbors attack +20% → +65% faster, and they paint foes 2× faster. Stacks with the White aura.
  - **REL (Spectrum Relay):** copies each adjacent tower's element (Red splash, Blue slow, Yellow chain, Orange stun, Green shred, Purple pull) onto the other adjacent towers' shots at 35% → 75% power. It only reaches one step and only reads attack towers, so two relays side by side can never feed each other in a loop.
  - **MNT (Chroma Mint):** +12 → +60 gold at every wave clear, +15% for each adjacent ★3+ tower.
  - Glowing **conduit beams** link a module to the towers it feeds. While you drag, a dashed preview shows the beams the unit would join, plus the merge result (`R★1 + Y★1 → O★1`, `★2 + ★2 → ★3`).
- **3-slot tactical market** above Summon: two weighted slots (towers / modules) and a rare slot that merges or fuses with your board right away, or a Prism Joker. It refreshes every wave clear, with 1 free reroll per wave, then gold (15 + 3×wave) or a rewarded reroll (between waves only). Prices follow the quick-summon price, and a market buy raises it the same way a summon does. Quick Summon is unchanged.
- **Locked prism tiles:** 3–4 outer cells per map start locked. Tap one to unlock it for 80 / 160 / 280 / 400 gold, or with a rewarded ad (between waves, at most 2 per run). Unlocked tiles give +15% damage.
- **Smart prep (AUTO-WAVE):** waves 1–2 always start on their own. From wave 3 the toggle (top of the right panel, or the HUD in portrait) can hold each break until **FIGHT WAVE**. It is saved, and ON by default (6 s breaks).
- **Blueprints (11: 8 towers + 3 modules):** cards drop from boss chests (waves 5/10/15…) and missions. Duplicates level a tower or module permanently (Lv.1→10, +6% stats per level, golden halo at Lv.5 and prism halo at Lv.10). Upgrades cost cards plus shards.
- **Meta and cards:** new upgrades `luckyMerge` (3–15% chance that a merge jumps one extra tier, using the seeded RNG so the daily stays fair) and `marketSlot` (2 free rerolls per wave). Six Grid skill cards: Wide Amplifier, Relay Boost, Critical Interest, Lucky Star, Locksmith, Flux.
- **Ads (same safety rules as v1.2):** new rewarded spots are Market Reroll, Tile Unlock and Supply Drop (replaces the free Joker: a tower at the board's average tier or a Joker, every 3 waves), plus x2 Shards & Blueprints. Every rewarded button has the video icon and an `Ad` badge. Each sits next to an equal-size gold or close button. Under Basic Launch / no fill, `rewardedOrFree` still grants the first offer and then removes ad buttons.
- **Save v3:** a v1/v2 save migrates with nothing lost (shards, upgrades, missions, maps, daily streak, settings). It gains `blueprints` and `settings.autoWave`.
- **Tooling:** `npm run font` / `npm run build` find a working Python (`scripts/py.mjs`), because on Windows `python3` is often the Store stub. `npm run balance` runs on Windows (file URL import). The bot now shops, places modules and unlocks tiles, and the report adds gold checkpoints (`NOGRID=1` = v1.2 behaviour).

## v1.1.1 (mobile rendering fix)
- Fixed a mobile-portrait rendering corruption seen on Android (Galaxy Z Fold7, CrazyGames): every frame now starts from a cleared, opaque canvas; offscreen caches (board background, enemy sprites) are checked and rebuilt after a GPU context loss / tab switch / fold-unfold.
- Layout re-runs on every resize source (window, visualViewport, orientation, ResizeObserver, DPR change, per-frame size check); canvas backing store capped for big foldables.
- Center banners (Wave N, BOSS DOWN!, boss phases) are queued so they never overlap and are scaled to stay inside the board.
- Portrait: board keeps the portal/core on screen and sits with the recipes as one block (less empty space above the board).
- New e2e checks: 5 phone/foldable viewports inside a CrazyGames-style iframe resized after load, and a mid-game fold/unfold + cache-loss + BOSS DOWN/next-wave banner test with pixel sampling.

## v1.2 (first-impression / quality pass)
- **Opening minute**: wave 1 is 14 foes at a ~0.57 s spawn gap and 4 of them are already on the road when it starts (was 8 foes at 1.0 s), so the first screen is never empty.
- **Readable combat**: damage is merged per foe over 0.55 s and chip damage under 6 % of a foe's max HP is not printed on its own (WEAK!/RESIST still shows once per foe), stronger hit flash, micro-shake and gold coin sparks, enemies drawn ~10 % larger.
- **Right-hand intel panel**: next boss + how many waves away, foes left this wave, the wave's weakness pair and a kill combo gauge fill the column that used to be empty during combat.
- **Skip moved into the HUD** (it used to sit over the top lane).
- **Music**: the 3-note arpeggio loop is replaced by a 32-bar (~68 s) multi-track sequence (pad, walking bass, echoed lead, drums) with a boss layer (16th bass, brass stabs, busier hats); SFX levels normalized and the SDK mute path kept.
- **No dead ad buttons on Basic Launch**: when a rewarded ad cannot be served the first offer is granted free and ad CTAs are withdrawn for the session (adblock still shows the greyed button + reason). The game-over sheet offers a free revive in that state.
- **D1 hook**: the game-over sheet shows today's Daily Challenge card (date, map, modifiers, seed, today's best, streak, +40 shards) with a one-tap entry.
- Covers rebuilt around a giant crowned boss + merge explosion + board with towers (readable at 250 px), both preview videos re-recorded; e2e 26 → **32 checks**.

## What's new in v1.1 (depth & replay)

| Player-facing feature | What it does |
|---|---|
| **Color crests (affinity)** | From wave 3 many invaders wear a Red/Blue/Yellow crest. They **resist their own color (×0.5)** and are **weak to the opposite mix (×2)**: Red ◀ Green, Blue ◀ Orange, Yellow ◀ Purple. Damage numbers show `123!` + "WEAK!" or a grey "RESIST". Every wave has a dominant crest, so you plan which secondaries to fuse instead of merging anything. |
| **Wave preview** | During the break the tray under the grid shows the *next* wave, with crests and a "◆ ◀ tower" badge naming its weakness. |
| **New enemies** | **Bubble** (glass shield: lightning breaks it 3× faster), **Splitter** (pops into two fast minis: splash answers it), plus the existing armored Shell (Green melts armor) and flying Wisp (ignores pools). Waves 6 and 8 are signature waves that teach Splitters and Bubbles. |
| **Boss mechanics** | Bosses rotate every 5 waves: **Grey King** summons minions at 60 % / 30 %; **Chroma Shifter** changes its crest color at 75 / 50 / 25 % (needs all three secondaries); **Bulwark** is armored and re-shields twice. HP bars show phase ticks; phases trigger banners. |
| **Build archetypes** | 31 skill cards (10 new) in 5 archetypes — Burn (Ignite, Wildfire), Frost (Frostbite, Deep Freeze), Chain (Conductor, Supercell), Prism (Prismatic, Adaptive, Resonance), Gold (Prospector) — with Common/Rare/Epic rarity ribbons. Cards from an archetype you already took show up more often, so runs snowball into different builds. |
| **Placement matters** | Each map has 2 golden **Prism tiles** (+35 % damage, +range). Resonance rewards rainbow neighbors. Paths that cut through the grid block cells and change which tiles reach the road. |
| **3 maps** | **Prism Ring** (start), **Crossing** (road through the middle; unlock: wave 10 on Ring; shards ×1.25), **Twin Gates** (two portals, two roads; unlock: wave 12 on Crossing; shards ×1.5). Best wave + 3 stars (waves 10/20/30) per map. Returning players land straight in their last map. |
| **Daily Challenge** | Same seeded run for everyone each day: map, two modifiers (Swift, Rich, Glass core, Color Tide, Armored, Lucky, Giant bosses, Frenzy) and identical waves/summons. Today's best, a day streak and **+40 shards for reaching wave 10** once per day (Day-1 retention hook). |
| **Missions** | 22 missions, 3 active at a time (e.g. "Mix two colors", "Defeat a boss", "Finish 15 foes with a weakness hit", "Break 10 shields", "Reach wave 10 on Twin Gates"), paying 10–90 shards. They complete mid-run with a toast and save instantly. |
| **Faster first minute** | Tutorial: merge the two Reds (< 5 s) → two guided summons that are always Yellow then Red → a guided **first color fusion (Orange) within ~30 s**. A one-time crest lesson pops up on the first crested wave. Waves 1–3 are short with 3 s breaks. |
| **"One more try" game over** | Shows best wave (NEW BEST badge), stars, **what killed you** (e.g. "Blue Bubbles") with a pointed counter tip, shards, mission progress bars, and the next map's unlock progress (or "New map unlocked!"). |
| **Meta** | New upgrade **Starter Pick** (an extra skill pick after wave 2). |

## Run / build

```bash
npm install
npm run dev          # http://localhost:5173  (real SDK runs in "local" mode on localhost)
npm run build        # typecheck -> dist/ -> release/chroma-frontier-web-v1.8.0.zip
npm test             # headless Playwright QA against dist/ (needs `npx playwright install chromium`)
npm run balance      # bots play the real simulation (casual + reasonable), prints the wave distribution per meta level/map
```

`npm test` takes ~6 min (the 75 s soak included). In a sandbox with a 5-minute command limit run it in chunks: `RANGE=1-24 npm test` / `RANGE=25-47 npm test`, or `ONLY='^(boots|tutorial)' REPORT=/tmp/r1.json npm test`.

Useful URL flags (dev/QA only):

| Flag | Effect |
|---|---|
| `?nosdk=1` | Skip the CrazyGames SDK and use the built-in stub (fake 1.4 s ads) |
| `?adfail=1` | Stub: every ad returns `adError: unfilled` |
| `?adblock=1` | Stub: `hasAdblock()` → true, ads error with `adblock` |
| `?muteAudio=true` | Force the SDK mute setting |
| `?test=1` | Expose `window.__cf` hooks used by the e2e tests |

Without `?nosdk`, the game waits for `SDK.init()`. It uses the real SDK on `crazygames` and `local` environments and falls back to the stub anywhere else (on foreign domains `init` resolves to `disabled` after ~7 s).

### Asset pipeline (already run; outputs are committed)
- `node scripts/render_hires_art.mjs ../ChromaFrontier/art` renders the original SVG unit art and logo at 2x/6x into `art/source/hires/`.
- `npm run atlas` packs `public/assets/units.png` (2x sprites), `fx.png`, `finger.png`, `gem.png`, `logo.png`.
- `npm run font` subsets Jua to the glyphs in `src/i18n.ts` (2.1 MB TTF → 60 KB WOFF2). Re-run it after editing Korean strings.
- `node scripts/make_covers.mjs` renders the store covers into `store_assets/`.
- v1.8 preview videos (current): `npm run build && npm run preview:v18` records real 30 fps gameplay of `dist` frame by frame on a virtual clock and writes `store_assets/preview_landscape_v18.mp4` (1280×720) and `store_assets/preview_portrait_v18.mp4` (720×1280), 14.5 s, silent H.264 yuv420p, faststart, each under 15 MB (needs ffmpeg on PATH).
- Preview videos (CrazyGames: 15–20 s, 1080p 16:9 + 2:3, no sound, static cover as opening frame): `node scripts/render_cover.mjs 1920 1080 /tmp/cover_l.png`, then `ROOT=release/single node scripts/record_preview_v13.mjs landscape /tmp/frames_landscape` (`ROOT=dist` when a build is present; virtual 30 fps clock over the `?test=1` hooks, ~90 s; deterministic, so it can be split with `FROM=0 TO=200`, `FROM=200 TO=400`, …), then `scripts/encode_preview.sh /tmp/cover_l.png /tmp/frames_landscape store_assets/preview_landscape_1920x1080.mp4 1920 1080`; same with `1080 1620` / `portrait`. `record_preview_v13.mjs` is the current (v1.3 Iron Grid) script; `record_preview_v12.mjs` and `record_preview.mjs` are kept for the older board. To only change the opening cover of an already-encoded preview (no re-record): `scripts/swap_preview_intro.sh store_assets/cover_landscape_1920x1080.png <old.mp4> store_assets/preview_landscape_1920x1080.mp4 1920 1080` (portrait: `cover_portrait_800x1200.png … 1080 1620`).

## Game design (implemented)

| | Color | Role | Attack |
|---|---|---|---|
| Primary | Red (fire) | AoE | Fireball, 3×3 splash |
| Primary | Blue (water) | Pierce + slow | Straight piercing beam, slows |
| Primary | Yellow (lightning) | Chain | Chains to 4 enemies |
| Secondary | Orange = R+Y | Chain blasts + stun | Each chain hop explodes and stuns |
| Secondary | Green = B+Y | Acid / debuff | Acid pool: DoT + armor melt, poison spreads on death |
| Secondary | Purple = R+B | Gravity / CC | Black hole drags enemies back along the path and deals DoT |
| Ultimate | White = secondary + its missing primary (or 2× max-tier primary) | Purify / buff | Periodic map-wide laser + haste aura for adjacent towers |
| Ultimate | Black = two different secondaries (or 2× max-tier secondary) | Execute | Kills non-bosses below a HP threshold; deals % current HP to bosses |
| Wildcard | Prism Joker | | Merges with anything: +1 tier |

- **Merges** need equal tiers (★1–★5). Same color tiers up; different colors fuse; prism merges make ultimates. While you drag, valid targets glow in the result color with a preview.
- **Loop**: instant start in wave 1 with two Red★1 already in the middle and a finger guide, so the first merge lands within 5 s and the first fusion within ~30 s. 4 normal waves + 1 boss ≈ 2.5–3 min per cycle. Endless scaling (HP ×1.16/wave, +3 %/wave extra from wave 8, steeper after wave 25). Enemy types: Blot, Dart (fast), Brick (tank), Shell (armored), Wisp (flying), Bubble (shield), Splitter (→ 2 Minis); bosses Grey King / Chroma Shifter / Bulwark rotate every 5th wave. From wave 3 most enemies carry a color crest (see v1.1 above).
- **Skill cards**: after every boss, pick 1 of 3 from **31 cards** in 5 archetypes with rarities; cards matching your towers and your archetypes show up more often.
- **Meta**: Chroma Shards at game over (wave×3 + bosses×10 + kills/12, ×map multiplier) plus mission and daily rewards → 9 permanent upgrades (attack, start gold, secondary-summon chance, core HP, summon discount, shard gain, head start, starter pick, Overdrive = 2x speed unlocked).
- **Chroma effect**: enemies are greyscale and get tinted (multiply-shaded) by the color of each hit; kills leave paint splats on the path.
- **Juice**: screen shake, hit-stop on merges and boss kills, merge flash/rings, damage numbers, particles, WebAudio-synthesized SFX and a generative music loop that intensifies during bosses.
- **UI**: icon-first; the recipe table (drawn sprites, not emoji) is always visible; English by default (Korean when the CrazyGames locale is `ko`, toggle in Settings); mute button; settings; pause.

## Monetization design (CrazyGames SDK ads only)

| Placement | Type | When / rule | Non-ad alternative |
|---|---|---|---|
| After each boss, before the skill pick | midgame | Natural break; we also enforce ≥ 3 min between midgames (the SDK enforces its own `adCooldown`) | — |
| Play again after game over | midgame | Skipped if a rewarded ad was watched in the last 30 s | — |
| Prism Joker | rewarded | Only in the between-wave break bar (never during combat), 2 min cooldown after use | Buy with gold (button always visible) |
| 2x speed for 3 min | rewarded | Break bar only; 1.5x is free | Overdrive meta upgrade unlocks 2x permanently |
| Skill reroll | rewarded | Once per skill pick | Reroll with gold |
| Take all 3 skills | rewarded | Once per run | — |
| Revive (push enemies back, core 50 %) | rewarded | Once per run, on the game-over screen | Revive with shards |
| x2 shards | rewarded | Once per game over | — |

Every ad: the UI is blocked with a spinner until `adFinished`/`adError`; the simulation is frozen and `gameplayStop` is sent; audio is muted only on `adStarted`. Rewards are given only on `adFinished`. `adError` shows a toast and the game continues (unfilled/adblock/cooldown). With an adblocker, rewarded buttons are greyed with a notice and the game is otherwise fully playable. Rewarded buttons use a video icon and the same size as their alternatives. No other ad networks, links, purchases or logins.

## CrazyGames upload checklist

Technical (verified, see `tests/QA_CHECKLIST.md`):
- [x] SDK v3 script in `<head>`, `await SDK.init()`; `loadingStart/Stop`; `gameplayStart` on reaching play, `gameplayStop` on pause/skill pick/game over/ads; `happytime` on boss kills.
- [x] `muteAudio` setting respected and listened to; in-game mute can't override it.
- [x] Progress (shards, upgrades, settings, tutorial, map bests, missions, daily state) saved with `SDK.data` (localStorage fallback off-platform). v1.0 saves migrate in place (same key, `v: 2`), corrupt values are sanitized.
- [x] Lands directly in gameplay (no menu, 0 clicks); onboarding is in-game, visual, skippable.
- [x] Works with adblock; ads only via SDK; unfilled ads handled.
- [x] Relative paths only; 10 files; 599 KB; no external requests except the SDK.
- [x] No midgame ad in the first 3 minutes of a session (and ≥ 3 min between midgames); the meta "starter pick" after wave 2 never shows an ad.
- [x] 16:9 iframe sizes (800×450 → 1920×1080), mobile portrait/landscape, touch + mouse + keyboard; no Ctrl+W bindings, `Esc` only cancels a tower selection (nothing is lost if the browser takes it to leave fullscreen); `user-select:none`, context menu blocked, no page scroll.
- [x] English UI; Korean selected from the SDK locale; no custom fullscreen button; no cross-promotion; PEGI-12 friendly (cartoon, no blood).
- [x] Pause on tab hide / blur, plus an iOS `AudioContext.resume()` on `touchend`.

What **you** need to do in the [Developer Portal](https://developer.crazygames.com/):
1. Create the game → upload `release/chroma-frontier-web-v1.8.0.zip` as **HTML5** (index.html at the zip root) or the single-file build `release/chroma-frontier-single.html` (built with `npm run build:single`, which also runs `scripts/single_check.mjs`).
2. Settings: orientation **both**, mobile **yes**; **Progress save: "Yes, using the Data module"**.
3. Paste the description/controls/tags from `store_assets/listing.md`; upload the 3 covers (1920×1080, 800×1200, 800×800) and the 2 preview videos (`preview_landscape_1920x1080.mp4`, `preview_portrait_1080x1620.mp4`).
4. Record 2 preview videos (15–20 s, no sound, no cursor): landscape 1080p 16:9 and portrait 1080p 2:3. Tip: play at 1.5x, show a merge → fusion → boss kill → skill pick.
5. Use the **Preview / QA tool** to check SDK events, ads (demo ads), and saves; then submit.
6. The game starts in **Basic Launch** (ads disabled: our ads fail gracefully with `adsDisabled`, so nothing freezes and no reward is given). If the metrics are good it moves to **Full Launch**, where midgame/rewarded ads earn revenue share.

## Project layout

```
index.html            SDK script + DOM shell
src/main.ts           boot, layout, input (drag & drop), HUD, modals, ad flows, game loop
src/sim.ts            pure deterministic simulation (no DOM): grid, merges, waves, combat, cards
src/render.ts         Canvas 2D renderer + procedural enemy art + juice
src/data.ts           colors, recipes, affinity, tower/enemy/boss stats, 31 skill cards, maps, daily modifiers, missions, 9 meta upgrades
src/sdk.ts            CrazyGames SDK v3 wrapper + local stub
src/audio.ts          WebAudio synthesized SFX + generative music
src/save.ts, i18n.ts  persistence, EN/KO strings
scripts/              atlas, font subset, hi-res art render, covers, zip, balance bot, preview recorder
tests/                Playwright e2e (32 checks), QA checklist, reports
store_assets/         covers, preview videos, logo, listing text
release/              upload-ready zip + single-file build (bundle_single.py)
```

## Credits & licenses
- Unit, effect, finger and logo art: from the author's own *Chroma Frontier* repository (mhsssshin/ChromaFrontier).
- Font: **Jua** (© 2018 The Jua Project Authors), SIL Open Font License 1.1 (`public/assets/Jua-OFL.txt`, shipped in the build).
- Enemy art, board, UI icons, sounds and music: generated in code for this project.
