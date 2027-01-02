export type BallMaterialKind = 'steel' | 'ceramic';
export type BallSkinId = 'steel' | 'ceramic' | 'gold' | 'crystal';
export type PlungerSkinId = 'chrome' | 'gold' | 'cyber';
export type CabinetThemeId = 'classic' | 'neon' | 'gold';
export type SkinCategory = 'ball' | 'plunger' | 'cabinet';

export interface SkinCatalogItem {
  id: string;
  category: SkinCategory;
  key: BallSkinId | PlungerSkinId | CabinetThemeId;
  name: string;
  priceCards: number;
  accentHex: number;
}

export interface BallMaterialSpec {
  id: BallMaterialKind;
  label: string;
  restitution: number;
  friction: number;
  linearDamping: number;
  density: number;
}

export interface FixedLanePayoutRule {
  minLitLaneCount: number;
  maxLitLaneCount: number;
  /** Weighted multiplier pool for each lit lane (independent of bet count) */
  multiplierPool: ReadonlyArray<{ multiplier: number; weight: number }>;
  /** Chance to upgrade one lit lane to rainbow jackpot (x12) */
  rainbowChance: number;
}

export interface PrizeMilestone {
  id: string;
  name: string;
  icon: string;
  requiredPeakBalls: number;
}

export const MACHINE_CONFIG = {
  /** Physics scale: 1 unit = 10mm (1cm) — V3 tall slim upright arcade cabinet proportion */
  boardWidth: 40.0,
  boardHeight: 56.0,
  ballRadius: 0.66,
  pinRadius: 0.16,
  pinHeight3D: 2.25,
  dividerThickness: 0.36,
  dividerCapRadius: 0.22,
  slotCount: 11,

  /** Default board tilt in degrees */
  defaultTiltDeg: 11,
  minTiltDeg: 8,
  maxTiltDeg: 15,
  gravityCmPerSec2: 981,
  physicsHz: 120,

  /** Plunger spring launch speed range in cm/s (calibrated for 56cm tall slim upright arch climb) */
  plungerMinSpeed: 98,
  plungerMaxSpeed: 272,
  plungerMinCommitRatio: 0.12,
  plungerNoiseRatio: 0.015,

  /** WeChat Mini Game casual economy: daily 200 free balls (max 1/day, auto-granted on first login if < 200), min 5 bet, permanent 弹珠卡 currency */
  dailyFreeBalls: 200,
  dailyExtraClaimLimit: 1,
  minBet: 5,
  /** Single-round win payout >= 25 balls awards 1 permanent 弹珠卡 */
  cardRewardMinPayout: 25,
  /** 1 弹珠卡 exchanges for 20 balls */
  cardExchangeRate: 25,

  /** Timing (seconds) */
  betSpinDuration: 0.95,
  payoutIntervalMin: 0.04,
  payoutIntervalMax: 0.095,
  payoutFastInterval: 0.036,
  payoutMaxDurationSec: 3.8,
  hitStopDuration: 0.042,
  nearMissSlowMoScale: 0.42,
  nearMissSlowMoDuration: 0.36,
} as const;

export const BALL_MATERIALS: Record<BallMaterialKind, BallMaterialSpec> = {
  steel: {
    id: 'steel',
    label: '亮面钢珠',
    restitution: 0.48,
    friction: 0.06,
    linearDamping: 0.26,
    density: 7.8,
  },
  ceramic: {
    id: 'ceramic',
    label: '经典白珠',
    restitution: 0.56,
    friction: 0.08,
    linearDamping: 0.30,
    density: 2.6,
  },
};

/**
 * Unified fixed lane & multiplier rule — completely independent of bet count.
 * Randomly lights 4 or 5 lanes (50/50) out of 11, giving ~98.9% expected RTP across all bet sizes.
 */
export const FIXED_LANE_PAYOUT_RULE: FixedLanePayoutRule = {
  minLitLaneCount: 4,
  maxLitLaneCount: 5,
  multiplierPool: [
    { multiplier: 1, weight: 32 },
    { multiplier: 2, weight: 38 },
    { multiplier: 3, weight: 18 },
    { multiplier: 5, weight: 9 },
    { multiplier: 8, weight: 3 },
  ],
  rainbowChance: 0.05,
};

export const SKIN_CATALOG: ReadonlyArray<SkinCatalogItem> = [
  { id: 'ball:steel', category: 'ball', key: 'steel', name: '亮面钢珠', priceCards: 0, accentHex: 0xe2e8f0 },
  { id: 'ball:ceramic', category: 'ball', key: 'ceramic', name: '经典白珠', priceCards: 0, accentHex: 0xfff8eb },
  { id: 'ball:gold', category: 'ball', key: 'gold', name: '鎏金弹珠', priceCards: 3, accentHex: 0xffd43b },
  { id: 'ball:crystal', category: 'ball', key: 'crystal', name: '霓虹水晶珠', priceCards: 5, accentHex: 0x66e3ff },
  { id: 'plunger:chrome', category: 'plunger', key: 'chrome', name: '原厂金属杆', priceCards: 0, accentHex: 0xcbd5e1 },
  { id: 'plunger:gold', category: 'plunger', key: 'gold', name: '鎏金拉杆', priceCards: 3, accentHex: 0xffb703 },
  { id: 'plunger:cyber', category: 'plunger', key: 'cyber', name: '赛博紫光杆', priceCards: 5, accentHex: 0xc084fc },
  { id: 'cabinet:classic', category: 'cabinet', key: 'classic', name: '原版经典机台', priceCards: 0, accentHex: 0xea5e1e },
  { id: 'cabinet:neon', category: 'cabinet', key: 'neon', name: '午夜霓虹灯效', priceCards: 4, accentHex: 0x22d3ee },
  { id: 'cabinet:gold', category: 'cabinet', key: 'gold', name: '鎏金典藏灯效', priceCards: 6, accentHex: 0xffd43b },
];

export const PRIZE_MILESTONES: ReadonlyArray<PrizeMilestone> = [
  { id: 'sticker', name: '新手达人', icon: '🎟️', requiredPeakBalls: 260 },
  { id: 'gacha', name: '连中高手', icon: '🫧', requiredPeakBalls: 400 },
  { id: 'hedgehog', name: '弹珠收藏家', icon: '🦔', requiredPeakBalls: 650 },
  { id: 'plush', name: '百珠大师', icon: '🧸', requiredPeakBalls: 1000 },
  { id: 'trophy', name: '欢乐弹珠王', icon: '🏆', requiredPeakBalls: 2000 },
];
