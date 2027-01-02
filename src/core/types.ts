import type {
  BallMaterialKind,
  BallSkinId,
  CabinetThemeId,
  PlungerSkinId,
} from '../config/machineConfig';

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

export interface EquippedSkins {
  ball: BallSkinId;
  plunger: PlungerSkinId;
  cabinet: CabinetThemeId;
}

export interface PersistedPlayerData {
  basketBalls: number;
  cards: number;
  dailyScore: number;
  totalScore: number;
  lastDailyDate: string;
  dailyClaimsUsed: number;
  ownedSkins: string[];
  equippedSkins: EquippedSkins;
  bestSinglePayout: number;
  bestCombo: number;
  peakBasketBalls: number;
}

export interface RoundOutcome {
  roundId: number;
  bet: number;
  slotIndex: number;
  won: boolean;
  multiplier: number;
  tier: LaneTier;
  payout: number;
  cardsAwarded: number;
  comboAfter: number;
}

export interface SessionStats {
  totalRounds: number;
  totalWins: number;
  totalBetBalls: number;
  totalWonBalls: number;
  totalCardsEarned: number;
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
  bgmEnabled: boolean;
  vibrationEnabled: boolean;
  volume: number;

  /** Economy — Own Basket, Lower Payout Tray, Permanent 弹珠卡 & Daily Supply */
  basketBalls: number;
  inFunnelBalls: number;
  payoutTrayBalls: number;
  pendingPayoutBalls: number;
  cards: number;
  dailyScore: number;
  totalScore: number;
  dailyClaimsLeft: number;
  canClaimDailyFree: boolean;
  ownedSkins: string[];
  equippedSkins: EquippedSkins;

  /** Current round — min 5 bet, locked multipliers after START */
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
