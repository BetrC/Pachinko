import type { BallMaterialKind } from '../config/machineConfig';

export type RoundPhase =
  | 'IDLE'
  | 'BET_SPINNING'
  | 'READY_TO_LAUNCH'
  | 'BALL_IN_PLAY'
  | 'PAYOUT_WIN'
  | 'ROUND_MISS'
  | 'SESSION_OVER';

export type LaneTier = 'off' | 'normal' | 'gold' | 'rainbow';

export interface LaneLightState {
  index: number;
  lit: boolean;
  multiplier: number;
  tier: LaneTier;
}

export interface RoundOutcome {
  roundId: number;
  bet: number;
  slotIndex: number;
  won: boolean;
  multiplier: number;
  tier: LaneTier;
  payout: number;
  comboAfter: number;
}

export interface SessionStats {
  totalRounds: number;
  totalWins: number;
  totalBetBalls: number;
  totalWonBalls: number;
  packsBought: number;
  cashSpentYen: number;
  currentCombo: number;
  bestCombo: number;
  bestSinglePayout: number;
  peakBasketBalls: number;
  unlockedPrizeIds: string[];
  recentOutcomes: RoundOutcome[];
}

export interface MachineSnapshot {
  phase: RoundPhase;
  material: BallMaterialKind;
  cameraMode: 'seated' | 'topdown';
  tiltDeg: number;
  glassOpacity: number;
  dramaticSlowMo: boolean;
  autoContinue: boolean;
  muted: boolean;
  volume: number;

  /** Economy — strictly separated into Own Basket vs Lower Payout Tray */
  cashYen: number;
  basketBalls: number;
  inFunnelBalls: number;
  payoutTrayBalls: number;
  pendingPayoutBalls: number;
  netProfitYen: number;

  /** Current round — unlimited staged feeding in Feeder Slot */
  stagedBetBalls: number;
  activeBet: number;
  ladderLevel: number;
  lanes: LaneLightState[];
  spinHighlightIndex: number;
  lastOutcome: RoundOutcome | null;

  /** Plunger state */
  pullRatio: number;
  isPulling: boolean;
  weakShotReturned: boolean;

  /** Session stats */
  stats: SessionStats;
}
