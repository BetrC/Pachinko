import { SoundEngine } from '../audio/soundEngine';
import { BOARD_LAYOUT } from '../config/boardLayout';
import { MACHINE_CONFIG, type BallMaterialKind } from '../config/machineConfig';
import { RoundRules } from '../core/roundRules';
import type { LaneTier, MachineSnapshot } from '../core/types';
import { initPhysicsRuntime, PachinkoPhysicsWorld } from '../physics/world';
import { loadPachinkoAssets } from '../render3d/assetLoader';
import { SceneManager, type CameraMode, type SceneManagerOptions } from '../render3d/sceneManager';

type SnapshotListener = (snapshot: MachineSnapshot) => void;
type ToastListener = (message: string) => void;

const STORAGE_KEY = 'happy_pachinko_player_v1';

interface WxRuntimeApi {
  getStorageSync?: (key: string) => unknown;
  setStorageSync?: (key: string, value: unknown) => void;
  vibrateShort?: (opts: { type?: 'heavy' | 'medium' | 'light' }) => void;
  setUserCloudStorage?: (opts: {
    KVDataList: Array<{ key: string; value: string }>;
  }) => void;
}

function getWxApi(): WxRuntimeApi | undefined {
  return (globalThis as unknown as { wx?: WxRuntimeApi }).wx;
}

export class SimulatorEngine {
  private readonly container: HTMLElement;
  private readonly onSnapshot: SnapshotListener;
  private readonly onToast?: ToastListener;
  private readonly sceneOptions?: SceneManagerOptions;
  private readonly rules = new RoundRules();
  private readonly audio = new SoundEngine();

  private physics: PachinkoPhysicsWorld | null = null;
  private scene: SceneManager | null = null;

  private rafId = 0;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private disposed = false;
  private paused = false;

  // Settings
  private material: BallMaterialKind = 'steel';
  private cameraMode: CameraMode = 'seated';
  private tiltDeg: number = MACHINE_CONFIG.defaultTiltDeg;
  private glassOpacity = 0.035;
  private dramaticSlowMo = true;
  private autoContinue = false;
  private muted = false;
  private bgmEnabled = true;
  private vibrationEnabled = true;
  private volume = 1.0;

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
  private holdFeedBatchSize = 1;
  private lastBetCount: number = MACHINE_CONFIG.minBet;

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
  private cardFlashTimer = 0;
  private lastCardsAwarded = 0;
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

  constructor(
    container: HTMLElement,
    onSnapshot: SnapshotListener,
    sceneOptions?: SceneManagerOptions,
    onToast?: ToastListener,
  ) {
    this.container = container;
    this.onSnapshot = onSnapshot;
    this.sceneOptions = sceneOptions;
    this.onToast = onToast;

    this.handlePointerDownBound = (e) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e) => this.onPointerMove(e);
    this.handlePointerUpBound = () => this.onPointerUp();
    this.handleKeyDownBound = (e) => this.onKeyDown(e);
    this.handleKeyUpBound = (e) => this.onKeyUp(e);

    this.loadPersistedPlayer();
  }

  private loadPersistedPlayer(): void {
    try {
      const wxApi = getWxApi();
      const raw =
        wxApi && typeof wxApi.getStorageSync === 'function'
          ? wxApi.getStorageSync(STORAGE_KEY)
          : typeof localStorage !== 'undefined'
            ? localStorage.getItem(STORAGE_KEY)
            : null;
      if (raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (parsed && typeof parsed === 'object') {
          this.rules.importPersistedState(parsed);
        }
      }
      this.material = this.rules.equippedSkins.ball === 'ceramic' ? 'ceramic' : 'steel';
    } catch {
      // ignore corrupted storage
    }
  }

  private persistPlayer(): void {
    try {
      const data = this.rules.exportPersistedState();
      const wxApi = getWxApi();
      if (wxApi && typeof wxApi.setStorageSync === 'function') {
        wxApi.setStorageSync(STORAGE_KEY, data);
      } else if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      }
    } catch {
      // ignore quota errors
    }
  }

  private reportScoreToWeChatCloud(): void {
    try {
      const wxApi = getWxApi();
      if (wxApi && typeof wxApi.setUserCloudStorage === 'function') {
        wxApi.setUserCloudStorage({
          KVDataList: [
            { key: 'dailyScore', value: String(this.rules.dailyScore) },
            { key: 'totalScore', value: String(this.rules.totalScore) },
            { key: 'cards', value: String(this.rules.cards) },
          ],
        });
      }
    } catch {
      // ignore outside WeChat
    }
  }

  public async start(onProgress?: (progress: number, label: string) => void): Promise<void> {
    onProgress?.(0.15, '正在初始化物理引擎...');
    let physDone = false;
    let assetsDone = false;
    const reportProgress = () => {
      if (physDone && assetsDone) onProgress?.(0.88, '正在组装 3D 机台...');
      else if (physDone) onProgress?.(0.55, '正在加载 3D 机台资源...');
      else if (assetsDone) onProgress?.(0.65, '正在加载物理引擎...');
    };
    const [, assets] = await Promise.all([
      initPhysicsRuntime().then(() => {
        physDone = true;
        reportProgress();
      }),
      loadPachinkoAssets().then((a) => {
        assetsDone = true;
        reportProgress();
        return a;
      }),
    ]);
    if (this.disposed) return;

    this.physics = new PachinkoPhysicsWorld(BOARD_LAYOUT);
    this.physics.setMaterial(this.material);
    this.physics.setTiltDeg(this.tiltDeg);

    this.scene = new SceneManager(this.container, BOARD_LAYOUT, assets, this.sceneOptions);
    onProgress?.(1.0, '加载完成');
    this.scene.setBallMaterial(this.material);
    this.scene.applyEquippedSkins(this.rules.equippedSkins);
    this.scene.setGlassOpacity(this.glassOpacity);
    this.scene.setTiltDeg(this.tiltDeg);
    this.scene.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.scene.basketAndTray.setPayoutTrayBallCount(this.rules.payoutTrayBalls);
    this.scene.basketAndTray.setLobbyMode(this.scene.isLobbyMode());
    this.scene.basketAndTray.setState(
      this.rules.phase,
      this.rules.stagedBetBalls,
      this.rules.inFunnelBalls,
      this.rules.activeBet,
    );
    this.scene.basketAndTray.setFunnelBallEnteredHandler(() => this.onFunnelBallEntered());

    if (!this.sceneOptions?.isWeChatMiniGame) {
      const dom = this.scene.renderer.domElement;
      dom.addEventListener('pointerdown', this.handlePointerDownBound);
      window.addEventListener('pointermove', this.handlePointerMoveBound);
      window.addEventListener('pointerup', this.handlePointerUpBound);
      window.addEventListener('pointercancel', this.handlePointerUpBound);
      window.addEventListener('keydown', this.handleKeyDownBound);
      window.addEventListener('keyup', this.handleKeyUpBound);
    }

    this.persistPlayer();
    this.reportScoreToWeChatCloud();
    this.emitSnapshot();
    this.lastTimeMs = performance.now();
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private settleAndCollectPendingRewards(): void {
    if (this.rules.pendingPayoutBalls > 0) {
      this.rules.dispenseAllPayoutBalls();
      this.payoutDelayTimer = 0;
      this.payoutAccum = 0;
      this.payoutWaveTotal = 0;
      this.payoutRemainingTime = 0;
    }
    if (this.rules.payoutTrayBalls > 0) {
      this.rules.collectPayoutTrayBalls();
    }
    this.scene?.basketAndTray.setPayoutTrayBallCount(0);
    this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.persistPlayer();
    this.reportScoreToWeChatCloud();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.audio.suspend();
      this.settleAndCollectPendingRewards();
      this.emitSnapshot();
    } else {
      this.audio.resume();
      this.lastTimeMs = performance.now();
    }
  }

  private loop(nowMs: number): void {
    if (this.disposed || !this.physics || !this.scene) return;
    if (this.paused) {
      this.rafId = requestAnimationFrame((t) => this.loop(t));
      return;
    }

    const rawDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;
    this.elapsedSec += rawDt;

    // 1. Hold-to-feed continuous ball feeding (supports both +1 and +5!)
    if (this.isHoldFeeding) {
      this.holdFeedAccum += rawDt;
      const holdInterval = this.holdFeedBatchSize >= 5 ? 0.24 : 0.115;
      if (this.holdFeedAccum >= holdInterval) {
        this.holdFeedAccum = 0;
        const fed =
          this.holdFeedBatchSize > 1
            ? this.feedBatchBalls(this.holdFeedBatchSize)
            : this.feedOneBall()
              ? 1
              : 0;
        if (fed <= 0) {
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

    // 5. Win highlight timer, card flash & optional Auto-continue pacing
    if (this.cardFlashTimer > 0) {
      this.cardFlashTimer = Math.max(0, this.cardFlashTimer - rawDt);
    }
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
        const repeatCount = Math.min(Math.max(MACHINE_CONFIG.minBet, this.lastBetCount), this.rules.basketBalls);
        if (repeatCount >= MACHINE_CONFIG.minBet) {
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
            outcome.cardsAwarded > 0
              ? `×${outcome.multiplier} · ★ 弹珠卡 +${outcome.cardsAwarded}!`
              : outcome.comboAfter >= 2
                ? `×${outcome.multiplier} · ${outcome.comboAfter}连中出珠!`
                : `×${outcome.multiplier} 奖励落盘`;
          this.scene.basketAndTray.beginPayoutTicker(subtitle, outcome.tier);
          this.audio.playWinFanfare(outcome.tier, outcome.comboAfter);
          if (outcome.cardsAwarded > 0) {
            this.cardFlashTimer = 3.2;
            this.lastCardsAwarded = outcome.cardsAwarded;
            this.scene.playfield.cardDispenser.triggerCardEject(outcome.cardsAwarded);
            this.scene.hands.triggerPickupCard();
            this.audio.playCardAwarded(outcome.cardsAwarded);
          }
          this.audio.playPayoutGateOpen();
          this.vibrate([18, 36, 26]);
          this.persistPlayer();
          this.reportScoreToWeChatCloud();
        } else {
          this.winningSlotIndex = -1;
          this.audio.playMiss();
          this.persistPlayer();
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
        cards: this.rules.cards,
        cardFlashActive: this.cardFlashTimer > 0,
        lastCardsAwarded: this.lastCardsAwarded,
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
      this.rules.activeBet,
    );
    this.scene.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.scene.basketAndTray.setPayoutTrayBallCount(this.rules.payoutTrayBalls);
    this.scene.basketAndTray.setLobbyMode(this.scene.isLobbyMode());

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
    if (!this.vibrationEnabled) return;
    const wxApi = getWxApi();
    if (wxApi && typeof wxApi.vibrateShort === 'function') {
      wxApi.vibrateShort({ type: Array.isArray(pattern) ? 'medium' : 'light' });
      return;
    }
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

    const currentQueued = this.rules.stagedBetBalls + this.rules.inFunnelBalls;
    if (currentQueued < MACHINE_CONFIG.minBet) {
      const need = MACHINE_CONFIG.minBet - currentQueued;
      this.onToast?.(`请先投满至少 ${MACHINE_CONFIG.minBet} 颗弹珠（还差 ${need} 颗）`);
      return;
    }
    if (!this.rules.canConfirmStart()) return;

    this.scene?.basketAndTray.flushAllFunnelBalls();
    const betCount = this.rules.stagedBetBalls + this.rules.inFunnelBalls;
    if (!this.rules.confirmStartRound()) return;

    this.lastBetCount = Math.max(MACHINE_CONFIG.minBet, betCount);
    this.betSpinTimer = 0;
    this.spinStepAccum = 0;
    this.spinHighlightIndex = 0;
    this.winningSlotIndex = -1;
    this.weakShotReturned = false;
    this.slowMoTriggeredThisRound = false;

    this.scene?.hands.triggerPressStart();
    this.scene?.basketAndTray.triggerStartButtonPress();
    this.audio.playMarqueeStep(0);
    this.persistPlayer();
    this.reportScoreToWeChatCloud();
    this.emitSnapshot();
  }

  public repeatLastBet(): void {
    const needed = Math.max(MACHINE_CONFIG.minBet, this.lastBetCount);
    this.feedBatchBalls(needed);
  }

  public claimDailyFreeBalls(): number {
    this.audio.unlock();
    const gained = this.rules.claimDailyFreeBalls();
    if (gained > 0) {
      this.audio.playCoinPackBuy();
      this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
      this.persistPlayer();
      this.emitSnapshot();
    }
    return gained;
  }

  public exchangeCardForBalls(count = 1): number {
    this.audio.unlock();
    const gained = this.rules.exchangeCardForBalls(count);
    if (gained > 0) {
      this.audio.playCoinPackBuy();
      this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
      this.persistPlayer();
      this.emitSnapshot();
    }
    return gained;
  }

  public buyOrEquipSkin(skinId: string): boolean {
    this.audio.unlock();
    if (!this.rules.buyOrEquipSkin(skinId)) return false;
    const mat: BallMaterialKind = this.rules.equippedSkins.ball === 'ceramic' ? 'ceramic' : 'steel';
    this.material = mat;
    this.physics?.setMaterial(mat);
    this.audio.setMaterial(mat);
    this.scene?.applyEquippedSkins(this.rules.equippedSkins);
    this.audio.playCoinPackBuy();
    this.persistPlayer();
    this.reportScoreToWeChatCloud();
    this.emitSnapshot();
    return true;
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
    this.persistPlayer();
    this.reportScoreToWeChatCloud();
    this.emitSnapshot();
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
    this.cardFlashTimer = 0;
    this.scene?.setDramaticFocus(false);
    this.scene?.basketAndTray.flushAllFunnelBalls();
    this.scene?.basketAndTray.setBasketBallCount(this.rules.basketBalls);
    this.scene?.basketAndTray.setPayoutTrayBallCount(0);
    this.audio.playCoinPackBuy();
    this.persistPlayer();
    this.reportScoreToWeChatCloud();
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

  public unlockAudio(): void {
    this.audio.unlock();
  }

  public setBgmEnabled(enabled: boolean): void {
    this.bgmEnabled = enabled;
    this.audio.unlock();
    this.audio.setBgmEnabled(enabled);
    this.emitSnapshot();
  }

  public setVibrationEnabled(enabled: boolean): void {
    this.vibrationEnabled = enabled;
    this.emitSnapshot();
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, Math.round(volume * 100) / 100));
    this.audio.unlock();
    if (this.volume > 0 && this.muted) {
      this.muted = false;
      this.audio.setMuted(false);
    }
    this.audio.setVolume(this.volume);
    this.emitSnapshot();
  }

  // ---- Direct 3D Interaction & Keyboard Handling ----

  public setLobbyMode(inLobby: boolean): void {
    this.audio.unlock();
    this.isHoldFeeding = false;
    this.isPulling = false;
    this.pullRatio = 0;
    if (inLobby) {
      this.settleAndCollectPendingRewards();
    }
    this.scene?.setLobbyMode(inLobby);
    this.scene?.basketAndTray.setLobbyMode(inLobby);
    this.emitSnapshot();
  }

  public handleTouchStart(clientX: number, clientY: number): void {
    this.audio.unlock();
    if (!this.scene || this.scene.isLobbyMode()) return;
    const hit = this.scene.hitTestInteractive(clientX, clientY);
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
        this.holdFeedBatchSize = 1;
        this.isHoldFeeding = true;
        this.holdFeedAccum = -0.18;
      } else if (this.rules.canClaimDailyFreeBalls()) {
        this.claimDailyFreeBalls();
      }
      return;
    }

    if (hit.kind === 'feed5') {
      if (this.feedBatchBalls(5) > 0) {
        this.holdFeedBatchSize = 5;
        this.isHoldFeeding = true;
        this.holdFeedAccum = -0.22;
      } else if (this.rules.canClaimDailyFreeBalls()) {
        this.claimDailyFreeBalls();
      }
      return;
    }

    if (hit.kind === 'basket') {
      if (this.rules.payoutTrayBalls > 0 && this.rules.pendingPayoutBalls === 0) {
        this.collectPayoutTray();
      } else if (this.rules.canFeedBall()) {
        this.feedOneBall();
      } else if (this.rules.canClaimDailyFreeBalls()) {
        this.claimDailyFreeBalls();
      }
      return;
    }

    if (hit.kind === 'start') {
      this.confirmStartRound();
      return;
    }

    if (hit.kind === 'plunger') {
      if (this.rules.phase === 'IDLE' || this.rules.phase === 'ROUND_MISS') {
        const queued = this.rules.stagedBetBalls + this.rules.inFunnelBalls;
        if (queued < MACHINE_CONFIG.minBet) {
          this.onToast?.(`请先点击「+5 连投」投入至少 ${MACHINE_CONFIG.minBet} 颗弹珠`);
        } else {
          this.onToast?.('请先点击「开始 PLAY」锁定倍率后再拉杆发射');
        }
        return;
      }
      if (this.rules.phase === 'READY_TO_LAUNCH') {
        this.isPulling = true;
        this.isChargingByKeyOrButton = false;
        this.dragStartY = clientY;
        this.pullRatio = 0.08;
        this.lastSpringTickBucket = 0;
        this.weakShotReturned = false;
        this.emitSnapshot();
      }
    }
  }

  public handleTouchMove(_clientX: number, clientY: number): void {
    if (!this.isPulling || this.isChargingByKeyOrButton) return;
    const deltaY = Math.max(0, clientY - this.dragStartY);
    this.pullRatio = Math.max(0.05, Math.min(1, deltaY / 155));
    this.checkSpringTickSound();
    this.uiDirty = true;
  }

  public handleTouchEnd(): void {
    this.isHoldFeeding = false;
    if (!this.isPulling || this.isChargingByKeyOrButton) return;
    this.commitPlungerRelease();
  }

  private onPointerDown(e: PointerEvent): void {
    this.handleTouchStart(e.clientX, e.clientY);
  }

  private onPointerMove(e: PointerEvent): void {
    this.handleTouchMove(e.clientX, e.clientY);
  }

  private onPointerUp(): void {
    this.handleTouchEnd();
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

  public getSnapshot(): MachineSnapshot {
    return {
      phase: this.rules.phase,
      material: this.material,
      cameraMode: this.cameraMode,
      tiltDeg: this.tiltDeg,
      glassOpacity: this.glassOpacity,
      dramaticSlowMo: this.dramaticSlowMo,
      autoContinue: this.autoContinue,
      muted: this.muted,
      bgmEnabled: this.bgmEnabled,
      vibrationEnabled: this.vibrationEnabled,
      volume: this.volume,
      basketBalls: this.rules.basketBalls,
      inFunnelBalls: this.rules.inFunnelBalls,
      payoutTrayBalls: this.rules.payoutTrayBalls,
      pendingPayoutBalls: this.rules.pendingPayoutBalls,
      cards: this.rules.cards,
      dailyScore: this.rules.dailyScore,
      totalScore: this.rules.totalScore,
      dailyClaimsLeft: this.rules.getDailyClaimsLeft(),
      canClaimDailyFree: this.rules.canClaimDailyFreeBalls(),
      ownedSkins: [...this.rules.ownedSkins],
      equippedSkins: { ...this.rules.equippedSkins },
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
    };
  }

  private emitSnapshot(): void {
    this.onSnapshot(this.getSnapshot());
  }

  public dispose(): void {
    this.disposed = true;
    this.audio.stopBgmLoop();
    this.settleAndCollectPendingRewards();
    cancelAnimationFrame(this.rafId);

    if (!this.sceneOptions?.isWeChatMiniGame) {
      const dom = this.scene?.renderer.domElement;
      dom?.removeEventListener('pointerdown', this.handlePointerDownBound);
      window.removeEventListener('pointermove', this.handlePointerMoveBound);
      window.removeEventListener('pointerup', this.handlePointerUpBound);
      window.removeEventListener('pointercancel', this.handlePointerUpBound);
      window.removeEventListener('keydown', this.handleKeyDownBound);
      window.removeEventListener('keyup', this.handleKeyUpBound);
    }

    this.physics?.dispose();
    this.scene?.dispose();
  }
}
