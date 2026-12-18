# Improvements & Backlog

로롱(AI)이 게임 검수·트렌드 분석 중 발견한 버그, 품질 저하 요소, 타 게임 벤치마크 아이디어를 적립하는 파일입니다. Claude Code로 개발하거나 스토어를 갱신할 때 참고용으로 읽고, 항목을 처리하면 `✅ 반영 완료`로 옮겨 날짜와 커밋을 남깁니다.

- 형식: `- **[P1]** 한 줄 제목 — 증상·근거 → 원하는 결과. (발견 YYYY-MM-DD)`
- `P1` 심사 반려·이탈로 이어지는 것 / `P2` 체감 품질 / `P3` 있으면 좋은 것
- 확실한 근거가 있는 사실만 적고, 직접 확인하지 않은 추정은 "확인 필요"로 표시합니다. 같은 내용은 중복으로 적지 않습니다.

## 🐛 버그 / 품질 저하 (Bugs & Quality Issues)

- **[P1] 데스크톱(`05/20`) 전환율·플레이타임 병목 — 마우스/키보드 전용 UX·호버 피드백·단축키 보강** — 12/11–12/17 실측 데스크톱 평균 `8m50s`(2점, 3점 기준 `11m0s`) · 전환율 `41.51%`(1점, 2점 기준 `50.00%`) · CTR `0.49%`(2점 `0.51%` 직전). 모바일(`10/20`) 대비 데스크톱은 터치 드래그 중심 조작이 마우스에서 덜 직관적이고 첫 60초·10분 이탈이 크다 → ① `pointer: fine` / 와이드 뷰(`>=900px`)에서 드래그 외 **클릭 선택→클릭 배치/합치기** 및 **키보드 단축키(`1~4` 슬롯, `Space` 웨이브 시작/일시정지, `R` 리롤, `A` 자동 웨이브, `Esc` 취소)**와 작고 겹치지 않는 하단 키 힌트 바 추가(모바일 숨김) ② 마우스 호버 시 사거리 원·퓨전 미리보기(타워 위 호버 시 합체 결과 색·효과 즉시 표시)로 마우스 탐색감 강화 ③ 데스크톱 와이드 화면에서 다음 웨이브 속성·보스 예고 및 현재 시너지 요약을 캔버스와 겹치지 않게 표시해 전략 판단 지원. 목표: 데스크톱 전환율 `50.00%+`(2점), 평균 `11m00s+`(3점). (발견 2026-12-18)

- **[P1] 데스크톱 D1 리텐션 `0.00%` 개선 — 런 종료 시 다음 목표·리더보드 훅 노출** — 모바일 D1은 `11.77%`까지 상승했으나 데스크톱 D1은 `0.00%`(1점) → 게임 오버/일시정지 화면에 "다음 업그레이드/해금까지 남은 샤드 · 오늘의 챌린지 초기화 카운트다운" 1줄 배지를 추가하고, 아래 Supabase 선택형 리더보드(`game_slug: 'chroma-frontier'`)와 연계해 현재 맵 Top 10 진입 기준 웨이브를 함께 보여 재도전·재방문 동기를 만든다. (발견 2026-12-18)

## ✨ 재미·트렌드 아이디어 (Fun & Benchmark Ideas)

_아직 등록된 항목이 없습니다._
## 🎨 스토어 에셋 / QA 개선 (Store & QA Polish)

_아직 등록된 항목이 없습니다._

## 🏆 Supabase 공용 선택형 리더보드 연동 (`game_slug: 'chroma-frontier'`)

> **Claude Code 작업 지시**: 아래 스펙대로 이 게임에 **선택형 온라인 리더보드**를 구현한다. `public.leaderboards`는 로댕동 게임 여러 개가 함께 쓰는 공용 테이블이므로 `game_slug`는 항상 `'chroma-frontier'`만 사용한다. 새 테이블·새 Supabase 프로젝트·비밀 키(`service_role`, `sb_secret_…`)는 만들거나 넣지 않는다.

### 연결 정보

| 항목 | 값 |
| --- | --- |
| Project URL | `https://waevdbksckdgdnazmtkl.supabase.co` |
| REST Endpoint | `https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/leaderboards` |
| Publishable Key | `sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh` |

- 모든 요청 헤더: `apikey: sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh`, `Authorization: Bearer sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh` (클라이언트 공개용 publishable 키).
- 조회(GET): `?select=nickname,score,wave,created_at&game_slug=eq.chroma-frontier&order=score.desc,created_at.asc&limit=20` (쿼리 값은 `URLSearchParams`로 인코딩). 모드별로 보려면 `&mode=eq.map:ring`처럼 `mode` 필터를 추가한다.
- 등록(POST): `Content-Type: application/json`, `Prefer: return=minimal`, 본문 `{"game_slug":"chroma-frontier","mode":"map:ring","nickname":"...","score":12,"wave":12}` → 성공 시 HTTP 201. `id`·`created_at`은 보내지 않는다(DB 자동 생성).
- 예시:

```js
const BASE = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/leaderboards';
const KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';
const HEAD = { apikey: KEY, Authorization: `Bearer ${KEY}` };

// Top 20 (전체 모드 또는 특정 모드)
const q = new URLSearchParams({
  select: 'nickname,score,wave,created_at,mode',
  game_slug: 'eq.chroma-frontier',
  order: 'score.desc,created_at.asc',
  limit: '20',
});
// q.set('mode', 'eq.map:ring'); // 모드 필터 예시
const res = await fetch(`${BASE}?${q}`, { headers: HEAD }); // 200 → [{ nickname, score, wave, created_at, mode }, ...]

// 등록
await fetch(BASE, {
  method: 'POST',
  headers: { ...HEAD, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
  body: JSON.stringify({ game_slug: 'chroma-frontier', mode, nickname, score: wave, wave }),
}); // 201 → 성공
```

### 테이블 스키마 (`public.leaderboards`)

| 컬럼 | 타입 | 기본값 | 이 게임에서 |
| --- | --- | --- | --- |
| `id` | `int8` PK (auto-increment) | — | 자동 |
| `created_at` | `timestamptz` | `now()` | 자동 (동점 시 먼저 달성한 기록이 위) |
| `game_slug` | `text` | — | **`'chroma-frontier'` 고정** |
| `mode` | `text` | `'default'` | `'map:<mapId>'` 또는 `'daily'` (아래 매핑) |
| `nickname` | `text` | — | 1~20자 (trim 후) |
| `score` | `int8` | `0` | 랭킹 점수 = `game.wave` |
| `wave` | `int4` | `0` | 도달 웨이브 = `game.wave` |

### RLS 권한

- `SELECT`: `public` 허용 (누구나 조회)
- `INSERT`: `public` 허용 (누구나 등록)
- `UPDATE` / `DELETE`: 정책 없음 → **불가**. 등록한 행은 수정·삭제할 수 없으므로 런당 1회만 INSERT하고 클라이언트에서 입력을 검증한다.

### 크레이지게임즈 심사 규정 (필수)

1. **선택형 등록** — 런 종료(게임 오버) 때만 등록 폼을 보여 주고, 원하는 유저만 닉네임(1~20자)을 입력해 등록하거나 **건너뛰기(Skip)** 할 수 있다. 닉네임을 입력해 제출하기 전에는 아무것도 전송하지 않는다. 마지막에 쓴 닉네임은 `localStorage`(예: `chroma-frontier.lb.nick`)에 기억해 다음에 미리 채워 준다. 이메일·소셜 등 외부 로그인 UI는 넣지 않는다.
2. **순위표 조회** — 타이틀 대신 쓰는 진입 화면(일시정지/설정 모달)과 게임 오버 결과 화면에서 Top 랭킹(`score` 내림차순)을 볼 수 있는 UI를 둔다. 데스크톱 1280×720, 모바일 세로(390×844)·가로(844×390)에서 레이아웃 겹침·넘침이 없어야 한다.
3. **오프라인/오류 폴백** — CrazyGames `window.CrazyGames.SDK.game.isOfflineMode`가 `true`이거나(`init()` 이후 확정되는 불리언), 네트워크 단절(`navigator.onLine === false`), 요청 실패(비 2xx·타임아웃) 시 게임이 멈추거나 콘솔 에러를 내지 않고 **로컬 최고 기록만** 표시한다. 리더보드 요청 때문에 게임 루프·결과 화면이 기다리면 안 된다.
4. **고지 문구** — 등록 폼 아래에 "닉네임과 점수만 선택적으로 저장됩니다." 같은 짧은 안내를 EN/KO로 넣는다.

### 데이터 매핑 (웨이브/스코어·모드)

- `game_slug`: `'chroma-frontier'` 고정.
- `mode`: 데일리 챌린지(`S.daily === true`)는 `'daily'`, 일반 런은 `'map:' + game.map.id` → `'map:ring'` / `'map:cross'` / `'map:twin'`. 맵마다 적 체력·해금 난이도가 달라 한 줄에 섞지 않는다. 순위표 UI에서는 모드(맵) 필터 탭을 두거나 행마다 모드 배지를 표시한다. 그 외 값은 쓰지 않는다.
- `wave`: `game.wave` (도달 웨이브, 1 이상 정수).
- `score`: `game.wave` — 랭킹 1차 기준. 같은 웨이브 동점은 먼저 달성한 기록(`created_at.asc`)이 위. 합성 점수(예: `wave * 10000 + kills`)가 필요하면 쓸 수 있지만, 표시와 정렬이 어긋나지 않도록 **웨이브를 그대로 `score`와 `wave`에 저장**하는 것을 기본으로 한다. 표에는 `Wave N`으로 표시.
- 로컬 최고 기록: 일반 런은 `save.maps[game.map.id].best`, 데일리는 `save.daily.best`, 전체 최고는 `save.best` — 오프라인 폴백과 "내 최고" 표시에 사용.
- 등록 시점: `onGameOver()` → `showGameOver()`의 최종 게임오버에서 런당 1회. **부활이 남아 있는 첫 게임오버(`canRevive === true`)에서는 등록 폼을 띄우지 않는다** — 부활하면 웨이브가 더 올라가고 UPDATE가 불가능해 낮은 기록이 먼저 INSERT될 수 있기 때문. 부활하지 않고 '다시 하기' 등으로 런을 끝내거나, 부활 후 두 번째 게임오버(`game.revived === true`, `canRevive === false`)에서만 노출·등록한다. 같은 런에서 재표시 금지(세션 플래그 예: `S.lbDone`, `newRun()`에서 초기화).
- 검증: 닉네임은 `trim()` 후 1~20자(제어문자 제거, 20자 초과는 자르거나 거절), 빈 값이면 등록 버튼 비활성. `wave`·`score`는 1 이상의 안전한 정수. 클라이언트 점수라 위조 가능하지만 서버 검증이 없으므로 별도 우회 시도 없이 주석으로 남긴다.

### 구현 가이드 (이 저장소 기준)

- **네트워크 모듈**: `src/leaderboard.ts`에 상수(`BASE`, `KEY`, `GAME_SLUG`), `fetchTop({ mode? , limit = 20 })`, `submitScore({ mode, nickname, wave })`, 오프라인 판정을 둔다. 모든 `fetch`는 `AbortController`로 3~4초 타임아웃을 걸고 `try/catch`로 감싸 실패 시 throw하지 않고 `{ ok: false }` 같은 값만 돌려준다(콘솔은 `console.warn` 한 줄까지만).
- **오프라인 판정**: `src/sdk.ts`의 `SdkLike.game`에 `isOfflineMode?: boolean`을 추가하고(공식 SDK v3는 `init()` 후 `window.CrazyGames.SDK.game.isOfflineMode`를 제공, 실행 중 고정), `SdkWrap`에 `get offline()`을 노출한다. `SDK.offline || navigator.onLine === false || !SDK.real`(스텁·`?nosdk=1`)이면 요청 자체를 하지 않고 로컬 기록만 보여 준다. 리더보드 조회는 비동기로 호출하고 게임 시작을 막지 않는다.
- **순위표 UI**: 이 게임은 DOM 모달 헬퍼 `openModal(html, bind)`·`closeModal()`·`toast()`·`t()`/`tf()`를 쓴다. 같은 패턴으로:
  - 조회: 일시정지 모달(`showPause()`)의 버튼 줄에 "🏆 랭킹" 버튼을 추가 → `showLeaderboard()` 모달(Top 20: 순위·닉네임·`Wave N`·모드 배지, 모드 필터, 내 최고 기록, 새로고침/닫기). 게임 오버 모달에서도 랭킹 보기 버튼을 둔다. 로딩 중 문구 / 실패 시 "지금은 불러올 수 없어요 · 내 최고 기록: N" 폴백.
  - 등록: 최종 게임오버 모달(`showGameOver()`)의 버튼 줄 위에 닉네임 입력(`maxlength=20`, 저장된 닉네임 미리 채움) + [등록] + [건너뛰기] + 고지 문구를 넣는다. 등록 성공 시 "등록 완료!" 토스트 후 폼을 닫고, 실패 시 "온라인 등록에 실패했어요. 기록은 기기에 남아 있어요." 후 건너뛰기와 똑같이 진행에 지장 없이. `showGameOver()`가 여러 번 다시 그려질 수 있으므로(보상형 2배·청구 등) 이미 등록/건너뛴 런이면 폼을 다시 띄우지 않는다.
- **문자열**: `src/i18n.ts`의 `EN`·`KO`에 키 추가(예: `lbTitle`, `lbRank`, `lbNick`, `lbSubmit`, `lbSkip`, `lbNotice`, `lbLoading`, `lbOffline`, `lbSent`, `lbFail`, `lbMyBest`, `lbEmpty`, `lbModeAll`). 주석대로 한국어 문자열을 추가한 뒤 `npm run font`로 Jua 서브셋을 다시 만들어야 새 글자가 번들 폰트에 들어간다.
- **레이아웃**: 데스크톱 1280×720과 모바일 세로·가로에서 기존 모달 시트(`#sheet`, 스크롤)를 따라 겹침·넘침 없이 표시. 기존 e2e HUD/레이아웃 테스트를 깨지 않는다.
- **번들·체크 스크립트 주의**: `scripts/bundle_single.py`는 SDK URL·w3.org 외의 모든 `https?://` 문자열에서 빌드를 중단하고, `scripts/single_check.mjs`는 `sdk.crazygames`·`localhost:4503` 외의 요청을 기록한다. Supabase URL을 허용 목록에 추가해야 단일 HTML 빌드·검사가 통과한다(그리고 `?nosdk=1&test=1`에서는 위 오프라인 판정으로 요청 자체를 하지 않게 한다).
- **테스트**: `npm test`(e2e)에 리더보드 시나리오 추가 — 오프라인/스텁에서 등록 폼 없이 또는 Skip으로 진행, 외부 요청 0건, 네트워크 실패 시 콘솔 에러 없이 폴백 문구, 같은 런 재등록 불가, 부활 전 게임오버에서는 폼 미노출. 기존처럼 `npm run typecheck` + `npm test` 전부 통과 유지.
- **금지**: UPDATE/DELETE 요청, 다른 `game_slug` 사용, 테이블·RLS 변경, 로그인 UI, 등록 강제(스킵 불가), 게임 진행을 막는 동기 대기, 시작 시 자동 등록.

## ✅ 반영 완료 (Done)

- **상단 Wave·BOSS 알약이 옆 코어 HP와 겹침 (v1.3.2)** — MH 실플레이 제보: 390×844 모바일에서 `Wave 5 · BOSS`(한국어 `웨이브 5 · 보스`) 알약이 칸을 넘어 `10/10` 코어 HP 위로 글자가 찍혔습니다. 원인은 `#hud`가 flex row인데 알약이 `flex-shrink: 1` 기본값이라 390px에서 필요한 폭(약 430px)보다 줄어든 채 `white-space: nowrap` 텍스트만 밖으로 흘러나온 것 — `#hud > * { flex: 0 0 auto }`로 각 요소가 제 콘텐츠 폭을 지키게 하고, HUD 글자 크기를 `min(1em, 3.4vw)`로 뷰포트에 물려 `Wave 100 · BOSS`·`웨이브 100 · 보스`도 320px까지 알약 안에 들어오게 했습니다(최악 여유 16.8px). 세로 화면에서는 웨이브 진행 바를 알약 하단 3px 밑줄로 옮겨 가로 36px를 회수하고, AUTO-WAVE 칩은 `AUTO: ON`/`자동: 켜짐`으로 줄였으며(가로 화면은 기존 문구 유지), 사운드·일시정지 버튼은 HUD 글자 크기와 무관한 `2.2rem` 고정 탭 크기로 뒀습니다. 검증: `npm run typecheck` + `npm test` 48/48(신규 e2e `v1.3.2 HUD …` 1건, 390×844·360×640·320×568 × EN/KO × 웨이브 5·100), 스크린샷 7종 콘솔 에러 0. (2026-12-17)

- **첫 60초 이탈 차단 (v1.3.1)** — 증상(방문→1분 플레이 65.7%, 전환 31.51%, Bottom 20%)에 대해 ① 첫 런에만 3초 목표 카드(회색 침략자→프리즘 코어 / 같은 색 = 강화 · 다른 색 = 진화 / 드래그해서 합치기)를 띄우고 떠 있는 동안 웨이브 카운트다운을 `prepPaused`로 정지 — 탭하면 즉시 닫히고 손가락 튜토리얼(`S.tut = 1`)은 카드가 닫힌 뒤 시작(`src/main.ts` `showIntro`/`closeIntro`) ② 웨이브 1–2는 실패 불가: 코어가 1 미만이 되면 25% 회복 + 5초 무적(코어 주변 링), 판당 1회(`src/sim.ts` `coreGuardUsed`/`coreInvulnT`, `render.ts` `drawCore`) ③ 오프닝 워크인 버스트를 `maxS`로 클램프해 포털→코어 4초 이상 보장(링 맵 실측 첫 피격 12.2초, `startWave`) ④ 첫 색 퓨전(O·G·P)에 "이제 타워가 알아서 싸워요!" 5초 안내 1회, 웨이브 3 클리어에 "준비 완료!" 토스트(`src/main.ts` `handleEvent`). 검증: `npm run typecheck` + `npm test` 47/47 통과(신규 6건), 단일 HTML 1,003.7KB(+9.9KB, 폰트 서브셋 +2.5KB 포함 — 목표 +8KB를 1.9KB 초과했지만 전체 대비 1% 미만), 1280×720·390×844·EN 카드 스크린샷 콘솔 에러 0. (2026-12-17, `0a6ca5f`)

- **D1 개선 — 진행 저장 이중화 + 재방문 훅 앞당김 (v1.3.1)** — `src/sdk.ts` `getItem`: `SDK.data`가 null이면 `localStorage`로 폴백하고, 계정 사본을 읽으면 로컬 미러도 갱신. `setItem`: SDK와 localStorage에 이중 기록(둘 다 실패해야 유실). `src/main.ts`: 부팅 시 복원된 진행(`runs`/`best`/`shards`/`upg`)이 있으면 1.2초 "다시 오셨네요 · 최고 웨이브 N" 토스트, 세션 첫 로드에서 데일리 도전 카드를 첫 웨이브 전에 1회 노출(첫 런은 목표 카드 아래, 재방문은 카드 본문) + `오늘의 챌린지` 버튼으로 한 탭 시작. 검증: 신규 e2e 2건(`v1.3.1 returning player …`, `v1.3.1 save storage …`) 포함 47/47 통과. (2026-12-17, `0a6ca5f`)

- **커버 3종을 일러스트 키아트로 교체** — CTR 0.5%(하위 20%)의 주 원인으로 본 평면 벡터 커버를 3D 네온 키아트(4색 프리즘 타워 + 크리스탈 보스, MH 승인 시안 `chromafrontier-cover-draft-16x9.png` 기준)로 교체했습니다. `cover_landscape_1920x1080.png` 1920×1080, `cover_portrait_800x1200.png` 800×1200, `cover_square_800x800.png` 800×800 실측 확인, 세로·정사각은 같은 톤으로 재구도 생성 후 정확한 픽셀로 맞췄습니다. 제목 `CHROMA FRONTIER`만 있고 부제·잡텍스트 없음, 250px 축소에서도 판독되는 고대비를 눈으로 확인했습니다. (2026-12-15)

- **v1.3 프리뷰 영상 2편 재녹화·교체** — v1.3 전용 녹화 스크립트 `scripts/record_preview_v13.mjs`를 추가하고 라이브 빌드(`release/single/index.html`)로 다시 녹화했습니다. 새 영상은 ★2+★2 서포트 병합(예고 라벨), Y★3+B★3 컬러 퓨전, 잠긴 코너 타일 골드 해금·건설, 3슬롯 마켓에서 ★2 MNT 모듈 구매와 컨듀잇 빔 점등, Bulwark 처치(BOSS DOWN), O★4+B★4 → White 얼티밋 퓨전을 담았습니다. `preview_landscape_1920x1080.mp4` 1920×1080 18.3초, `preview_portrait_1080x1620.mp4` 1080×1620 18.3초, 둘 다 30fps·무음·H.264 `yuv420p`·오디오 트랙 없음(ffprobe 실측). (2026-12-15)

- **`store_assets/listing.md` v1.3 동기화** — 설명·조작·태그에 Iron Grid 변경점(서포트 모듈 AMP/REL/MNT와 컨듀잇 빔, 3슬롯 전술 마켓과 리롤, 잠긴 프리즘 타일 해금, 블루프린트 Lv.1–10, AUTO-WAVE 토글)을 반영하고, 프리뷰 영상이 아직 v1.2 화면이라는 사실을 표에 명시. (2026-12-13, `c6c791e`)
- **v1.3.0 Iron Grid 배포·라이브 반영** — 서포트 모듈 3종(AMP/REL/MNT), 컨듀잇 시너지 빔, 3슬롯 전술 마켓, 잠긴 프리즘 타일, 블루프린트 11종, Save v3 마이그레이션. (2026-12-12, `6c35258`)
