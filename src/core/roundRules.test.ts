import { describe, expect, it } from 'vitest';
import { FIXED_LANE_PAYOUT_RULE, MACHINE_CONFIG } from '../config/machineConfig';
import { createRng } from './rng';
import { RoundRules } from './roundRules';

describe('RoundRules — 快乐弹珠球 daily 200 balls, minBet=5, 弹珠卡 & skins', () => {
  it('starts with 200 daily free balls in basket, 0 弹珠卡, and enforces minBet = 5', () => {
    const rules = new RoundRules(createRng(42), '2027-01-02');
    expect(rules.basketBalls).toBe(MACHINE_CONFIG.dailyFreeBalls);
    expect(rules.basketBalls).toBe(200);
    expect(rules.cards).toBe(0);
    expect(rules.payoutTrayBalls).toBe(0);
    expect(rules.phase).toBe('IDLE');

    // Feeding fewer than 5 balls cannot start
    expect(rules.feedBatchBalls(4)).toBe(4);
    expect(rules.canConfirmStart()).toBe(false);
    expect(rules.confirmStartRound()).toBe(false);

    // Feeding 1 more reaches minBet=5 -> can start!
    expect(rules.feedOneBall()).toBe(true);
    expect(rules.canConfirmStart()).toBe(true);
    expect(rules.confirmStartRound()).toBe(true);
    expect(rules.activeBet).toBe(5);
  });

  it('awards 1 permanent 弹珠卡 when single-round payout >= 25 balls, exchanges 1 弹珠卡 for 20 balls, and unlocks skins', () => {
    const rules = new RoundRules(createRng(777), '2027-01-02');
    // Feed 25 balls so ANY lit lane (even ×1) pays >= 25 balls -> guaranteed 1 弹珠卡!
    expect(rules.feedBatchBalls(25)).toBe(25);
    expect(rules.confirmStartRound()).toBe(true);
    rules.finishBetSpin();
    rules.markBallLaunched();

    const winningLane = rules.lanes.find((l) => l.lit)!;
    const outcome = rules.resolveSlotLanding(winningLane.index);
    expect(outcome.won).toBe(true);
    expect(outcome.payout).toBe(25 * winningLane.multiplier);
    expect(outcome.payout).toBeGreaterThanOrEqual(MACHINE_CONFIG.cardRewardMinPayout);
    const expectedCards = Math.floor(outcome.payout / MACHINE_CONFIG.cardRewardMinPayout);
    expect(outcome.cardsAwarded).toBe(expectedCards);
    expect(outcome.cardsAwarded).toBeGreaterThanOrEqual(1);
    expect(rules.cards).toBe(expectedCards);
    expect(rules.dailyScore).toBe(outcome.payout);
    expect(rules.totalScore).toBe(outcome.payout);

    // Dispense all into lower tray then collect
    expect(rules.dispenseAllPayoutBalls()).toBe(outcome.payout);
    expect(rules.payoutTrayBalls).toBe(outcome.payout);
    expect(rules.collectPayoutTrayBalls()).toBe(outcome.payout);

    // Exchange 1 弹珠卡 -> +25 balls
    const beforeExchange = rules.basketBalls;
    expect(rules.exchangeCardForBalls(1)).toBe(25);
    expect(rules.cards).toBe(expectedCards - 1);
    expect(rules.basketBalls).toBe(beforeExchange + 25);

    // Drain remaining cards to 0 to test 0-card skin guard
    if (rules.cards > 0) {
      rules.exchangeCardForBalls(rules.cards);
    }
    expect(rules.cards).toBe(0);

    // Cannot buy a 3-card skin with 0 cards
    expect(rules.buyOrEquipSkin('ball:gold')).toBe(false);
    // Grant 3 cards via persisted state import and buy skin
    rules.importPersistedState({ ...rules.exportPersistedState(), cards: 3 }, '2027-01-02');
    expect(rules.buyOrEquipSkin('ball:gold')).toBe(true);
    expect(rules.cards).toBe(0);
    expect(rules.ownedSkins).toContain('ball:gold');
    expect(rules.equippedSkins.ball).toBe('gold');
  });

  it('allows max 1 daily free refill and auto-grants on first login of a new day only when below 200 balls', () => {
    // Fresh player starts at 0 < 200 -> first login on 2027-01-02 auto-grants 200 and consumes today's 1 claim
    const rules = new RoundRules(createRng(101), '2027-01-02');
    expect(rules.basketBalls).toBe(200);
    expect(rules.getDailyClaimsLeft()).toBe(0);
    expect(rules.canClaimDailyFreeBalls()).toBe(false);

    // Spend 10 balls -> 190 < 200, still 0 claims left today
    expect(rules.feedBatchBalls(10)).toBe(10);
    expect(rules.confirmStartRound()).toBe(true);
    rules.finishBetSpin();
    rules.markBallLaunched();
    rules.resolveSlotLanding(rules.lanes.find((l) => !l.lit)!.index);
    expect(rules.basketBalls).toBe(190);
    expect(rules.canClaimDailyFreeBalls()).toBe(false);

    // Next day (2027-01-03) with 190 < 200 -> auto-grants +200 (390) and uses 2027-01-03's 1 claim
    expect(rules.checkAndGrantDailyLoginBalls('2027-01-03')).toBe(200);
    expect(rules.basketBalls).toBe(390);
    expect(rules.dailyScore).toBe(0);
    expect(rules.getDailyClaimsLeft()).toBe(0);

    // Following day (2027-01-04) with 390 >= 200 -> does NOT auto-grant; preserves 1 manual claim for later!
    expect(rules.checkAndGrantDailyLoginBalls('2027-01-04')).toBe(0);
    expect(rules.basketBalls).toBe(390);
    expect(rules.getDailyClaimsLeft()).toBe(1);

    // Drop below 200 manually -> now can claim today's 1 free refill!
    rules.basketBalls = 100;
    expect(rules.canClaimDailyFreeBalls()).toBe(true);
    expect(rules.claimDailyFreeBalls()).toBe(200);
    expect(rules.basketBalls).toBe(300);
    expect(rules.getDailyClaimsLeft()).toBe(0);
  });

  it('locks lanes & multipliers once START is pressed, even if player feeds more balls before launch', () => {
    const rules = new RoundRules(createRng(314), '2027-01-02');
    const startBalls = rules.basketBalls;

    // Start with minBet=5 balls -> lanes & multipliers are locked immediately on START
    expect(rules.feedBatchBalls(5)).toBe(5);
    expect(rules.confirmStartRound()).toBe(true);
    expect(rules.phase).toBe('BET_SPINNING');
    const lockedLanesSnapshot = structuredClone(rules.lanes);
    const lockedLadderLevel = rules.getLadderLevel();

    // Feed 2 balls during BET_SPINNING -> activeBet increases, lanes & ladderLevel stay 100% locked!
    expect(rules.tossIntoFunnel(2)).toBe(2);
    expect(rules.commitOneFunnelBall()).toBe(true);
    expect(rules.commitOneFunnelBall()).toBe(true);
    expect(rules.activeBet).toBe(7);
    expect(rules.lanes).toEqual(lockedLanesSnapshot);
    expect(rules.getLadderLevel()).toBe(lockedLadderLevel);

    // Transition to READY_TO_LAUNCH and feed 10 more balls -> still 100% locked!
    rules.finishBetSpin();
    expect(rules.phase).toBe('READY_TO_LAUNCH');
    expect(rules.tossIntoFunnel(10)).toBe(10);
    for (let i = 0; i < 10; i++) {
      expect(rules.commitOneFunnelBall()).toBe(true);
    }
    expect(rules.activeBet).toBe(17);
    expect(rules.lanes).toEqual(lockedLanesSnapshot);
    expect(rules.getLadderLevel()).toBe(lockedLadderLevel);
    expect(rules.basketBalls).toBe(startBalls - 17);

    // Launch ball, then pre-feed 5 balls during BALL_IN_PLAY -> queued cleanly into stagedBetBalls for next round!
    rules.markBallLaunched();
    expect(rules.tossIntoFunnel(5)).toBe(5);
    for (let i = 0; i < 5; i++) {
      expect(rules.commitOneFunnelBall()).toBe(true);
    }
    expect(rules.activeBet).toBe(17);
    expect(rules.stagedBetBalls).toBe(5);

    // Resolve win -> exact payout = activeBet * multiplier
    const litLane = rules.lanes.find((l) => l.lit)!;
    const outcome = rules.resolveSlotLanding(litLane.index);
    expect(outcome.payout).toBe(17 * litLane.multiplier);
    expect(rules.dispenseAllPayoutBalls()).toBe(17 * litLane.multiplier);
    expect(rules.payoutTrayBalls).toBe(17 * litLane.multiplier);
    expect(rules.phase).toBe('IDLE');
    expect(rules.stagedBetBalls).toBe(5);
  });

  it('dispenses 3,000+ reward balls cleanly via batch dispensing and instant skip', () => {
    const rules = new RoundRules(createRng(999), '2027-01-02');
    rules.pendingPayoutBalls = 3000;

    let totalDispensed = 0;
    for (let i = 0; i < 10; i++) {
      totalDispensed += rules.dispensePayoutBalls(75);
    }
    expect(totalDispensed).toBe(750);
    expect(rules.pendingPayoutBalls).toBe(2250);
    expect(rules.payoutTrayBalls).toBe(750);

    expect(rules.dispenseAllPayoutBalls()).toBe(2250);
    expect(rules.pendingPayoutBalls).toBe(0);
    expect(rules.payoutTrayBalls).toBe(3000);
  });

  it('uses unified bet-independent 4-5 lit lanes rule with balanced arcade RTP between 0.88 and 1.12', () => {
    const rng = createRng(2026);
    const rules = new RoundRules(rng, '2027-01-02');

    for (const bet of [5, 10, 25, 100]) {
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
