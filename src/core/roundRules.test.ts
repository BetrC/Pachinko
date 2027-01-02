import { describe, expect, it } from 'vitest';
import { FIXED_LANE_PAYOUT_RULE, MACHINE_CONFIG } from '../config/machineConfig';
import { createRng } from './rng';
import { RoundRules } from './roundRules';

describe('RoundRules — Unlimited feeding, separate payout tray & mall economy', () => {
  it('starts with initial bought pack (25 balls) in basket and ¥80 cash, empty payout tray', () => {
    const rules = new RoundRules(createRng(42));
    expect(rules.basketBalls).toBe(MACHINE_CONFIG.packBallCount);
    expect(rules.payoutTrayBalls).toBe(0);
    expect(rules.stagedBetBalls).toBe(0);
    expect(rules.cashYen).toBe(MACHINE_CONFIG.startingCashYen - MACHINE_CONFIG.packPriceYen);
    expect(rules.getNetProfitYen()).toBe(0);
    expect(rules.phase).toBe('IDLE');
  });

  it('supports unlimited ball feeding with ladder progression and bankrupts cleanly when exhausted', () => {
    const rules = new RoundRules(createRng(101));
    // Buy 4 more packs -> 125 balls, ¥0 cash
    for (let i = 0; i < 4; i++) {
      expect(rules.buyBallPack()).toBe(true);
    }
    expect(rules.cashYen).toBe(0);
    expect(rules.buyBallPack()).toBe(false);

    // Feed 25 balls in one single round (way above old 5-ball cap!)
    expect(rules.feedBatchBalls(25)).toBe(25);
    expect(rules.stagedBetBalls).toBe(25);
    expect(rules.confirmStartRound()).toBe(true);
    const litCount = rules.lanes.filter((l) => l.lit).length;
    expect(litCount).toBeGreaterThanOrEqual(FIXED_LANE_PAYOUT_RULE.minLitLaneCount);
    expect(litCount).toBeLessThanOrEqual(FIXED_LANE_PAYOUT_RULE.maxLitLaneCount);

    // Lose the round
    rules.finishBetSpin();
    rules.markBallLaunched();
    const unlit = rules.lanes.find((l) => !l.lit)!;
    rules.resolveSlotLanding(unlit.index);
    expect(rules.basketBalls).toBe(100);

    // Feed remaining 100 balls all-in and lose
    expect(rules.feedBatchBalls(100)).toBe(100);
    expect(rules.confirmStartRound()).toBe(true);
    rules.finishBetSpin();
    rules.markBallLaunched();
    rules.resolveSlotLanding(rules.lanes.find((l) => !l.lit)!.index);

    expect(rules.basketBalls).toBe(0);
    expect(rules.payoutTrayBalls).toBe(0);
    expect(rules.phase).toBe('SESSION_OVER');
    expect(rules.isBankrupt()).toBe(true);

    // Cheat button queues +25 balls directly into the payout dispenser and revives session
    expect(rules.queueCheatPayoutBalls(25)).toBe(25);
    expect(rules.phase).toBe('IDLE');
    while (rules.dispenseOnePayoutBall()) {
      // drain payout queue into separate tray
    }
    expect(rules.payoutTrayBalls).toBe(25);
    expect(rules.basketBalls).toBe(0);
    expect(rules.collectPayoutTrayBalls()).toBe(25);
    expect(rules.basketBalls).toBe(25);
    expect(rules.payoutTrayBalls).toBe(0);
  });

  it('dispenses winning balls into separate payout tray before scooping into own basket', () => {
    const rules = new RoundRules(createRng(777));
    const initialBalls = rules.basketBalls;

    expect(rules.feedBatchBalls(8)).toBe(8);
    expect(rules.stagedBetBalls).toBe(8);
    expect(rules.basketBalls).toBe(initialBalls - 8);
    expect(rules.confirmStartRound()).toBe(true);

    rules.finishBetSpin();
    rules.markBallLaunched();

    const winningLane = rules.lanes.find((l) => l.lit)!;
    const outcome = rules.resolveSlotLanding(winningLane.index);
    expect(outcome.won).toBe(true);
    expect(outcome.payout).toBe(8 * winningLane.multiplier);
    expect(rules.pendingPayoutBalls).toBe(outcome.payout);
    expect(rules.phase).toBe('PAYOUT_WIN');

    let dispensed = 0;
    while (rules.dispenseOnePayoutBall()) {
      dispensed += 1;
    }
    expect(dispensed).toBe(outcome.payout);
    // Still in separate lower payout tray, NOT yet in own basket!
    expect(rules.payoutTrayBalls).toBe(outcome.payout);
    expect(rules.basketBalls).toBe(initialBalls - 8);
    expect(rules.phase).toBe('IDLE');

    // Scoop reward balls from lower payout tray into own left basket
    expect(rules.collectPayoutTrayBalls()).toBe(outcome.payout);
    expect(rules.payoutTrayBalls).toBe(0);
    expect(rules.basketBalls).toBe(initialBalls - 8 + outcome.payout);
  });

  it('tracks sloped-basin in-funnel balls and increments stagedBetBalls only as each ball drops through the hole', () => {
    const rules = new RoundRules(createRng(88));
    const startBalls = rules.basketBalls;
    expect(rules.tossIntoFunnel(5)).toBe(5);
    expect(rules.basketBalls).toBe(startBalls - 5);
    expect(rules.inFunnelBalls).toBe(5);
    expect(rules.stagedBetBalls).toBe(0);
    expect(rules.getTotalOwnedBalls()).toBe(startBalls);

    // 3 balls physically drop through the hole -> stagedBetBalls ticks 1 -> 2 -> 3
    for (let i = 1; i <= 3; i++) {
      expect(rules.commitOneFunnelBall()).toBe(true);
      expect(rules.stagedBetBalls).toBe(i);
      expect(rules.inFunnelBalls).toBe(5 - i);
    }

    // Pressing START early flushes remaining 2 funnel balls cleanly with zero ball loss
    expect(rules.confirmStartRound()).toBe(true);
    expect(rules.inFunnelBalls).toBe(0);
    expect(rules.stagedBetBalls).toBe(0);
    expect(rules.activeBet).toBe(5);
  });

  it('locks lanes & multipliers once START is pressed, even if player feeds more balls before launch', () => {
    const rules = new RoundRules(createRng(314));
    const startBalls = rules.basketBalls;

    // Start with 1 ball -> lanes & multipliers are locked immediately on START
    expect(rules.feedOneBall()).toBe(true);
    expect(rules.confirmStartRound()).toBe(true);
    expect(rules.phase).toBe('BET_SPINNING');
    const lockedLanesSnapshot = structuredClone(rules.lanes);
    const lockedLadderLevel = rules.getLadderLevel();

    // Feed 2 balls during BET_SPINNING -> activeBet increases, lanes & ladderLevel stay 100% locked!
    expect(rules.tossIntoFunnel(2)).toBe(2);
    expect(rules.commitOneFunnelBall()).toBe(true);
    expect(rules.commitOneFunnelBall()).toBe(true);
    expect(rules.activeBet).toBe(3);
    expect(rules.lanes).toEqual(lockedLanesSnapshot);
    expect(rules.getLadderLevel()).toBe(lockedLadderLevel);

    // Transition to READY_TO_LAUNCH and feed 10 more balls -> still 100% locked!
    rules.finishBetSpin();
    expect(rules.phase).toBe('READY_TO_LAUNCH');
    expect(rules.tossIntoFunnel(10)).toBe(10);
    for (let i = 0; i < 10; i++) {
      expect(rules.commitOneFunnelBall()).toBe(true);
    }
    expect(rules.activeBet).toBe(13);
    expect(rules.lanes).toEqual(lockedLanesSnapshot);
    expect(rules.getLadderLevel()).toBe(lockedLadderLevel);
    expect(rules.basketBalls).toBe(startBalls - 13);

    // Launch ball, then pre-feed 2 balls during BALL_IN_PLAY -> queued cleanly into stagedBetBalls for next round!
    rules.markBallLaunched();
    expect(rules.tossIntoFunnel(2)).toBe(2);
    expect(rules.commitOneFunnelBall()).toBe(true);
    expect(rules.commitOneFunnelBall()).toBe(true);
    expect(rules.activeBet).toBe(13);
    expect(rules.stagedBetBalls).toBe(2);

    // Resolve win -> exact payout = activeBet * multiplier (zero extra ball!)
    const litLane = rules.lanes.find((l) => l.lit)!;
    const outcome = rules.resolveSlotLanding(litLane.index);
    expect(outcome.payout).toBe(13 * litLane.multiplier);
    const dispensed = rules.dispenseAllPayoutBalls();
    expect(dispensed).toBe(13 * litLane.multiplier);
    expect(rules.payoutTrayBalls).toBe(13 * litLane.multiplier);
    expect(rules.phase).toBe('IDLE');
    // Pre-staged next round balls remain intact!
    expect(rules.stagedBetBalls).toBe(2);
  });

  it('dispenses 3,000+ reward balls cleanly via batch dispensing and instant skip', () => {
    const rules = new RoundRules(createRng(999));
    rules.queueCheatPayoutBalls(3000);
    expect(rules.pendingPayoutBalls).toBe(3000);

    // Dispense in batches of 75
    let totalDispensed = 0;
    for (let i = 0; i < 10; i++) {
      totalDispensed += rules.dispensePayoutBalls(75);
    }
    expect(totalDispensed).toBe(750);
    expect(rules.pendingPayoutBalls).toBe(2250);
    expect(rules.payoutTrayBalls).toBe(750);

    // Instant skip remaining 2250 balls
    expect(rules.dispenseAllPayoutBalls()).toBe(2250);
    expect(rules.pendingPayoutBalls).toBe(0);
    expect(rules.payoutTrayBalls).toBe(3000);
    expect(rules.stats.unlockedPrizeIds.length).toBeGreaterThan(0);
  });

  it('uses unified bet-independent 4-5 lit lanes rule with balanced arcade RTP between 0.88 and 1.12', () => {
    const rng = createRng(2026);
    const rules = new RoundRules(rng);

    for (const bet of [1, 5, 25, 100]) {
      let totalIn = 0;
      let totalOut = 0;
      const rounds = 10_000;
      for (let r = 0; r < rounds; r++) {
        const lanes = rules.generateLanesForBet(bet);
        const litCount = lanes.filter((l) => l.lit).length;
        expect(litCount).toBeGreaterThanOrEqual(FIXED_LANE_PAYOUT_RULE.minLitLaneCount);
        expect(litCount).toBeLessThanOrEqual(FIXED_LANE_PAYOUT_RULE.maxLitLaneCount);
        const landedSlot = rng.int(0, MACHINE_CONFIG.slotCount - 1);
        totalIn += bet;
        if (lanes[landedSlot].lit) {
          totalOut += bet * lanes[landedSlot].multiplier;
        }
      }
      const rtp = totalOut / totalIn;
      expect(rtp).toBeGreaterThan(0.88);
      expect(rtp).toBeLessThan(1.12);
    }
  });
});
