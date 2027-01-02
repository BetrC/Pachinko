import {
  FIXED_LANE_PAYOUT_RULE,
  MACHINE_CONFIG,
  PRIZE_MILESTONES,
} from '../config/machineConfig';
import { createRng, type Rng } from './rng';
import type {
  LaneLightState,
  LaneTier,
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

export class RoundRules {
  private readonly rng: Rng;
  public phase: RoundPhase = 'IDLE';
  public cashYen: number = MACHINE_CONFIG.startingCashYen;
  /** Player's own stock balls in the front-left amber basket */
  public basketBalls: number = 0;
  /** Balls currently tumbling inside the sloped rectangular feeder basin before dropping through the sensor hole */
  public inFunnelBalls: number = 0;
  /** Reward/dispensed balls piled in the separate protruding lower payout catch tray */
  public payoutTrayBalls: number = 0;
  /** Remaining balls queued to cascade out of the lower payout dispenser chute */
  public pendingPayoutBalls: number = 0;
  /** Balls dropped into the center Feeder Module for the upcoming round (unlimited!) */
  public stagedBetBalls: number = 0;
  /** Locked-in bet count for the currently spinning/active round */
  public activeBet: number = 0;
  public lanes: LaneLightState[] = createEmptyLanes();
  public lastOutcome: RoundOutcome | null = null;
  public stats: SessionStats;

  constructor(rng: Rng = createRng()) {
    this.rng = rng;
    this.stats = this.createInitialStats();
    this.buyInitialPack();
    // Show welcoming preview lit lanes on startup
    this.lanes = this.generateLanes();
  }

  private createInitialStats(): SessionStats {
    return {
      totalRounds: 0,
      totalWins: 0,
      totalBetBalls: 0,
      totalWonBalls: 0,
      packsBought: 0,
      cashSpentYen: 0,
      currentCombo: 0,
      bestCombo: 0,
      bestSinglePayout: 0,
      peakBasketBalls: 0,
      unlockedPrizeIds: [],
      recentOutcomes: [],
    };
  }

  private buyInitialPack(): void {
    this.buyBallPack();
  }

  public resetSession(): void {
    this.phase = 'IDLE';
    this.cashYen = MACHINE_CONFIG.startingCashYen;
    this.basketBalls = 0;
    this.inFunnelBalls = 0;
    this.payoutTrayBalls = 0;
    this.pendingPayoutBalls = 0;
    this.stagedBetBalls = 0;
    this.activeBet = 0;
    this.lanes = this.generateLanes();
    this.lastOutcome = null;
    this.stats = this.createInitialStats();
    this.buyInitialPack();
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

  public getNetProfitYen(): number {
    const totalValueYen = this.cashYen + this.getTotalOwnedBalls() * MACHINE_CONFIG.yenPerBall;
    return Math.round((totalValueYen - MACHINE_CONFIG.startingCashYen) * 10) / 10;
  }

  public canBuyBallPack(): boolean {
    return (
      this.cashYen >= MACHINE_CONFIG.packPriceYen &&
      (this.phase === 'IDLE' || this.phase === 'ROUND_MISS' || this.phase === 'SESSION_OVER')
    );
  }

  public buyBallPack(): boolean {
    if (this.cashYen < MACHINE_CONFIG.packPriceYen) {
      return false;
    }
    this.cashYen -= MACHINE_CONFIG.packPriceYen;
    this.basketBalls += MACHINE_CONFIG.packBallCount;
    this.stats.packsBought += 1;
    this.stats.cashSpentYen += MACHINE_CONFIG.packPriceYen;
    this.updateMilestones();
    if (this.phase === 'SESSION_OVER') {
      this.phase = 'IDLE';
    }
    return true;
  }

  /**
   * Cheat button: queues +25 free steel balls directly into the lower payout dispenser chute!
   */
  public queueCheatPayoutBalls(count: number = MACHINE_CONFIG.cheatBallCount): number {
    const added = Math.max(1, Math.floor(count));
    this.pendingPayoutBalls += added;
    if (this.phase === 'SESSION_OVER') {
      this.phase = 'IDLE';
    }
    this.updateMilestones();
    return added;
  }

  public canFeedBall(): boolean {
    return this.phase !== 'SESSION_OVER' && this.basketBalls >= 1;
  }

  /**
   * Drops one steel ball from the player's own left basket into the center Feeder Module (NO upper cap!).
   * Allowed even after pressing START:
   * - Before launch (`BET_SPINNING` / `READY_TO_LAUNCH`): adds directly to `activeBet` while keeping locked `lanes` unchanged!
   * - During `BALL_IN_PLAY` / `PAYOUT_WIN` / `IDLE` / `ROUND_MISS`: adds to `stagedBetBalls` (pre-betting for the next round).
   */
  public feedOneBall(): boolean {
    if (!this.canFeedBall()) return false;
    this.basketBalls -= 1;
    this.applyCommittedFedBall();
    return true;
  }

  /**
   * Drops up to `count` balls into the Feeder Module at once (e.g. +5 button).
   * Returns actual number of balls dropped.
   */
  public feedBatchBalls(count: number): number {
    let fed = 0;
    const target = Math.max(1, Math.floor(count));
    for (let i = 0; i < target; i++) {
      if (!this.feedOneBall()) break;
      fed += 1;
    }
    return fed;
  }

  /**
   * Tosses up to `count` steel balls from the player's own left basket into the sloped feeder basin.
   * Allowed at any active phase (except SESSION_OVER); each ball commits when dropping through the basin hole.
   */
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

  /**
   * Called at the exact moment a physical steel ball drops through the feeder basin hole.
   */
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

  /**
   * Immediately commits any still-rolling funnel balls into stagedBetBalls (e.g. if player hits START early).
   */
  public flushFunnelToStaged(): number {
    if (this.inFunnelBalls <= 0) return 0;
    const flushed = this.inFunnelBalls;
    this.inFunnelBalls = 0;
    this.stagedBetBalls += flushed;
    return flushed;
  }

  /**
   * Returns all staged (unstarted) balls from the feeder back to the player's own basket.
   */
  public refundStagedBalls(): number {
    const total = this.stagedBetBalls + this.inFunnelBalls;
    if (total <= 0) return 0;
    this.basketBalls += total;
    this.stagedBetBalls = 0;
    this.inFunnelBalls = 0;
    return total;
  }

  public canConfirmStart(): boolean {
    return (
      (this.phase === 'IDLE' || this.phase === 'ROUND_MISS') &&
      this.stagedBetBalls + this.inFunnelBalls >= MACHINE_CONFIG.minBet
    );
  }

  /**
   * Locks in all staged + in-funnel balls, rolls lit lanes & multipliers, enters BET_SPINNING.
   */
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

    this.stats.totalRounds += 1;
    if (won) {
      this.stats.totalWins += 1;
      this.stats.totalWonBalls += payout;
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
      if (this.isBankrupt()) {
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
      comboAfter: this.stats.currentCombo,
    };

    this.lastOutcome = outcome;
    this.stats.recentOutcomes = [outcome, ...this.stats.recentOutcomes].slice(0, 12);
    this.activeBet = 0;
    return outcome;
  }

  /**
   * Dispenses up to `count` physical steel balls out of the lower payout chute into the separate lower payout tray.
   * Does NOT add directly to basketBalls — player collects (or semi-auto collects) from payoutTrayBalls!
   */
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

  /**
   * Dispenses one physical steel ball out of the lower payout chute into the separate lower payout tray.
   */
  public dispenseOnePayoutBall(): boolean {
    return this.dispensePayoutBalls(1) === 1;
  }

  /**
   * Immediately settles all remaining pending payout balls into the lower payout tray.
   */
  public dispenseAllPayoutBalls(): number {
    if (this.pendingPayoutBalls <= 0) {
      return 0;
    }
    return this.dispensePayoutBalls(this.pendingPayoutBalls);
  }

  /**
   * Scoops all reward balls resting in the lower protruding payout tray into the player's own left basket!
   */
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

  public isBankrupt(): boolean {
    return (
      this.getTotalOwnedBalls() === 0 &&
      this.cashYen < MACHINE_CONFIG.packPriceYen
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

  /** Backward-compatible alias; multiplier rolling is strictly independent of bet count. */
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
