export type BallMaterialKind = 'steel' | 'ceramic';

export interface BallMaterialSpec {
  id: BallMaterialKind;
  label: string;
  restitution: number;
  friction: number;
  linearDamping: number;
  density: number;
}

export interface BetTierSpec {
  /** 0..5 ladder tier corresponding to headboard ×2 / ×4 / ×6 / ×8 / ×10 / ×12 MAX */
  ladderLevel: number;
  minBet: number;
  litLaneCount: number;
  /** Weighted multiplier pool for each lit lane */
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

  /** Mall economy (Rule A: authentic pocket money + unlimited ball feeding from basket) */
  startingCashYen: 100,
  packPriceYen: 20,
  packBallCount: 25,
  cheatBallCount: 25,
  /** Approximate yuan value per ball for session profit calculation */
  yenPerBall: 20 / 25,
  minBet: 1,

  /** Timing (seconds) */
  betSpinDuration: 0.95,
  payoutIntervalMin: 0.04,
  payoutIntervalMax: 0.095,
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

export const BET_LADDER_TIERS: ReadonlyArray<BetTierSpec> = [
  {
    ladderLevel: 0,
    minBet: 1,
    litLaneCount: 3,
    multiplierPool: [
      { multiplier: 2, weight: 24 },
      { multiplier: 3, weight: 46 },
      { multiplier: 5, weight: 30 },
    ],
    rainbowChance: 0.035,
  },
  {
    ladderLevel: 1,
    minBet: 3,
    litLaneCount: 4,
    multiplierPool: [
      { multiplier: 2, weight: 52 },
      { multiplier: 3, weight: 32 },
      { multiplier: 4, weight: 10 },
      { multiplier: 5, weight: 6 },
    ],
    rainbowChance: 0.04,
  },
  {
    ladderLevel: 2,
    minBet: 5,
    litLaneCount: 5,
    multiplierPool: [
      { multiplier: 1, weight: 30 },
      { multiplier: 2, weight: 46 },
      { multiplier: 3, weight: 14 },
      { multiplier: 4, weight: 6 },
      { multiplier: 6, weight: 4 },
    ],
    rainbowChance: 0.045,
  },
  {
    ladderLevel: 3,
    minBet: 8,
    litLaneCount: 6,
    multiplierPool: [
      { multiplier: 1, weight: 48 },
      { multiplier: 2, weight: 38 },
      { multiplier: 3, weight: 8 },
      { multiplier: 5, weight: 4 },
      { multiplier: 8, weight: 2 },
    ],
    rainbowChance: 0.055,
  },
  {
    ladderLevel: 4,
    minBet: 12,
    litLaneCount: 6,
    multiplierPool: [
      { multiplier: 1, weight: 54 },
      { multiplier: 2, weight: 34 },
      { multiplier: 3, weight: 6 },
      { multiplier: 6, weight: 4 },
      { multiplier: 10, weight: 2 },
    ],
    rainbowChance: 0.065,
  },
  {
    ladderLevel: 5,
    minBet: 20,
    litLaneCount: 7,
    multiplierPool: [
      { multiplier: 1, weight: 69 },
      { multiplier: 2, weight: 23 },
      { multiplier: 3, weight: 4 },
      { multiplier: 6, weight: 2 },
      { multiplier: 10, weight: 2 },
    ],
    rainbowChance: 0.085,
  },
];

export function getBetTierSpec(bet: number): BetTierSpec {
  const normalized = Math.max(MACHINE_CONFIG.minBet, Math.floor(bet));
  let matched = BET_LADDER_TIERS[0];
  for (const tier of BET_LADDER_TIERS) {
    if (normalized >= tier.minBet) {
      matched = tier;
    }
  }
  return matched;
}

export const PRIZE_MILESTONES: ReadonlyArray<PrizeMilestone> = [
  { id: 'sticker', name: '好运贴纸', icon: '🎟️', requiredPeakBalls: 40 },
  { id: 'gacha', name: '商场扭蛋', icon: '🫧', requiredPeakBalls: 70 },
  { id: 'hedgehog', name: '刺猬挂件', icon: '🦔', requiredPeakBalls: 120 },
  { id: 'plush', name: '大号公仔', icon: '🧸', requiredPeakBalls: 200 },
  { id: 'trophy', name: '黄金弹珠王', icon: '🏆', requiredPeakBalls: 350 },
];
