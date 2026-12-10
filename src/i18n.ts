// Minimal text: the game is icon-driven. English default, Korean optional.
// NOTE: after editing Korean strings run `npm run font` to re-subset the Jua font.
export type Lang = 'en' | 'ko';
const EN = {
  wave: 'Wave', boss: 'BOSS', bossWave: 'Boss wave!', nextWave: 'Next wave', summon: 'Summon',
  joker: 'Joker', jokerDesc: 'Merges with anything', speed: 'Speed', boost: '2x speed · 3 min',
  paused: 'Paused', resume: 'Resume', settings: 'Settings', music: 'Music', sfx: 'Sound', language: 'Language',
  restart: 'Restart run', upgrades: 'Upgrades', playAgain: 'Play again', gameOver: 'Core shattered',
  reached: 'Reached wave', best: 'Best', shardsEarned: 'Chroma Shards', revive: 'Revive',
  reviveDesc: 'Push enemies back, core 50%', double: 'x2 Shards', pickSkill: 'Choose a skill',
  reroll: 'Reroll', takeAll: 'Take all', level: 'Lv', max: 'MAX', back: 'Back', close: 'Close',
  noAd: 'No ad available right now. Try again later!', adblock: 'Ads are blocked by an ad blocker.',
  adLoading: 'Loading ad…', rewardGot: 'Reward received!', tapResume: 'Tap to resume',
  dragHint: 'Drag to merge!', summonHint: 'Tap to summon', merged: 'Nice!', skip: 'Skip',
  nextRun: 'Applies to your next run', confirmRestart: 'Restart? Current run is lost.', yes: 'Yes', no: 'No',
  victory: 'Boss down!', coreHit: 'Core hit!', cooldown: 'Available again in', owned: 'Owned',
  recipes: 'Recipes', sameStar: 'same ★', on: 'On', off: 'Off', free: 'Free', or: 'or',
  upgAtk: 'Attack +8%', upgGold: 'Start gold +25', upgSecond: 'Mixed-color summon +4%', upgCore: 'Core HP +4',
  upgDiscount: 'Summon cost −4%', upgShard: 'Shards +12%', upgHeadstart: '+1 starting tower', upgOverdrive: 'Unlock 2x speed',
  c_inferno: 'Red blast area +25%', c_redfury: 'Red damage +30%', c_riptide: 'Blue slow stronger & longer',
  c_lance: 'Blue damage +30%', c_overcharge: 'Yellow chains +2 targets', c_storm: 'Yellow damage +30%',
  c_magma: 'Orange stun longer, dmg +25%', c_corrode: 'Green armor melt & acid +30%', c_horizon: 'Purple black hole bigger & longer',
  c_prismlight: 'White laser +40% & faster', c_voidhunger: 'Black execute threshold +5%', c_refund: 'Color fusion refunds gold',
  c_bounty: 'Kill gold +20%', c_bulk: 'Summon cost −12%', c_lucky: 'Mixed-color summons +8%', c_doubletap: '10% summons arrive at ★2',
  c_haste: 'All towers attack speed +12%', c_fortify: 'Core max HP +6 & heal 6', c_crit: '10% chance to crit x2.5',
  c_interest: 'Earn 6% interest each wave', c_scope: 'All towers range +12%',
  t_R: 'Fire · 3x3 blast', t_B: 'Water · piercing slow beam', t_Y: 'Lightning · chains 4', t_O: 'Magma · chain blasts + stun',
  t_G: 'Acid · armor melt, spreads', t_P: 'Gravity · black hole pull', t_W: 'Light · map laser + haste aura',
  t_K: 'Void · executes weak foes', t_J: 'Prism Joker · merges with any tower',
};
type Dict = typeof EN;
const KO: Dict = {
  wave: '웨이브', boss: '보스', bossWave: '보스 웨이브!', nextWave: '다음 웨이브', summon: '소환',
  joker: '조커', jokerDesc: '무엇과도 합쳐져요', speed: '속도', boost: '2배속 · 3분',
  paused: '일시정지', resume: '계속하기', settings: '설정', music: '음악', sfx: '효과음', language: '언어',
  restart: '다시 시작', upgrades: '강화', playAgain: '다시 하기', gameOver: '코어 파괴',
  reached: '도달 웨이브', best: '최고', shardsEarned: '크로마 샤드', revive: '부활',
  reviveDesc: '적을 밀어내고 코어 50% 회복', double: '샤드 2배', pickSkill: '스킬을 고르세요',
  reroll: '새로고침', takeAll: '모두 받기', level: 'Lv', max: 'MAX', back: '뒤로', close: '닫기',
  noAd: '지금은 광고가 없어요. 잠시 후 다시 시도해 주세요!', adblock: '광고 차단기로 광고가 막혀 있어요.',
  adLoading: '광고 불러오는 중…', rewardGot: '보상 획득!', tapResume: '눌러서 계속',
  dragHint: '끌어서 합치기!', summonHint: '눌러서 소환', merged: '좋아요!', skip: '건너뛰기',
  nextRun: '다음 판부터 적용', confirmRestart: '다시 시작할까요? 현재 판은 사라져요.', yes: '네', no: '아니요',
  victory: '보스 처치!', coreHit: '코어 피격!', cooldown: '다시 가능까지', owned: '보유',
  recipes: '조합표', sameStar: '같은 ★', on: '켜기', off: '끄기', free: '무료', or: '또는',
  upgAtk: '공격력 +8%', upgGold: '시작 골드 +25', upgSecond: '2차색 소환 확률 +4%', upgCore: '코어 체력 +4',
  upgDiscount: '소환 비용 −4%', upgShard: '샤드 획득 +12%', upgHeadstart: '시작 타워 +1', upgOverdrive: '2배속 해금',
  c_inferno: '빨강 폭발 범위 +25%', c_redfury: '빨강 공격력 +30%', c_riptide: '파랑 감속 강화·연장',
  c_lance: '파랑 공격력 +30%', c_overcharge: '노랑 연쇄 +2', c_storm: '노랑 공격력 +30%',
  c_magma: '주황 기절 연장, 공격력 +25%', c_corrode: '초록 방어 감소·산성 +30%', c_horizon: '보라 블랙홀 확대·연장',
  c_prismlight: '흰색 레이저 +40%·가속', c_voidhunger: '검정 처형 기준 +5%', c_refund: '이색 머지 시 골드 환급',
  c_bounty: '처치 골드 +20%', c_bulk: '소환 비용 −12%', c_lucky: '2차색 소환 +8%', c_doubletap: '소환 10%가 ★2',
  c_haste: '모든 타워 공속 +12%', c_fortify: '코어 최대 체력 +6·회복 6', c_crit: '10% 확률 치명타 x2.5',
  c_interest: '웨이브마다 이자 6%', c_scope: '모든 타워 사거리 +12%',
  t_R: '화염 · 3x3 폭발', t_B: '수류 · 관통 감속 빔', t_Y: '번개 · 4연쇄', t_O: '마그마 · 연쇄 폭발+기절',
  t_G: '산성 · 방어 감소, 전이', t_P: '중력 · 블랙홀 끌어당김', t_W: '빛 · 전체 레이저+공속 버프',
  t_K: '어둠 · 약한 적 즉사', t_J: '프리즘 조커 · 어떤 타워와도 합체',
};
export const DICTS: Record<Lang, Dict> = { en: EN, ko: KO };
let cur: Lang = 'en';
export function setLang(l: Lang) { cur = l; document.documentElement.lang = l; }
export function getLang() { return cur; }
export function t(k: keyof Dict | string): string { return (DICTS[cur] as Record<string, string>)[k] ?? (EN as Record<string, string>)[k] ?? k; }
