import { SoundEngine } from '../audio/soundEngine';
import { BOARD_LAYOUT } from '../config/boardLayout';
import { MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import { RoundRules } from '../core/roundRules';
import type { LaneTier, MachineSnapshot } from '../core/types';
import { initPhysicsRuntime, PachinkoPhysicsWorld } from '../physics/world';
import { loadPachinkoAssets } from '../render3d/assetLoader';
import { SceneManager, type CameraMode } from '../render3d/sceneManager';

type SnapshotListener = (snapshot: MachineSnapshot) => void;

export class SimulatorEngine {
  private readonly container: HTMLElement;
  private readonly onSnapshot: SnapshotListener;
  private readonly rules = new RoundRules();
  private readonly audio = new SoundEngine();

  private physics: PachinkoPhysicsWorld | null = null;
  private scene: SceneManager | null = null;

  private rafId = 0;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private disposed = false;

  // Settings
  private material: BallMaterialKind = 'steel';
  private cameraMode: CameraMode = 'seated';
  private tiltDeg: number = MACHINE_CONFIG.defaultTiltDeg;
  private glassOpacity = 0.035;
  private dramaticSlowMo = true;
  private autoContinue = false;
  private muted = false;
  private volume = 0.72;

  // Interactive plunger & hold-to-feed state
  private pullRatio = 0;
  private isPulling = false;
  private isChargingByKeyOrButton = false;
  private chargeDirection = 1;
  private lastSpringTickBucket = 0;
  private weakShotReturned = false;
  private dragStartY = 0;
  private isHoldFeeding = false;
  private holdFeedAccum = 0;
  private lastBetCount = 1;

  // Marquee spin animation state
  private betSpinTimer = 0;
  private spinHighlightIndex = -1;
  private spinStepAccum = 0;

  // Celebration, Hit-Stop, Near-Miss Slow-Mo & Cascading Payout state
  private winningSlotIndex = -1;
  private winFlashTimer = 0;
  private hitStopTimer = 0;
  private slowMoTimer = 0;
  private slowMoTriggeredThisRound = false;
  private payoutDelayTimer = 0;
  private payoutAccum = 0;
  private payoutBurstIndex = 0;
  private payoutWaveTotal = 0;
  private payoutRemainingTime = 0;
  private payoutTierActive: LaneTier = 'gold';
  private autoContinueTimer = 0;

  // UI push throttle
  private uiDirty = true;
  private uiPushAccum = 0;

  // Bound event listeners
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: () => void;
  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleKeyUpBound: (e: KeyboardEvent) => void;

  constructor(container: HTMLElement, onSnapshot: SnapshotListener) {
    this.container = container;
    this.onSnapshot = onSnapshot;

    this.handlePointerDownBound = (e) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e) => this.onPointerMove(e);
    this.handlePointerUpBound = () => this.onPointerUp();
    this.handleKeyDownBound = (e) => this.onKeyDown(e);
    this.handleKeyUpBound = (e) => this.onKeyUp(e);
  }

  public async start(): Promise<void> {
    const [, assets] = await Promise.all([initPhysicsRuntime(), loadPachinkoAssets()]);
    if (this.disposed) return;

    this.physics = new PachinkoPhysicsWorld(BOARD_LAYOUT);
    this.physics.setMaterial(this.material);
    this.physics.setTiltDeg(this.tiltDeg);

    this.scene = new SceneManager(this.container, BOARD_LAYOUT, assets);
    this.scene.setBallMaterial(this.material);
    this.scene.setGlassOpacity(this.glassOpacity);
    this.scene.setTiltDeg(this.tiltDeg);
    this.scene.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.scene.basketAndTray.setPayoutTrayBallCount(this.rules.payoutTrayBalls);
    this.scene.basketAndTray.setState(
      this.rules.phase,
      this.rules.stagedBetBalls,
      this.rules.inFunnelBalls,
    );
    this.scene.basketAndTray.setFunnelBallEnteredHandler(() => this.onFunnelBallEntered());

    const dom = this.scene.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDownBound);
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    window.addEventListener('pointercancel', this.handlePointerUpBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);

    this.emitSnapshot();
    this.lastTimeMs = performance.now();
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private loop(nowMs: number): void {
    if (this.disposed || !this.physics || !this.scene) return;

    const rawDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;
    this.elapsedSec += rawDt;

    // 1. Hold-to-feed continuous unlimited ball feeding!
    if (this.isHoldFeeding) {
      this.holdFeedAccum += rawDt;
      if (this.holdFeedAccum >= 0.115) {
        this.holdFeedAccum = 0;
        if (!this.feedOneBall()) {
          this.isHoldFeeding = false;
        }
      }
    }

    // 2. Keyboard/button plunger charging
    if (this.isChargingByKeyOrButton && this.rules.phase === 'READY_TO_LAUNCH') {
      const chargeSpeed = 0.85;
      this.pullRatio += chargeSpeed * this.chargeDirection * rawDt;
      if (this.pullRatio >= 1) {
        this.pullRatio = 1;
        this.chargeDirection = -1;
      } else if (this.pullRatio <= 0.16) {
        this.pullRatio = 0.16;
        this.chargeDirection = 1;
      }
      this.checkSpringTickSound();
      this.uiDirty = true;
    }

    // 3. Marquee bet spinning animation
    if (this.rules.phase === 'BET_SPINNING') {
      this.betSpinTimer += rawDt;
      const progress = Math.min(1, this.betSpinTimer / MACHINE_CONFIG.betSpinDuration);
      const stepInterval = 0.036 + progress * progress * 0.105;
      this.spinStepAccum += rawDt;

      if (this.spinStepAccum >= stepInterval) {
        this.spinStepAccum = 0;
        this.spinHighlightIndex = (this.spinHighlightIndex + 1) % MACHINE_CONFIG.slotCount;
        this.audio.playMarqueeStep(this.spinHighlightIndex);
      }

      if (progress >= 1) {
        this.spinHighlightIndex = -1;
        this.rules.finishBetSpin();
        this.physics.spawnReadyBall();
        const hasHighTier = this.rules.lanes.some((l) => l.tier === 'gold' || l.tier === 'rainbow');
        this.audio.playMarqueeLock(hasHighTier);
        this.uiDirty = true;
      }
    }

    // 4. Cascading physical payout waterfall out of LowerSpoutMouth into the separate lower Payout Basin!
    // Uses adaptive batch dispensing so small wins stay tactile 1-by-1 while 3,000+ jackpots finish in ~3.8s!
    if (this.rules.pendingPayoutBalls > 0) {
      if (this.payoutDelayTimer > 0) {
        this.payoutDelayTimer = Math.max(0, this.payoutDelayTimer - rawDt);
      } else {
        this.payoutRemainingTime = Math.max(0, this.payoutRemainingTime - rawDt);
        const remaining = this.rules.pendingPayoutBalls;
        const isSmallPayout = this.payoutWaveTotal <= 15;
        const speedUp = Math.min(1, this.payoutBurstIndex / 10);
        const interval = isSmallPayout
          ? 0.092 - speedUp * 0.048
          : MACHINE_CONFIG.payoutFastInterval;

        this.payoutAccum += rawDt;
        if (this.payoutAccum >= interval) {
          const steps = Math.min(4, Math.floor(this.payoutAccum / interval));
          this.payoutAccum -= steps * interval;

          let batchCount: number;
          if (isSmallPayout) {
            batchCount = Math.min(remaining, steps);
          } else {
            const ticksLeft = Math.max(1, Math.ceil(this.payoutRemainingTime / interval));
            const baseBatch = Math.ceil((remaining * steps) / ticksLeft);
            const rampCap = Math.max(1, Math.ceil((this.payoutWaveTotal / 120) * (this.payoutBurstIndex + 1)));
            batchCount =
              this.payoutBurstIndex < 4 && ticksLeft > 6
                ? Math.min(baseBatch, rampCap)
                : baseBatch;
            batchCount = Math.min(remaining, Math.max(1, batchCount));
          }

          const dispensed = this.rules.dispensePayoutBalls(batchCount);
          if (dispensed > 0) {
            const visualBalls = dispensed > 1 ? 2 : 1;
            this.scene.basketAndTray.spawnPayoutBallArc(this.payoutTierActive, dispensed, visualBalls);
            this.scene.basketAndTray.setPayoutTrayBallCount(this.rules.payoutTrayBalls);
            this.audio.playPayoutBallClink(this.payoutBurstIndex++);
            if (this.rules.pendingPayoutBalls === 0) {
              this.payoutWaveTotal = 0;
              this.payoutRemainingTime = 0;
              this.audio.playPayoutComplete();
            }
            this.uiDirty = true;
          }
        }
      }
    }

    // 5. Win highlight timer & optional Auto-continue pacing
    if (this.winFlashTimer > 0) {
      this.winFlashTimer = Math.max(0, this.winFlashTimer - rawDt);
      if (this.winFlashTimer === 0 && this.rules.phase !== 'PAYOUT_WIN') {
        this.winningSlotIndex = -1;
      }
    }

    if (
      this.autoContinue &&
      (this.rules.phase === 'IDLE' || this.rules.phase === 'ROUND_MISS') &&
      this.rules.pendingPayoutBalls === 0 &&
      this.rules.stagedBetBalls === 0 &&
      this.rules.inFunnelBalls === 0
    ) {
      this.autoContinueTimer += rawDt;
      if (this.autoContinueTimer >= 0.85) {
        this.autoContinueTimer = 0;
        if (this.rules.payoutTrayBalls > 0) {
          this.collectPayoutTray();
        }
        const repeatCount = Math.min(this.lastBetCount, this.rules.basketBalls);
        if (repeatCount >= 1) {
          this.feedBatchBalls(repeatCount);
          this.confirmStartRound();
        }
      }
    } else {
      this.autoContinueTimer = 0;
    }

    // 6. Hit-Stop & Dramatic Near-Miss Slow-Mo
    let physDt = rawDt;
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - rawDt);
      physDt = 0;
    } else if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - rawDt);
      physDt = rawDt * MACHINE_CONFIG.nearMissSlowMoScale;
      if (this.slowMoTimer === 0) {
        this.scene.setDramaticFocus(false);
      }
    }

    // 7. Step Rapier2D Physics & resolve collisions / slot landings
    if (physDt > 0) {
      const events = this.physics.step(physDt);

      for (const impact of events.impacts) {
        this.audio.playImpact(impact.speed, impact.kind);
        if (impact.kind === 'pin' && impact.pinId !== undefined) {
          const flash = Math.min(1, impact.speed / 55);
          this.scene.playfield.triggerPinFlash(impact.pinId, flash);
          if (impact.speed > 14) {
            this.scene.juice.spawnPinSparks(impact.x, impact.y, impact.speed, 'pin');
          }
        } else if (impact.kind === 'divider' && impact.speed > 12) {
          this.scene.juice.spawnPinSparks(impact.x, impact.y, impact.speed, 'divider');
        }
      }

      if (events.weakReturns.length > 0 && this.rules.phase === 'BALL_IN_PLAY') {
        this.rules.handleWeakShotReturn();
        this.weakShotReturned = true;
        this.slowMoTriggeredThisRound = false;
        this.scene.setDramaticFocus(false);
        this.uiDirty = true;
      }

      for (const landed of events.landedSlots) {
        if (this.rules.phase !== 'BALL_IN_PLAY') continue;
        this.scene.setDramaticFocus(false);
        this.slowMoTimer = 0;

        const outcome = this.rules.resolveSlotLanding(landed.slotIndex);
        if (outcome.won) {
          this.winningSlotIndex = landed.slotIndex;
          this.schedulePayoutPacing();
          this.winFlashTimer = Math.min(5.0, Math.max(1.5, this.payoutRemainingTime + 0.8));
          this.hitStopTimer = MACHINE_CONFIG.hitStopDuration;
          this.payoutDelayTimer = 0.16;
          this.payoutAccum = 0;
          this.payoutBurstIndex = 0;
          this.payoutTierActive = outcome.tier;

          const slotDef = BOARD_LAYOUT.slots[landed.slotIndex];
          this.scene.juice.triggerWinCelebration(
            slotDef.xCenter,
            slotDef.yTop - 3.5,
            outcome.payout,
            outcome.tier,
            outcome.comboAfter,
          );
          const subtitle =
            outcome.comboAfter >= 2
              ? `×${outcome.multiplier} · ${outcome.comboAfter}连中出珠!`
              : `×${outcome.multiplier} 奖励落盘`;
          this.scene.basketAndTray.beginPayoutTicker(subtitle, outcome.tier);
          this.audio.playWinFanfare(outcome.tier, outcome.comboAfter);
          this.audio.playPayoutGateOpen();
          this.vibrate([18, 36, 26]);
        } else {
          this.winningSlotIndex = -1;
          this.audio.playMiss();
        }
        this.uiDirty = true;
      }
    }

    // 8. Sync live balls, plunger, first-person hands, headboard, lights & render frame
    const liveBalls = this.physics.getLiveBalls();
    this.scene.playfield.syncBalls(liveBalls);
    this.scene.playfield.updatePlungerVisual(this.pullRatio, this.elapsedSec);

    if (this.rules.phase === 'BALL_IN_PLAY') {
      for (const b of liveBalls) {
        if (b.settled) continue;
        const speed = Math.hypot(b.vx, b.vy);
        this.scene.juice.emitBallTrail(b.x, b.y, speed, rawDt);

        if (
          this.dramaticSlowMo &&
          !this.slowMoTriggeredThisRound &&
          !b.inLaunchLane &&
          b.y < -14.0 &&
          b.y > -18.5 &&
          b.vy < -3
        ) {
          const nearHighLane = this.rules.lanes.some(
            (l) =>
              (l.tier === 'gold' || l.tier === 'rainbow') &&
              Math.abs(BOARD_LAYOUT.slots[l.index].xCenter - b.x) < 2.6,
          );
          if (nearHighLane) {
            this.slowMoTriggeredThisRound = true;
            this.slowMoTimer = MACHINE_CONFIG.nearMissSlowMoDuration;
            this.scene.setDramaticFocus(true, b.x);
          }
        }
      }
    }

    this.scene.playfield.updateHeadboard(
      {
        basketBalls: this.rules.basketBalls,
        inFunnelBalls: this.rules.inFunnelBalls,
        payoutTrayBalls: this.rules.payoutTrayBalls,
        pendingPayout: this.rules.pendingPayoutBalls,
        cashYen: this.rules.cashYen,
        netProfitYen: this.rules.getNetProfitYen(),
        combo: this.rules.stats.currentCombo,
        phase: this.rules.phase,
        stagedBetBalls: this.rules.stagedBetBalls,
        activeBet: this.rules.activeBet,
        ladderLevel: this.rules.getLadderLevel(),
      },
      this.elapsedSec,
    );
    this.scene.playfield.updateSlotLights(
      this.rules.lanes,
      this.spinHighlightIndex,
      this.winningSlotIndex,
      this.rules.stats.currentCombo,
      this.elapsedSec,
      rawDt,
    );

    const spoutActive = this.rules.pendingPayoutBalls > 0 || this.rules.phase === 'PAYOUT_WIN';
    this.scene.playfield.setPayoutSpoutGlow(spoutActive, this.payoutTierActive, this.elapsedSec);
    this.scene.playfield.setFeederIntakeGlow(
      this.scene.basketAndTray.getFeederIntakeFlash(),
      this.rules.stagedBetBalls > 0 || this.rules.inFunnelBalls > 0 || this.rules.canFeedBall(),
      this.elapsedSec,
    );
    const neonMood = this.scene.playfield.updatePerimeterNeon(
      {
        phase: this.rules.phase,
        ladderLevel: this.rules.getLadderLevel(),
        stagedBetBalls: this.rules.stagedBetBalls,
        inFunnelBalls: this.rules.inFunnelBalls,
        pullRatio: this.pullRatio,
        isPulling: this.isPulling,
        isPayoutActive: spoutActive,
        payoutTier: this.payoutTierActive,
        combo: this.rules.stats.currentCombo,
        slowMoActive: this.slowMoTimer > 0,
        hasUncollectedRewards: this.rules.payoutTrayBalls > 0,
      },
      this.elapsedSec,
      rawDt,
    );
    this.scene.setNeonDeskGlow(neonMood.color, neonMood.intensity);
    this.scene.basketAndTray.setState(
      this.rules.phase,
      this.rules.stagedBetBalls,
      this.rules.inFunnelBalls,
    );
    this.scene.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.scene.basketAndTray.setPayoutTrayBallCount(this.rules.payoutTrayBalls);

    // Update animated first-person hands!
    this.scene.hands.update(
      rawDt,
      this.elapsedSec,
      this.pullRatio,
      this.isPulling,
      this.rules.phase === 'READY_TO_LAUNCH',
    );

    this.scene.renderFrame(rawDt, this.elapsedSec);

    // 9. Throttled UI state push
    this.uiPushAccum += rawDt;
    if (this.uiDirty && this.uiPushAccum >= 0.032) {
      this.uiDirty = false;
      this.uiPushAccum = 0;
      this.emitSnapshot();
    }

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  // ---- Interactive actions exposed to UI & 3D raycasts ----

  /**
   * Semi-auto collect helper: if reward balls are resting in the lower payout tray
   * and no payout cascade is currently running, scoop them into the left basket first!
   */
  private semiAutoCollectIfNeeded(): void {
    if (this.rules.payoutTrayBalls > 0 && this.rules.pendingPayoutBalls === 0) {
      this.collectPayoutTray();
    }
  }

  private vibrate(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  }

  private onFunnelBallEntered(): void {
    if (this.rules.commitOneFunnelBall()) {
      this.scene?.playfield.triggerNeonFeedWave();
      this.audio.playFeedBallClick(this.rules.getCurrentBetForDisplay());
      this.vibrate(8);
      this.uiDirty = true;
    }
  }

  private schedulePayoutPacing(): void {
    const total = this.rules.pendingPayoutBalls;
    if (total <= 0) {
      this.payoutWaveTotal = 0;
      this.payoutRemainingTime = 0;
      return;
    }
    const targetDuration =
      total <= 15
        ? total * 0.072
        : Math.min(
            MACHINE_CONFIG.payoutMaxDurationSec,
            0.95 + Math.log10(total / 10) * 1.15,
          );
    this.payoutWaveTotal = Math.max(this.payoutWaveTotal, total);
    this.payoutRemainingTime = Math.min(
      MACHINE_CONFIG.payoutMaxDurationSec,
      Math.max(this.payoutRemainingTime, targetDuration),
    );
  }

  /**
   * Immediately settles all remaining pending payout balls into the lower payout tray.
   */
  public skipPendingPayout(): void {
    this.audio.unlock();
    if (this.rules.pendingPayoutBalls <= 0) return;
    const dispensed = this.rules.dispenseAllPayoutBalls();
    if (dispensed <= 0) return;

    this.payoutDelayTimer = 0;
    this.payoutAccum = 0;
    this.payoutWaveTotal = 0;
    this.payoutRemainingTime = 0;
    this.winFlashTimer = Math.min(this.winFlashTimer, 1.0);

    this.scene?.basketAndTray.spawnPayoutBallArc(this.payoutTierActive, dispensed, Math.min(4, dispensed));
    this.scene?.basketAndTray.setPayoutTrayBallCount(this.rules.payoutTrayBalls);
    this.audio.playPayoutComplete();
    this.emitSnapshot();
  }

  public beginHoldFeed(): void {
    this.audio.unlock();
    if (this.feedOneBall()) {
      this.isHoldFeeding = true;
      this.holdFeedAccum = -0.18;
    }
  }

  public endHoldFeed(): void {
    this.isHoldFeeding = false;
  }

  public feedOneBall(): boolean {
    this.audio.unlock();
    this.semiAutoCollectIfNeeded();
    const tossed = this.rules.tossIntoFunnel(1);
    if (tossed <= 0) {
      return false;
    }
    this.scene?.hands.triggerFeedBall();
    this.scene?.basketAndTray.spawnFunnelBalls(tossed, false);
    this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.audio.playFunnelToss();
    this.emitSnapshot();
    return true;
  }

  public feedBatchBalls(count: number): number {
    this.audio.unlock();
    this.semiAutoCollectIfNeeded();
    const tossed = this.rules.tossIntoFunnel(count);
    if (tossed <= 0) return 0;

    this.scene?.hands.triggerFeedBall();
    this.scene?.basketAndTray.spawnFunnelBalls(tossed, count >= 5);
    this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.audio.playFunnelToss();
    this.emitSnapshot();
    return tossed;
  }

  public confirmStartRound(): void {
    this.audio.unlock();
    this.semiAutoCollectIfNeeded();

    // Convenience: if player presses START with 0 staged & 0 in-funnel balls, auto-feed 1 ball first
    if (this.rules.stagedBetBalls === 0 && this.rules.inFunnelBalls === 0 && this.rules.canFeedBall()) {
      this.rules.feedOneBall();
    }
    if (!this.rules.canConfirmStart()) return;

    this.scene?.basketAndTray.flushAllFunnelBalls();
    const betCount = this.rules.stagedBetBalls + this.rules.inFunnelBalls;
    if (!this.rules.confirmStartRound()) return;

    this.lastBetCount = betCount;
    this.betSpinTimer = 0;
    this.spinStepAccum = 0;
    this.spinHighlightIndex = 0;
    this.winningSlotIndex = -1;
    this.weakShotReturned = false;
    this.slowMoTriggeredThisRound = false;

    this.scene?.hands.triggerPressStart();
    this.scene?.basketAndTray.triggerStartButtonPress();
    this.audio.playMarqueeStep(0);
    this.emitSnapshot();
  }

  public collectPayoutTray(): void {
    this.audio.unlock();
    if (this.rules.payoutTrayBalls <= 0) return;

    const collected = this.rules.collectPayoutTrayBalls();
    if (collected <= 0) return;

    this.scene?.hands.triggerCollectPayout();
    this.scene?.basketAndTray.triggerCollectArcToBasket(collected);
    this.scene?.basketAndTray.setPayoutTrayBallCount(0);
    this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.audio.playCollectScoop(collected);
    this.emitSnapshot();
  }

  /**
   * Dedicated Cheat Button: dispenses +25 steel balls straight out of the lower payout dispenser chute!
   */
  public triggerCheatPayout25(): void {
    this.audio.unlock();
    const added = this.rules.queueCheatPayoutBalls(MACHINE_CONFIG.cheatBallCount);
    this.payoutTierActive = 'gold';
    this.schedulePayoutPacing();
    this.payoutDelayTimer = 0.08;
    this.payoutAccum = 0;
    this.payoutBurstIndex = 0;
    this.audio.playPayoutGateOpen();
    this.scene?.basketAndTray.beginPayoutTicker(`✨ 作弊补珠 +${added}`, 'gold');
    this.emitSnapshot();
  }

  public buyBallPack(): void {
    this.audio.unlock();
    if (this.rules.buyBallPack()) {
      this.audio.playCoinPackBuy();
      this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
      this.emitSnapshot();
    }
  }

  public startNewDaySession(): void {
    this.audio.unlock();
    this.physics?.clearAllBalls();
    this.rules.resetSession();
    this.winningSlotIndex = -1;
    this.spinHighlightIndex = -1;
    this.pullRatio = 0;
    this.isPulling = false;
    this.isChargingByKeyOrButton = false;
    this.isHoldFeeding = false;
    this.weakShotReturned = false;
    this.payoutDelayTimer = 0;
    this.payoutAccum = 0;
    this.payoutWaveTotal = 0;
    this.payoutRemainingTime = 0;
    this.scene?.setDramaticFocus(false);
    this.scene?.basketAndTray.flushAllFunnelBalls();
    this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.scene?.basketAndTray.setPayoutTrayBallCount(0);
    this.audio.playCoinPackBuy();
    this.emitSnapshot();
  }

  public endSessionEarly(): void {
    this.audio.unlock();
    this.rules.forceSessionEnd();
    this.emitSnapshot();
  }

  public beginButtonCharge(): void {
    this.audio.unlock();
    if (this.rules.phase === 'IDLE' || this.rules.phase === 'ROUND_MISS') {
      if (this.rules.stagedBetBalls > 0) {
        this.confirmStartRound();
      } else {
        this.feedOneBall();
      }
      return;
    }
    if (this.rules.phase !== 'READY_TO_LAUNCH') return;
    this.isPulling = true;
    this.isChargingByKeyOrButton = true;
    this.chargeDirection = 1;
    this.pullRatio = Math.max(0.16, this.pullRatio);
    this.weakShotReturned = false;
    this.emitSnapshot();
  }

  public releaseButtonCharge(): void {
    if (!this.isChargingByKeyOrButton) return;
    this.isChargingByKeyOrButton = false;
    this.commitPlungerRelease();
  }

  public setMaterial(kind: BallMaterialKind): void {
    this.material = kind;
    this.physics?.setMaterial(kind);
    this.scene?.setBallMaterial(kind);
    this.audio.setMaterial(kind);
    this.emitSnapshot();
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.scene?.setCameraMode(mode);
    this.emitSnapshot();
  }

  public setTiltDeg(deg: number): void {
    this.tiltDeg = Math.max(MACHINE_CONFIG.minTiltDeg, Math.min(MACHINE_CONFIG.maxTiltDeg, deg));
    this.physics?.setTiltDeg(this.tiltDeg);
    this.scene?.setTiltDeg(this.tiltDeg);
    this.emitSnapshot();
  }

  public setGlassOpacity(opacity: number): void {
    this.glassOpacity = Math.max(0, Math.min(0.32, opacity));
    this.scene?.setGlassOpacity(this.glassOpacity);
    this.emitSnapshot();
  }

  public setDramaticSlowMo(enabled: boolean): void {
    this.dramaticSlowMo = enabled;
    this.emitSnapshot();
  }

  public setAutoContinue(enabled: boolean): void {
    this.autoContinue = enabled;
    this.emitSnapshot();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.audio.setMuted(muted);
    this.emitSnapshot();
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.audio.setVolume(this.volume);
    this.emitSnapshot();
  }

  // ---- Direct 3D Interaction & Keyboard Handling ----

  private onPointerDown(e: PointerEvent): void {
    this.audio.unlock();
    if (!this.scene) return;
    const hit = this.scene.hitTestInteractive(e.clientX, e.clientY);
    if (!hit) return;

    if (hit.kind === 'payoutTray') {
      if (this.rules.pendingPayoutBalls > 0) {
        this.skipPendingPayout();
      } else if (this.rules.payoutTrayBalls > 0) {
        this.collectPayoutTray();
      }
      return;
    }

    if (hit.kind === 'feeder') {
      if (this.feedOneBall()) {
        this.isHoldFeeding = true;
        this.holdFeedAccum = -0.18;
      } else if (this.rules.basketBalls === 0 && this.rules.canBuyBallPack()) {
        this.buyBallPack();
      }
      return;
    }

    if (hit.kind === 'feed5') {
      if (this.feedBatchBalls(5) === 0 && this.rules.basketBalls === 0 && this.rules.canBuyBallPack()) {
        this.buyBallPack();
      }
      return;
    }

    if (hit.kind === 'basket') {
      if (this.rules.payoutTrayBalls > 0 && this.rules.pendingPayoutBalls === 0) {
        this.collectPayoutTray();
      } else if (this.rules.canFeedBall()) {
        this.feedOneBall();
      } else if (this.rules.canBuyBallPack()) {
        this.buyBallPack();
      }
      return;
    }

    if (hit.kind === 'start') {
      this.confirmStartRound();
      return;
    }

    if (hit.kind === 'plunger') {
      if (this.rules.phase === 'IDLE' || this.rules.phase === 'ROUND_MISS') {
        if (this.rules.stagedBetBalls > 0) {
          this.confirmStartRound();
        }
        return;
      }
      if (this.rules.phase === 'READY_TO_LAUNCH') {
        this.isPulling = true;
        this.isChargingByKeyOrButton = false;
        this.dragStartY = e.clientY;
        this.pullRatio = 0.08;
        this.lastSpringTickBucket = 0;
        this.weakShotReturned = false;
        this.emitSnapshot();
      }
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.isPulling || this.isChargingByKeyOrButton) return;
    const deltaY = Math.max(0, e.clientY - this.dragStartY);
    this.pullRatio = Math.max(0.05, Math.min(1, deltaY / 155));
    this.checkSpringTickSound();
    this.uiDirty = true;
  }

  private onPointerUp(): void {
    this.isHoldFeeding = false;
    if (!this.isPulling || this.isChargingByKeyOrButton) return;
    this.commitPlungerRelease();
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.audio.unlock();

    if (e.code === 'KeyF') {
      e.preventDefault();
      if (!e.repeat) {
        this.feedOneBall();
        this.isHoldFeeding = true;
        this.holdFeedAccum = -0.15;
      }
      return;
    }
    if (e.repeat) return;

    if (e.code === 'Space' || e.code === 'ArrowDown') {
      e.preventDefault();
      this.beginButtonCharge();
    } else if (e.code === 'Enter') {
      e.preventDefault();
      this.confirmStartRound();
    } else if (e.code === 'KeyE') {
      e.preventDefault();
      if (this.rules.pendingPayoutBalls > 0) {
        this.skipPendingPayout();
      } else {
        this.collectPayoutTray();
      }
    } else if (e.code === 'KeyC') {
      e.preventDefault();
      this.triggerCheatPayout25();
    } else if (e.key === '5') {
      this.feedBatchBalls(5);
    } else if (e.key === '1') {
      this.feedOneBall();
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (e.code === 'KeyF') {
      this.isHoldFeeding = false;
    } else if (e.code === 'Space' || e.code === 'ArrowDown') {
      this.releaseButtonCharge();
    }
  }

  private checkSpringTickSound(): void {
    const bucket = Math.floor(this.pullRatio * 10);
    if (bucket !== this.lastSpringTickBucket) {
      this.lastSpringTickBucket = bucket;
      this.audio.playSpringTick(this.pullRatio);
    }
  }

  private commitPlungerRelease(): void {
    const ratio = this.pullRatio;
    this.isPulling = false;
    this.pullRatio = 0;

    if (this.rules.phase === 'READY_TO_LAUNCH' && this.physics && ratio >= 0.05) {
      if (this.physics.launchReadyBall(ratio)) {
        this.rules.markBallLaunched();
        this.audio.playPlungerRelease(ratio);
        this.vibrate(14);
        this.scene?.juice.spawnLaunchShockwave(
          BOARD_LAYOUT.ballSpawnPos.x,
          BOARD_LAYOUT.ballSpawnPos.y,
          ratio,
        );
      }
    }
    this.emitSnapshot();
  }

  private emitSnapshot(): void {
    this.onSnapshot({
      phase: this.rules.phase,
      material: this.material,
      cameraMode: this.cameraMode,
      tiltDeg: this.tiltDeg,
      glassOpacity: this.glassOpacity,
      dramaticSlowMo: this.dramaticSlowMo,
      autoContinue: this.autoContinue,
      muted: this.muted,
      volume: this.volume,
      cashYen: this.rules.cashYen,
      basketBalls: this.rules.basketBalls,
      inFunnelBalls: this.rules.inFunnelBalls,
      payoutTrayBalls: this.rules.payoutTrayBalls,
      pendingPayoutBalls: this.rules.pendingPayoutBalls,
      netProfitYen: this.rules.getNetProfitYen(),
      stagedBetBalls: this.rules.stagedBetBalls,
      activeBet: this.rules.activeBet,
      ladderLevel: this.rules.getLadderLevel(),
      lanes: this.rules.lanes.map((l) => ({ ...l })),
      spinHighlightIndex: this.spinHighlightIndex,
      lastOutcome: this.rules.lastOutcome,
      pullRatio: this.pullRatio,
      isPulling: this.isPulling,
      weakShotReturned: this.weakShotReturned,
      stats: {
        ...this.rules.stats,
        unlockedPrizeIds: [...this.rules.stats.unlockedPrizeIds],
        recentOutcomes: [...this.rules.stats.recentOutcomes],
      },
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);

    const dom = this.scene?.renderer.domElement;
    dom?.removeEventListener('pointerdown', this.handlePointerDownBound);
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    window.removeEventListener('pointercancel', this.handlePointerUpBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);

    this.physics?.dispose();
    this.scene?.dispose();
  }
}
