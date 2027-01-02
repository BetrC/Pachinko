export type BallMaterialKind = 'steel' | 'ceramic';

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

export const PRIZE_MILESTONES: ReadonlyArray<PrizeMilestone> = [
  { id: 'sticker', name: '好运贴纸', icon: '🎟️', requiredPeakBalls: 40 },
  { id: 'gacha', name: '商场扭蛋', icon: '🫧', requiredPeakBalls: 70 },
  { id: 'hedgehog', name: '刺猬挂件', icon: '🦔', requiredPeakBalls: 120 },
  { id: 'plush', name: '大号公仔', icon: '🧸', requiredPeakBalls: 200 },
  { id: 'trophy', name: '黄金弹珠王', icon: '🏆', requiredPeakBalls: 350 },
];
