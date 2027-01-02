import {
  FIXED_LANE_PAYOUT_RULE,
  MACHINE_CONFIG,
  PRIZE_MILESTONES,
  SKIN_CATALOG,
} from '../config/machineConfig';
import { createRng, type Rng } from './rng';
import type {
  EquippedSkins,
  LaneLightState,
  LaneTier,
  PersistedPlayerData,
  RoundOutcome,
  RoundPhase,
  SessionStats,
} from './types';

function createEmptyLanes(): LaneLightState[] {
  return Array.from({ length: MACHINE_CONFIG.slotCount }, (_, index) => ({
    index,
    lit: false,
    multiplier: 0,
    tier: 'off',
  }));
}

function classifyLaneTier(multiplier: number): LaneTier {
  if (multiplier >= 12) return 'rainbow';
  if (multiplier >= 5) return 'gold';
  if (multiplier > 0) return 'normal';
  return 'off';
}

function getTodayDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const DEFAULT_OWNED_SKINS = [
  'ball:steel',
  'ball:ceramic',
  'plunger:chrome',
  'cabinet:classic',
];

function createDefaultEquippedSkins(): EquippedSkins {
  return {
    ball: 'steel',
    plunger: 'chrome',
    cabinet: 'classic',
  };
}

export class RoundRules {
  private readonly rng: Rng;
  public phase: RoundPhase = 'IDLE';

  /** Player's own stock balls in the front-left amber basket */
  public basketBalls: number = 0;
  /** Balls currently tumbling inside the sloped rectangular feeder basin before dropping through the sensor hole */
  public inFunnelBalls: number = 0;
  /** Reward/dispensed balls piled in the separate protruding lower payout catch tray */
  public payoutTrayBalls: number = 0;
  /** Remaining balls queued to cascade out of the lower payout dispenser chute */
  public pendingPayoutBalls: number = 0;
  /** Balls dropped into the center Feeder Module for the upcoming round (min 5 to start) */
  public stagedBetBalls: number = 0;
  /** Locked-in bet count for the currently spinning/active round */
  public activeBet: number = 0;

  /** Permanent currency: 弹珠卡 (awarded 1 when single-round payout >= 25 balls; 1 card = 20 balls or buys skins) */
  public cards: number = 0;
  /** Daily & all-time scores for WeChat friend leaderboard */
  public dailyScore: number = 0;
  public totalScore: number = 0;
  public lastDailyDate: string = '';
  public dailyClaimsUsed: number = 0;

  public ownedSkins: string[] = [...DEFAULT_OWNED_SKINS];
  public equippedSkins: EquippedSkins = createDefaultEquippedSkins();

  public lanes: LaneLightState[] = createEmptyLanes();
  public lastOutcome: RoundOutcome | null = null;
  public stats: SessionStats;

  constructor(rng: Rng = createRng(), todayStr: string = getTodayDateString()) {
    this.rng = rng;
    this.stats = this.createInitialStats();
    this.checkAndGrantDailyLoginBalls(todayStr);
    // Show welcoming preview lit lanes on startup
    this.lanes = this.generateLanes();
  }

  private createInitialStats(): SessionStats {
    return {
      totalRounds: 0,
      totalWins: 0,
      totalBetBalls: 0,
      totalWonBalls: 0,
      totalCardsEarned: 0,
      currentCombo: 0,
      bestCombo: 0,
      bestSinglePayout: 0,
      peakBasketBalls: 0,
      unlockedPrizeIds: [],
      recentOutcomes: [],
    };
  }

  /**
   * Daily login check: on a new calendar day, resets dailyScore & dailyClaimsUsed.
   * If the player currently has fewer than 200 balls, automatically grants today's 1 free +200 supply!
   * Otherwise keeps today's 1 free supply available to claim if they drop below 200 later today.
   */
  public checkAndGrantDailyLoginBalls(todayStr: string = getTodayDateString()): number {
    if (this.lastDailyDate === todayStr) {
      return 0;
    }
    this.lastDailyDate = todayStr;
    this.dailyScore = 0;
    this.dailyClaimsUsed = 0;
    if (this.getTotalOwnedBalls() < MACHINE_CONFIG.dailyFreeBalls) {
      this.dailyClaimsUsed = 1;
      this.basketBalls += MACHINE_CONFIG.dailyFreeBalls;
      this.updateMilestones();
      if (this.phase === 'SESSION_OVER') {
        this.phase = 'IDLE';
      }
      return MACHINE_CONFIG.dailyFreeBalls;
    }
    return 0;
  }

  public getDailyClaimsLeft(): number {
    return Math.max(0, MACHINE_CONFIG.dailyExtraClaimLimit - this.dailyClaimsUsed);
  }

  public canClaimDailyFreeBalls(): boolean {
    return (
      this.getTotalOwnedBalls() < MACHINE_CONFIG.dailyFreeBalls &&
      this.getDailyClaimsLeft() > 0
    );
  }

  /**
   * Free daily refill when stock drops below 200 balls (up to 3 extra claims per day).
   */
  public claimDailyFreeBalls(): number {
    if (!this.canClaimDailyFreeBalls()) {
      return 0;
    }
    this.dailyClaimsUsed += 1;
    this.basketBalls += MACHINE_CONFIG.dailyFreeBalls;
    this.updateMilestones();
    if (this.phase === 'SESSION_OVER') {
      this.phase = 'IDLE';
    }
    return MACHINE_CONFIG.dailyFreeBalls;
  }

  /**
   * Exchanges permanent 弹珠卡 for balls (1 弹珠卡 = 20 balls).
   */
  public canExchangeCard(cardCount = 1): boolean {
    const count = Math.max(1, Math.floor(cardCount));
    return this.cards >= count;
  }

  public exchangeCardForBalls(cardCount = 1): number {
    const count = Math.max(1, Math.floor(cardCount));
    if (this.cards < count) return 0;
    const gained = count * MACHINE_CONFIG.cardExchangeRate;
    this.cards -= count;
    this.basketBalls += gained;
    this.updateMilestones();
    if (this.phase === 'SESSION_OVER') {
      this.phase = 'IDLE';
    }
    return gained;
  }

  /**
   * Purchases (with 弹珠卡) or equips a skin from SKIN_CATALOG.
   */
  public buyOrEquipSkin(skinId: string): boolean {
    const item = SKIN_CATALOG.find((s) => s.id === skinId);
    if (!item) return false;

    if (!this.ownedSkins.includes(item.id)) {
      if (this.cards < item.priceCards) return false;
      this.cards -= item.priceCards;
      this.ownedSkins.push(item.id);
    }

    if (item.category === 'ball') {
      this.equippedSkins = { ...this.equippedSkins, ball: item.key as EquippedSkins['ball'] };
    } else if (item.category === 'plunger') {
      this.equippedSkins = { ...this.equippedSkins, plunger: item.key as EquippedSkins['plunger'] };
    } else if (item.category === 'cabinet') {
      this.equippedSkins = { ...this.equippedSkins, cabinet: item.key as EquippedSkins['cabinet'] };
    }
    return true;
  }

  public exportPersistedState(): PersistedPlayerData {
    return {
      basketBalls: this.getTotalOwnedBalls(),
      cards: this.cards,
      dailyScore: this.dailyScore,
      totalScore: this.totalScore,
      lastDailyDate: this.lastDailyDate,
      dailyClaimsUsed: this.dailyClaimsUsed,
      ownedSkins: [...this.ownedSkins],
      equippedSkins: { ...this.equippedSkins },
      bestSinglePayout: this.stats.bestSinglePayout,
      bestCombo: this.stats.bestCombo,
      peakBasketBalls: this.stats.peakBasketBalls,
    };
  }

  public importPersistedState(
    data: Partial<PersistedPlayerData>,
    todayStr: string = getTodayDateString(),
  ): void {
    if (typeof data.basketBalls === 'number' && Number.isFinite(data.basketBalls)) {
      this.basketBalls = Math.max(0, Math.floor(data.basketBalls));
    }
    if (typeof data.cards === 'number' && Number.isFinite(data.cards)) {
      this.cards = Math.max(0, Math.floor(data.cards));
    }
    if (typeof data.dailyScore === 'number' && Number.isFinite(data.dailyScore)) {
      this.dailyScore = Math.max(0, Math.floor(data.dailyScore));
    }
    if (typeof data.totalScore === 'number' && Number.isFinite(data.totalScore)) {
      this.totalScore = Math.max(0, Math.floor(data.totalScore));
    }
    if (typeof data.lastDailyDate === 'string') {
      this.lastDailyDate = data.lastDailyDate;
    }
    if (typeof data.dailyClaimsUsed === 'number' && Number.isFinite(data.dailyClaimsUsed)) {
      this.dailyClaimsUsed = Math.max(0, Math.floor(data.dailyClaimsUsed));
    }
    if (Array.isArray(data.ownedSkins)) {
      const merged = new Set([...DEFAULT_OWNED_SKINS, ...data.ownedSkins]);
      this.ownedSkins = Array.from(merged);
    }
    if (data.equippedSkins) {
      this.equippedSkins = {
        ...createDefaultEquippedSkins(),
        ...data.equippedSkins,
      };
    }
    if (typeof data.bestSinglePayout === 'number') {
      this.stats.bestSinglePayout = Math.max(0, Math.floor(data.bestSinglePayout));
    }
    if (typeof data.bestCombo === 'number') {
      this.stats.bestCombo = Math.max(0, Math.floor(data.bestCombo));
    }
    if (typeof data.peakBasketBalls === 'number') {
      this.stats.peakBasketBalls = Math.max(0, Math.floor(data.peakBasketBalls));
    }

    this.checkAndGrantDailyLoginBalls(todayStr);
    this.updateMilestones();
  }

  public resetSession(todayStr: string = getTodayDateString()): void {
    this.phase = 'IDLE';
    this.basketBalls = 0;
    this.inFunnelBalls = 0;
    this.payoutTrayBalls = 0;
    this.pendingPayoutBalls = 0;
    this.stagedBetBalls = 0;
    this.activeBet = 0;
    this.lastDailyDate = '';
    this.dailyClaimsUsed = 0;
    this.lanes = this.generateLanes();
    this.lastOutcome = null;
    this.stats = this.createInitialStats();
    this.checkAndGrantDailyLoginBalls(todayStr);
  }

  public getTotalOwnedBalls(): number {
    return (
      this.basketBalls +
      this.inFunnelBalls +
      this.payoutTrayBalls +
      this.pendingPayoutBalls +
      this.stagedBetBalls
    );
  }

  public getCurrentBetForDisplay(): number {
    return this.activeBet > 0 ? this.activeBet : this.stagedBetBalls;
  }

  public getLadderLevel(): number {
    let maxMult = 0;
    for (const lane of this.lanes) {
      if (lane.lit && lane.multiplier > maxMult) {
        maxMult = lane.multiplier;
      }
    }
    if (maxMult >= 12) return 5;
    if (maxMult >= 10) return 4;
    if (maxMult >= 8) return 3;
    if (maxMult >= 5) return 2;
    if (maxMult >= 3) return 1;
    if (maxMult >= 1) return 0;
    return -1;
  }

  public canFeedBall(): boolean {
    return this.phase !== 'SESSION_OVER' && this.basketBalls >= 1;
  }

  public feedOneBall(): boolean {
    if (!this.canFeedBall()) return false;
    this.basketBalls -= 1;
    this.applyCommittedFedBall();
    return true;
  }

  public feedBatchBalls(count: number): number {
    let fed = 0;
    const target = Math.max(1, Math.floor(count));
    for (let i = 0; i < target; i++) {
      if (!this.feedOneBall()) break;
      fed += 1;
    }
    return fed;
  }

  public tossIntoFunnel(count: number): number {
    if (this.phase === 'SESSION_OVER') {
      return 0;
    }
    const target = Math.max(1, Math.floor(count));
    const available = Math.min(target, this.basketBalls);
    if (available <= 0) return 0;

    this.basketBalls -= available;
    this.inFunnelBalls += available;
    if (this.phase === 'ROUND_MISS') {
      this.phase = 'IDLE';
    }
    return available;
  }

  public commitOneFunnelBall(): boolean {
    if (this.inFunnelBalls <= 0) return false;
    this.inFunnelBalls -= 1;
    this.applyCommittedFedBall();
    return true;
  }

  private applyCommittedFedBall(): void {
    if (this.phase === 'BET_SPINNING' || this.phase === 'READY_TO_LAUNCH') {
      // Multipliers & lit lanes are strictly locked once START is pressed; extra balls only raise activeBet.
      this.activeBet += 1;
      this.stats.totalBetBalls += 1;
      return;
    }

    this.stagedBetBalls += 1;
    if (this.phase === 'ROUND_MISS') {
      this.phase = 'IDLE';
    }
  }

  public flushFunnelToStaged(): number {
    if (this.inFunnelBalls <= 0) return 0;
    const flushed = this.inFunnelBalls;
    this.inFunnelBalls = 0;
    this.stagedBetBalls += flushed;
    return flushed;
  }

  public refundStagedBalls(): number {
    const total = this.stagedBetBalls + this.inFunnelBalls;
    if (total <= 0) return 0;
    this.basketBalls += total;
    this.stagedBetBalls = 0;
    this.inFunnelBalls = 0;
    return total;
  }

  /**
   * Minimum bet per round is 5 balls (`MACHINE_CONFIG.minBet`).
   */
  public canConfirmStart(): boolean {
    return (
      (this.phase === 'IDLE' || this.phase === 'ROUND_MISS') &&
      this.stagedBetBalls + this.inFunnelBalls >= MACHINE_CONFIG.minBet
    );
  }

  public confirmStartRound(): boolean {
    if (!this.canConfirmStart()) {
      return false;
    }
    this.flushFunnelToStaged();
    this.activeBet = this.stagedBetBalls;
    this.stagedBetBalls = 0;
    this.stats.totalBetBalls += this.activeBet;
    this.lanes = this.generateLanes();
    this.phase = 'BET_SPINNING';
    return true;
  }

  public finishBetSpin(): void {
    if (this.phase !== 'BET_SPINNING') return;
    this.phase = 'READY_TO_LAUNCH';
  }

  public markBallLaunched(): void {
    if (this.phase !== 'READY_TO_LAUNCH') return;
    this.phase = 'BALL_IN_PLAY';
  }

  public handleWeakShotReturn(): void {
    if (this.phase !== 'BALL_IN_PLAY') return;
    this.phase = 'READY_TO_LAUNCH';
  }

  /**
   * Resolves a ball landing in bottom slot 0..10.
   * Awards 1 permanent 弹珠卡 whenever single-round payout >= 25 balls!
   */
  public resolveSlotLanding(slotIndex: number): RoundOutcome {
    if (this.phase !== 'BALL_IN_PLAY') {
      throw new Error(`Cannot resolve slot landing in phase ${this.phase}`);
    }
    if (slotIndex < 0 || slotIndex >= this.lanes.length) {
      throw new Error(`Invalid slot index: ${slotIndex}`);
    }

    const lane = this.lanes[slotIndex];
    const won = lane.lit && lane.multiplier > 0;
    const payout = won ? this.activeBet * lane.multiplier : 0;
    const cardsAwarded = Math.floor(payout / MACHINE_CONFIG.cardRewardMinPayout);

    this.stats.totalRounds += 1;
    if (won) {
      this.stats.totalWins += 1;
      this.stats.totalWonBalls += payout;
      this.stats.totalCardsEarned += cardsAwarded;
      this.cards += cardsAwarded;
      this.dailyScore += payout;
      this.totalScore += payout;
      this.stats.currentCombo += 1;
      if (this.stats.currentCombo > this.stats.bestCombo) {
        this.stats.bestCombo = this.stats.currentCombo;
      }
      if (payout > this.stats.bestSinglePayout) {
        this.stats.bestSinglePayout = payout;
      }
      this.pendingPayoutBalls += payout;
      this.phase = 'PAYOUT_WIN';
    } else {
      this.stats.currentCombo = 0;
      if (this.isOutOfBalls()) {
        this.phase = 'SESSION_OVER';
      } else if (this.stagedBetBalls + this.inFunnelBalls > 0) {
        this.phase = 'IDLE';
      } else {
        this.phase = 'ROUND_MISS';
      }
    }

    const outcome: RoundOutcome = {
      roundId: this.stats.totalRounds,
      bet: this.activeBet,
      slotIndex,
      won,
      multiplier: lane.multiplier,
      tier: lane.tier,
      payout,
      cardsAwarded,
      comboAfter: this.stats.currentCombo,
    };

    this.lastOutcome = outcome;
    this.stats.recentOutcomes = [outcome, ...this.stats.recentOutcomes].slice(0, 12);
    this.activeBet = 0;
    return outcome;
  }

  public dispensePayoutBalls(count: number): number {
    if (this.pendingPayoutBalls <= 0) {
      return 0;
    }
    const requested = Math.max(1, Math.floor(count));
    const dispensed = Math.min(this.pendingPayoutBalls, requested);
    this.pendingPayoutBalls -= dispensed;
    this.payoutTrayBalls += dispensed;
    this.updateMilestones();

    if (this.pendingPayoutBalls === 0 && this.phase === 'PAYOUT_WIN') {
      this.phase = 'IDLE';
    }
    return dispensed;
  }

  public dispenseOnePayoutBall(): boolean {
    return this.dispensePayoutBalls(1) === 1;
  }

  public dispenseAllPayoutBalls(): number {
    if (this.pendingPayoutBalls <= 0) {
      return 0;
    }
    return this.dispensePayoutBalls(this.pendingPayoutBalls);
  }

  public collectPayoutTrayBalls(): number {
    if (this.payoutTrayBalls <= 0) return 0;
    const collected = this.payoutTrayBalls;
    this.payoutTrayBalls = 0;
    this.basketBalls += collected;
    if (this.phase === 'ROUND_MISS' || this.phase === 'SESSION_OVER') {
      this.phase = 'IDLE';
    }
    this.updateMilestones();
    return collected;
  }

  public isOutOfBalls(): boolean {
    return (
      this.getTotalOwnedBalls() < MACHINE_CONFIG.minBet &&
      !this.canClaimDailyFreeBalls() &&
      !this.canExchangeCard(1)
    );
  }

  public forceSessionEnd(): void {
    this.pendingPayoutBalls = 0;
    this.inFunnelBalls = 0;
    this.stagedBetBalls = 0;
    this.activeBet = 0;
    this.phase = 'SESSION_OVER';
  }

  public generateLanes(): LaneLightState[] {
    const rule = FIXED_LANE_PAYOUT_RULE;
    const litLaneCount = this.rng.int(rule.minLitLaneCount, rule.maxLitLaneCount);

    const lanes = createEmptyLanes();
    const indices = Array.from({ length: MACHINE_CONFIG.slotCount }, (_, i) => i);

    for (let i = indices.length - 1; i > 0; i--) {
      const j = this.rng.int(0, i);
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    const chosen = indices.slice(0, litLaneCount);
    const weightedPool = rule.multiplierPool.map((item) => ({
      value: item.multiplier,
      weight: item.weight,
    }));

    for (const laneIdx of chosen) {
      const multiplier = this.rng.pickWeighted(weightedPool);
      lanes[laneIdx] = {
        index: laneIdx,
        lit: true,
        multiplier,
        tier: classifyLaneTier(multiplier),
      };
    }

    if (this.rng.next() < rule.rainbowChance) {
      const luckyIdx = chosen[this.rng.int(0, chosen.length - 1)];
      lanes[luckyIdx] = {
        index: luckyIdx,
        lit: true,
        multiplier: 12,
        tier: 'rainbow',
      };
    }

    return lanes;
  }

  public generateLanesForBet(_bet?: number): LaneLightState[] {
    return this.generateLanes();
  }

  private updateMilestones(): void {
    const owned = this.getTotalOwnedBalls();
    if (owned > this.stats.peakBasketBalls) {
      this.stats.peakBasketBalls = owned;
    }
    for (const milestone of PRIZE_MILESTONES) {
      if (
        this.stats.peakBasketBalls >= milestone.requiredPeakBalls &&
        !this.stats.unlockedPrizeIds.includes(milestone.id)
      ) {
        this.stats.unlockedPrizeIds.push(milestone.id);
      }
    }
  }
}
