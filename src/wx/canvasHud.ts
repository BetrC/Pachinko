import * as THREE from 'three';
import { MACHINE_CONFIG, SKIN_CATALOG, type SkinCategory } from '../config/machineConfig';
import type { MachineSnapshot } from '../core/types';
import type { WxGlobalApi, WxSystemMetrics } from './wxAdapter';

type MenuTab = 'supply' | 'skins' | 'rank' | 'settings';
type RankMode = 'daily' | 'total';
type ViewMode = 'lobby' | 'playing';

interface HitRect {
  x: number;
  y: number;
  w: number;
  h: number;
  onTap: () => void;
}

export interface CanvasHudActions {
  onEnterGame: () => void;
  onReturnLobby: () => void;
  onToggleMute: () => void;
  onToggleBgm: () => void;
  onSetVolume: (volume: number) => void;
  onToggleVibration: () => void;
  onToggleCamera: () => void;
  onToggleAutoContinue: () => void;
  onSkipPayout: () => void;
  onClaimDailyFree: () => void;
  onExchangeCard: () => void;
  onBuyOrEquipSkin: (skinId: string) => void;
}

/**
 * Minimalist WeChat Mini Game Canvas 2D HUD composited cleanly onto Three.js:
 * - ZERO bottom bar (100% unobstructed view of 3D gloved hands, payout tray & spring plunger!)
 * - Top-left compact floating pill aligned with WeChat's top-right capsule: [菜单] [静音] [视角] (+ [立即结完] while paying)
 * - Tap [菜单] to open a sleek obsidian-glass modal with 4 tabs: 每日补给/弹珠卡兑换, 皮肤商店, 微信好友排行, 设置
 */
export class WeChatCanvasHud {
  private readonly wx: WxGlobalApi;
  private readonly metrics: WxSystemMetrics;
  private readonly actions: CanvasHudActions;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly hudScene = new THREE.Scene();
  private readonly hudCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  private sharedRankTex: THREE.CanvasTexture | null = null;
  private sharedRankMesh: THREE.Mesh | null = null;

  private snapshot: MachineSnapshot | null = null;
  private viewMode: ViewMode = 'lobby';
  private menuOpen = false;
  private activeTab: MenuTab = 'supply';
  private skinCategory: SkinCategory = 'ball';
  private rankMode: RankMode = 'daily';
  /** 1 = feed >=5 balls, 2 = tap START, 3 = drag plunger to launch, 0 = completed */
  private tutorialStep: 0 | 1 | 2 | 3 = 1;
  private toastMessage = '';
  private toastExpiresAt = 0;
  private menuAnim = 0;
  private lobbyAnim = 1;
  private toastAnim = 0;
  private lastRenderMs = 0;
  private hitRects: HitRect[] = [];
  private dirty = true;

  constructor(wx: WxGlobalApi, metrics: WxSystemMetrics, actions: CanvasHudActions) {
    this.wx = wx;
    this.metrics = metrics;
    this.actions = actions;

    // Load persisted first-time tutorial completion flag
    try {
      const wxStorage = wx as unknown as { getStorageSync?: (k: string) => unknown };
      const done =
        typeof wxStorage.getStorageSync === 'function'
          ? wxStorage.getStorageSync('happy_pachinko_tutorial_done')
          : typeof localStorage !== 'undefined'
            ? localStorage.getItem('happy_pachinko_tutorial_done')
            : null;
      if (done === true || done === '1' || done === 'true') {
        this.tutorialStep = 0;
      }
    } catch {
      // ignore storage errors
    }

    this.canvas = wx.createCanvas();
    this.canvas.width = Math.round(metrics.width * metrics.dpr);
    this.canvas.height = Math.round(metrics.height * metrics.dpr);
    this.ctx = this.canvas.getContext('2d')!;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;

    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.hudScene.add(quad);

    // Mount WeChat Open Data Context sharedCanvas as a native WebGL CanvasTexture quad
    // (WeChat Mini Game supports WebGL texImage2D on sharedCanvas, whereas 2D ctx.drawImage onto an offscreen canvas can render blank!)
    try {
      const odc = this.wx.getOpenDataContext?.();
      if (odc && odc.canvas) {
        this.sharedRankTex = new THREE.CanvasTexture(odc.canvas);
        this.sharedRankTex.colorSpace = THREE.SRGBColorSpace;
        this.sharedRankTex.minFilter = THREE.LinearFilter;
        this.sharedRankTex.magFilter = THREE.LinearFilter;
        this.sharedRankMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial({
            map: this.sharedRankTex,
            transparent: true,
            depthTest: false,
            depthWrite: false,
          }),
        );
        this.sharedRankMesh.visible = false;
        this.sharedRankMesh.renderOrder = 2;
        this.hudScene.add(this.sharedRankMesh);
      }
    } catch {
      // ignore outside WeChat
    }
  }

  private markTutorialDone(): void {
    this.tutorialStep = 0;
    try {
      const wxStorage = this.wx as unknown as { setStorageSync?: (k: string, v: unknown) => void };
      if (typeof wxStorage.setStorageSync === 'function') {
        wxStorage.setStorageSync('happy_pachinko_tutorial_done', true);
      } else if (typeof localStorage !== 'undefined') {
        localStorage.setItem('happy_pachinko_tutorial_done', '1');
      }
    } catch {
      // ignore
    }
  }

  public updateSnapshot(snap: MachineSnapshot): void {
    this.snapshot = snap;
    if (this.tutorialStep === 1 && snap.stagedBetBalls + snap.inFunnelBalls >= MACHINE_CONFIG.minBet) {
      this.tutorialStep = 2;
    } else if (
      this.tutorialStep === 2 &&
      (snap.phase === 'BET_SPINNING' || snap.phase === 'READY_TO_LAUNCH')
    ) {
      this.tutorialStep = 3;
    } else if (this.tutorialStep === 3 && snap.phase === 'BALL_IN_PLAY') {
      this.markTutorialDone();
    }
    this.dirty = true;
  }

  public isModalOpen(): boolean {
    return this.menuOpen;
  }

  /**
   * Handles a tap at logical screen coordinates (clientX, clientY).
   * Returns true if the HUD consumed the touch (blocking 3D scene raycast).
   */
  public handleTap(x: number, y: number): boolean {
    for (let i = this.hitRects.length - 1; i >= 0; i--) {
      const r = this.hitRects[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        r.onTap();
        this.dirty = true;
        return true;
      }
    }
    if (this.menuOpen) {
      // Tap outside modal closes it cleanly
      this.menuOpen = false;
      this.dirty = true;
      return true;
    }
    return false;
  }

  public showToast(message: string, durationMs = 2200): void {
    this.toastMessage = message;
    this.toastExpiresAt = Date.now() + durationMs;
    this.dirty = true;
  }

  /**
   * Renders an instant loading progress screen on the WebGL main canvas before 3D assets finish loading (zero black screen!).
   */
  public renderLoading(renderer: THREE.WebGLRenderer, progress: number, label: string): void {
    const ctx = this.ctx;
    const { width: W, height: H, dpr } = this.metrics;
    const pct = Math.max(0, Math.min(1, progress));

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#090807';
    ctx.fillRect(0, 0, W, H);

    // Warm subtle radial glow behind title
    const cx = W / 2;
    const cy = H * 0.44;
    const glow = ctx.createRadialGradient(cx, cy, 12, cx, cy, 180);
    glow.addColorStop(0, 'rgba(234, 94, 30, 0.24)');
    glow.addColorStop(1, 'rgba(9, 8, 7, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff8ec';
    ctx.font = '900 32px sans-serif';
    ctx.fillText('快乐弹珠球', cx, cy - 4);

    // Progress bar track
    const barW = Math.min(240, W - 80);
    const barH = 10;
    const barX = (W - barW) / 2;
    const barY = cy + 34;
    this.drawRoundRect(ctx, barX, barY, barW, barH, 5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();

    // Progress bar fill
    const fillW = Math.max(10, barW * pct);
    this.drawRoundRect(ctx, barX, barY, fillW, barH, 5);
    const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    grad.addColorStop(0, '#ff8c38');
    grad.addColorStop(1, '#ffd43b');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '12px sans-serif';
    ctx.fillText(`${label}  ${Math.round(pct * 100)}%`, cx, barY + 28);
    ctx.restore();

    this.texture.needsUpdate = true;
    renderer.clear();
    renderer.render(this.hudScene, this.hudCamera);
  }

  public render(renderer: THREE.WebGLRenderer): void {
    const now = Date.now();
    const dt = this.lastRenderMs > 0 ? Math.min(0.05, Math.max(0.001, (now - this.lastRenderMs) / 1000)) : 0.016;
    this.lastRenderMs = now;

    if (this.toastMessage && now >= this.toastExpiresAt) {
      this.toastMessage = '';
      this.dirty = true;
    }

    const stepTowards = (cur: number, target: number, speed: number): number => {
      if (Math.abs(cur - target) < 0.004) return target;
      const next = cur + (target - cur) * Math.min(1, dt * speed);
      return Math.abs(next - target) < 0.004 ? target : next;
    };

    const menuTarget = this.menuOpen ? 1 : 0;
    const nextMenu = stepTowards(this.menuAnim, menuTarget, this.menuOpen ? 14 : 18);
    if (nextMenu !== this.menuAnim) {
      this.menuAnim = nextMenu;
      this.dirty = true;
    }

    const lobbyTarget = this.viewMode === 'lobby' ? 1 : 0;
    const nextLobby = stepTowards(this.lobbyAnim, lobbyTarget, 11);
    if (nextLobby !== this.lobbyAnim) {
      this.lobbyAnim = nextLobby;
      this.dirty = true;
    }

    const toastTarget = this.toastMessage && now < this.toastExpiresAt ? 1 : 0;
    const nextToast = stepTowards(this.toastAnim, toastTarget, 16);
    if (nextToast !== this.toastAnim) {
      this.toastAnim = nextToast;
      this.dirty = true;
    }

    if (this.dirty) {
      this.redraw();
      this.dirty = false;
    }

    const showRankOverlay = this.menuOpen && this.menuAnim >= 0.82 && this.activeTab === 'rank';
    if (this.sharedRankMesh && this.sharedRankTex) {
      this.sharedRankMesh.visible = showRankOverlay;
      if (showRankOverlay) {
        this.sharedRankTex.needsUpdate = true;
      }
    }
    renderer.clearDepth();
    renderer.render(this.hudScene, this.hudCamera);
  }

  private addHit(x: number, y: number, w: number, h: number, onTap: () => void): void {
    this.hitRects.push({ x, y, w, h, onTap });
  }

  private drawRoundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private notifyOpenDataRank(): void {
    try {
      const odc = this.wx.getOpenDataContext?.();
      if (odc) {
        // WeChat requires setting sharedCanvas dimensions from the main domain BEFORE postMessage.
        // IMPORTANT: Only assign width/height when they actually change — reassigning the same value
        // clears the 2D backing store and races with openDataContext rendering during tab switches!
        if (odc.canvas) {
          const targetW = Math.round((this.metrics.width - 52) * this.metrics.dpr);
          const targetH = Math.round(280 * this.metrics.dpr);
          if (odc.canvas.width !== targetW) odc.canvas.width = targetW;
          if (odc.canvas.height !== targetH) odc.canvas.height = targetH;
        }
        odc.postMessage({
          type: 'SHOW_RANK',
          mode: this.rankMode,
          selfDailyScore: this.snapshot?.dailyScore ?? 0,
          selfTotalScore: this.snapshot?.totalScore ?? 0,
          selfCards: this.snapshot?.cards ?? 0,
        });
      }
    } catch {
      // ignore if openDataContext unavailable
    }
  }

  private redraw(): void {
    const ctx = this.ctx;
    const { width: W, height: H, dpr, capsuleTop, capsuleHeight } = this.metrics;
    this.hitRects = [];

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const snap = this.snapshot;
    if (!snap) {
      ctx.restore();
      this.texture.needsUpdate = true;
      return;
    }

    // 1. Lobby & Playing HUD with smooth cross-fade + slide transitions
    if (this.lobbyAnim > 0.01) {
      ctx.save();
      ctx.globalAlpha = this.lobbyAnim;
      ctx.translate(0, (1 - this.lobbyAnim) * 26);
      this.drawLobbyOverlay(ctx, snap, W, H, capsuleTop, capsuleHeight);
      ctx.restore();
    }
    const playAlpha = 1 - this.lobbyAnim;
    if (playAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = playAlpha;
      ctx.translate(0, -(1 - playAlpha) * 22);
      this.drawPlayingTopBar(ctx, snap, capsuleTop, capsuleHeight);
      if (this.tutorialStep > 0 && !this.menuOpen) {
        this.drawOnboardingGuide(ctx, W, capsuleTop + Math.max(32, capsuleHeight) + 10);
      }
      ctx.restore();
    }

    // 2. Menu Modal Sheet with smooth fade + pop-in/out scale animation
    if (this.menuAnim > 0.01) {
      this.drawMenuModal(ctx, snap, W, H, this.menuAnim);
    }

    // 3. Smart Floating Toast Banner with smooth pop-in & fade-out
    if (this.toastAnim > 0.01 && this.toastMessage) {
      const tw = Math.min(316, W - 32);
      const th = 38;
      const tx = (W - tw) / 2;
      const ty = H * 0.44;
      const scale = 0.92 + 0.08 * this.toastAnim;
      ctx.save();
      ctx.globalAlpha = this.toastAnim;
      ctx.translate(W / 2, ty + th / 2);
      ctx.scale(scale, scale);
      ctx.translate(-W / 2, -(ty + th / 2));
      this.drawRoundRect(ctx, tx, ty, tw, th, 19);
      ctx.fillStyle = 'rgba(16, 15, 18, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 184, 77, 0.88)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff3bf';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(this.toastMessage, W / 2, ty + th / 2 + 0.5);
      ctx.restore();
    }

    ctx.restore();
    this.texture.needsUpdate = true;
  }

  private drawLobbyOverlay(
    ctx: CanvasRenderingContext2D,
    snap: MachineSnapshot,
    W: number,
    H: number,
    capsuleTop: number,
    capsuleHeight: number,
  ): void {
    // Top-left mute icon aligned with WeChat capsule
    const iconSize = Math.max(32, capsuleHeight);
    this.drawRoundRect(ctx, 12, capsuleTop, iconSize, iconSize, iconSize / 2);
    ctx.fillStyle = 'rgba(16, 15, 14, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 244, 226, 0.24)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = snap.muted ? '#868e96' : '#f5efe6';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(snap.muted ? '🔇' : '🔊', 12 + iconSize / 2, capsuleTop + iconSize / 2 + 1);
    this.addHit(12, capsuleTop, iconSize, iconSize, () => this.actions.onToggleMute());

    // Brand Title + Live Asset Pill below WeChat capsule
    const titleY = capsuleTop + iconSize + 32;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(234, 94, 30, 0.65)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#fff8ec';
    ctx.font = '900 32px sans-serif';
    ctx.fillText('快乐弹珠球', W / 2, titleY);
    ctx.shadowBlur = 0;

    // Compact live player stats pill
    const statW = Math.min(286, W - 40);
    const statH = 30;
    const statX = (W - statW) / 2;
    const statY = titleY + 28;
    this.drawRoundRect(ctx, statX, statY, statW, statH, 15);
    ctx.fillStyle = 'rgba(14, 15, 20, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 212, 59, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#f5efe6';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(
      `弹珠 ${snap.basketBalls}   ·   🃏 弹珠卡 ${snap.cards}   ·   今日 ${snap.dailyScore}分`,
      W / 2,
      statY + statH / 2 + 0.5,
    );
    ctx.restore();

    // Bottom Hero CTA: 「开始游戏」 (flies 3D camera into first-person playing view!)
    const ctaW = Math.min(236, W - 64);
    const ctaH = 54;
    const ctaX = (W - ctaW) / 2;
    const ctaY = H - 156;

    const grad = ctx.createLinearGradient(ctaX, ctaY, ctaX, ctaY + ctaH);
    grad.addColorStop(0, '#ff8c38');
    grad.addColorStop(1, '#d9480f');
    this.drawRoundRect(ctx, ctaX, ctaY, ctaW, ctaH, 27);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 243, 191, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 20px sans-serif';
    ctx.fillText('▶  开始游戏', W / 2, ctaY + ctaH / 2 + 1);
    this.addHit(ctaX, ctaY, ctaW, ctaH, () => {
      this.viewMode = 'playing';
      this.menuOpen = false;
      this.actions.onEnterGame();
    });

    // Bottom 4 Lobby Shortcut Buttons
    const shortcuts: Array<{ icon: string; label: string; tab: MenuTab; badge?: boolean }> = [
      { icon: '🎁', label: '每日免费', tab: 'supply', badge: snap.canClaimDailyFree },
      { icon: '🃏', label: '弹珠卡兑换', tab: 'supply' },
      { icon: '🎨', label: '皮肤商店', tab: 'skins' },
      { icon: '🏆', label: '好友排行', tab: 'rank' },
    ];
    const rowW = Math.min(344, W - 24);
    const gap = 8;
    const btnW = (rowW - gap * 3) / 4;
    const btnH = 56;
    const startX = (W - rowW) / 2;
    const btnY = ctaY + ctaH + 18;

    shortcuts.forEach((sc, idx) => {
      const bx = startX + idx * (btnW + gap);
      this.drawRoundRect(ctx, bx, btnY, btnW, btnH, 14);
      ctx.fillStyle = 'rgba(16, 17, 22, 0.84)';
      ctx.fill();
      ctx.strokeStyle = sc.badge ? 'rgba(255, 212, 59, 0.85)' : 'rgba(255, 244, 226, 0.22)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '18px sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(sc.icon, bx + btnW / 2, btnY + 21);
      ctx.font = 'bold 11px sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(sc.label, bx + btnW / 2, btnY + 42);

      if (sc.badge) {
        ctx.beginPath();
        ctx.arc(bx + btnW - 9, btnY + 9, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#ff6b35';
        ctx.fill();
      }

      this.addHit(bx, btnY, btnW, btnH, () => {
        this.activeTab = sc.tab;
        this.menuOpen = true;
        if (sc.tab === 'rank') this.notifyOpenDataRank();
      });
    });
  }

  private drawPlayingTopBar(
    ctx: CanvasRenderingContext2D,
    snap: MachineSnapshot,
    capsuleTop: number,
    capsuleHeight: number,
  ): void {
    // 1. Top-Left Minimal Floating Pill (aligned with WeChat top-right capsule, ZERO bottom bar!)
    const pillY = capsuleTop;
    const pillH = Math.max(32, capsuleHeight);
    let cursorX = 10;

    // [← 大厅] back to exterior lobby button
    const backW = 62;
    this.drawRoundRect(ctx, cursorX, pillY, backW, pillH, pillH / 2);
    ctx.fillStyle = 'rgba(16, 15, 14, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 244, 226, 0.24)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#f5efe6';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('← 大厅', cursorX + backW / 2, pillY + pillH / 2 + 0.5);
    this.addHit(cursorX, pillY, backW, pillH, () => {
      this.menuOpen = false;
      this.viewMode = 'lobby';
      this.actions.onReturnLobby();
    });
    cursorX += backW + 6;

    // [☰ 菜单] button
    const menuW = 66;
    this.drawRoundRect(ctx, cursorX, pillY, menuW, pillH, pillH / 2);
    ctx.fillStyle = 'rgba(16, 15, 14, 0.78)';
    ctx.fill();
    ctx.strokeStyle = snap.canClaimDailyFree ? 'rgba(255, 212, 59, 0.85)' : 'rgba(255, 244, 226, 0.24)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#f5efe6';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('☰ 菜单', cursorX + menuW / 2, pillY + pillH / 2 + 0.5);

    if (snap.canClaimDailyFree) {
      ctx.beginPath();
      ctx.arc(cursorX + menuW - 7, pillY + 7, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#ff6b35';
      ctx.fill();
    }
    this.addHit(cursorX, pillY, menuW, pillH, () => {
      this.menuOpen = !this.menuOpen;
      if (this.menuOpen && this.activeTab === 'rank') {
        this.notifyOpenDataRank();
      }
    });
    cursorX += menuW + 6;

    // [🔊 / 🔇] Mute icon button
    const iconSize = pillH;
    this.drawRoundRect(ctx, cursorX, pillY, iconSize, iconSize, iconSize / 2);
    ctx.fillStyle = 'rgba(16, 15, 14, 0.76)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 244, 226, 0.22)';
    ctx.stroke();
    ctx.fillStyle = snap.muted ? '#868e96' : '#f5efe6';
    ctx.font = '14px sans-serif';
    ctx.fillText(snap.muted ? '🔇' : '🔊', cursorX + iconSize / 2, pillY + iconSize / 2 + 1);
    this.addHit(cursorX, pillY, iconSize, iconSize, () => this.actions.onToggleMute());
    cursorX += iconSize + 6;

    // [📷] Camera toggle icon button
    this.drawRoundRect(ctx, cursorX, pillY, iconSize, iconSize, iconSize / 2);
    ctx.fillStyle = 'rgba(16, 15, 14, 0.76)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 244, 226, 0.22)';
    ctx.stroke();
    ctx.fillStyle = '#f5efe6';
    ctx.fillText('📷', cursorX + iconSize / 2, pillY + iconSize / 2 + 1);
    this.addHit(cursorX, pillY, iconSize, iconSize, () => this.actions.onToggleCamera());
    cursorX += iconSize + 6;

    // Optional [⚡ 立即结完] pill placed cleanly on a second row below ← 大厅 so it NEVER touches the WeChat top-right capsule!
    if (snap.pendingPayoutBalls > 0 && !this.menuOpen) {
      const skipW = 86;
      const skipX = 10;
      const skipY = pillY + pillH + 8;
      this.drawRoundRect(ctx, skipX, skipY, skipW, pillH, pillH / 2);
      ctx.fillStyle = 'rgba(234, 94, 30, 0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 243, 191, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText('⚡ 立即结完', skipX + skipW / 2, skipY + pillH / 2 + 0.5);
      this.addHit(skipX, skipY, skipW, pillH, () => this.actions.onSkipPayout());
    }
  }

  private drawOnboardingGuide(ctx: CanvasRenderingContext2D, W: number, y: number): void {
    const padX = 12;
    const boxW = W - padX * 2;
    const boxH = 68;

    this.drawRoundRect(ctx, padX, y, boxW, boxH, 14);
    ctx.fillStyle = 'rgba(14, 15, 20, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 212, 59, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // 3 step badges on top row
    const steps = ['① 投≥5珠', '② 点开始', '③ 拉杆发射'];
    let sx = padX + 12;
    const sy = y + 18;
    ctx.textBaseline = 'middle';
    steps.forEach((label, idx) => {
      const stepNum = idx + 1;
      const isCurrent = this.tutorialStep === stepNum;
      const isDone = this.tutorialStep > stepNum;
      const pw = 68;
      this.drawRoundRect(ctx, sx, sy - 10, pw, 20, 10);
      ctx.fillStyle = isCurrent
        ? '#ea5e1e'
        : isDone
          ? 'rgba(81, 207, 102, 0.28)'
          : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillStyle = isCurrent ? '#ffffff' : isDone ? '#8ce99a' : '#94a3b8';
      ctx.fillText(label, sx + pw / 2, sy);
      sx += pw + 6;
    });

    // Skip button on top-right
    const skipW = 44;
    const skipX = padX + boxW - skipW - 10;
    this.drawRoundRect(ctx, skipX, sy - 10, skipW, 20, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('跳过', skipX + skipW / 2, sy);
    this.addHit(skipX - 4, sy - 14, skipW + 8, 28, () => this.markTutorialDone());

    // Active step clear instruction on bottom row
    const msg =
      this.tutorialStep === 1
        ? '👉 第一步：点击机台「+5 连投」投入至少 5 颗弹珠'
        : this.tutorialStep === 2
          ? '👉 第二步：点击右侧大圆钮「开始 PLAY」锁定倍率'
          : '👉 第三步：按住右下角弹簧杆向下拖拽蓄力，松手发射！';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff3bf';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(msg, padX + 12, y + 48);
  }

  private drawMenuModal(
    ctx: CanvasRenderingContext2D,
    snap: MachineSnapshot,
    W: number,
    H: number,
    anim: number,
  ): void {
    // Full-screen backdrop dim + click-outside blocker (blocks penetration to underlying Lobby/TopBar buttons AND 3D scene!)
    ctx.fillStyle = `rgba(5, 6, 9, ${(0.74 * anim).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);

    const prevHits = this.hitRects;
    if (this.menuOpen) {
      // Clear any underlying Lobby/Playing button hit rects while modal is open and register full-screen close backdrop
      this.hitRects = [];
      this.addHit(0, 0, W, H, () => {
        this.menuOpen = false;
      });
    } else {
      // While animating closed, render into a throwaway hit list so underlying Lobby/Playing buttons remain clean
      this.hitRects = [];
    }

    const cardW = Math.min(350, W - 28);
    const cardH = Math.min(470, H - 120);
    const cardX = (W - cardW) / 2;
    const cardY = (H - cardH) / 2;

    // Modal card backdrop (captures clicks inside so they don't close the modal)
    if (this.menuOpen) {
      this.addHit(cardX, cardY, cardW, cardH, () => {});
    }

    // Smooth pop-in / fade-out scale + gentle upward slide
    const scale = 0.9 + 0.1 * anim;
    const slideY = (1 - anim) * 20;
    ctx.save();
    ctx.globalAlpha = Math.min(1, anim * 1.15);
    ctx.translate(W / 2, H / 2 + slideY);
    ctx.scale(scale, scale);
    ctx.translate(-W / 2, -H / 2);

    this.drawRoundRect(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.fillStyle = '#121318';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 212, 59, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Header: 快乐弹珠球 + live balances + close button
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f5efe6';
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText('快乐弹珠球', cardX + 18, cardY + 28);

    ctx.fillStyle = '#ffd43b';
    ctx.font = '12px sans-serif';
    ctx.fillText(`弹珠 ${snap.basketBalls}  ·  弹珠卡 ${snap.cards}`, cardX + 18, cardY + 49);

    const closeX = cardX + cardW - 42;
    const closeY = cardY + 14;
    this.drawRoundRect(ctx, closeX, closeY, 28, 28, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.fill();
    ctx.fillStyle = '#f5efe6';
    ctx.textAlign = 'center';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('✕', closeX + 14, closeY + 14);
    this.addHit(closeX, closeY, 28, 28, () => {
      this.menuOpen = false;
    });

    // 4 Tabs
    const tabs: Array<{ id: MenuTab; label: string }> = [
      { id: 'supply', label: '补给/兑换' },
      { id: 'skins', label: '皮肤商店' },
      { id: 'rank', label: '好友排行' },
      { id: 'settings', label: '设置' },
    ];
    const tabY = cardY + 68;
    const tabH = 32;
    const tabW = (cardW - 36 - 18) / 4;
    tabs.forEach((tab, idx) => {
      const tx = cardX + 18 + idx * (tabW + 6);
      const active = this.activeTab === tab.id;
      this.drawRoundRect(ctx, tx, tabY, tabW, tabH, 10);
      ctx.fillStyle = active ? '#ea5e1e' : 'rgba(255,255,255,0.07)';
      ctx.fill();
      ctx.fillStyle = active ? '#ffffff' : '#cbd5e1';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(tab.label, tx + tabW / 2, tabY + tabH / 2 + 0.5);
      this.addHit(tx, tabY, tabW, tabH, () => {
        this.activeTab = tab.id;
        if (tab.id === 'rank') this.notifyOpenDataRank();
      });
    });

    const bodyX = cardX + 18;
    const bodyY = tabY + tabH + 14;
    const bodyW = cardW - 36;
    const bodyH = cardH - (bodyY - cardY) - 18;

    if (this.activeTab === 'supply') {
      this.drawSupplyTab(ctx, snap, bodyX, bodyY, bodyW);
    } else if (this.activeTab === 'skins') {
      this.drawSkinsTab(ctx, snap, bodyX, bodyY, bodyW);
    } else if (this.activeTab === 'rank') {
      this.drawRankTab(ctx, snap, bodyX, bodyY, bodyW, bodyH);
    } else {
      this.drawSettingsTab(ctx, snap, bodyX, bodyY, bodyW);
    }

    ctx.restore();
    if (!this.menuOpen) {
      this.hitRects = prevHits;
    }
  }

  private drawSupplyTab(
    ctx: CanvasRenderingContext2D,
    snap: MachineSnapshot,
    x: number,
    y: number,
    w: number,
  ): void {
    // Card 1: Daily 200 Free Balls (generous vertical spacing between text and action button!)
    const cardH = 104;
    this.drawRoundRect(ctx, x, y, w, cardH, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5efe6';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`🎁 每日免费补给 (+${MACHINE_CONFIG.dailyFreeBalls} 珠)`, x + 14, y + 24);
    ctx.fillStyle = '#a8b3c2';
    ctx.font = '11px sans-serif';
    ctx.fillText(
      `低于 200 珠每日可领 1 次 · 今日余 ${snap.dailyClaimsLeft} 次`,
      x + 14,
      y + 45,
    );

    const btnW = 108;
    const btnH = 30;
    const bx = x + w - btnW - 14;
    const by = y + 64;
    this.drawRoundRect(ctx, bx, by, btnW, btnH, 10);
    ctx.fillStyle = snap.canClaimDailyFree ? '#ea5e1e' : 'rgba(255,255,255,0.12)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = snap.canClaimDailyFree ? '#ffffff' : '#6c757d';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(snap.canClaimDailyFree ? '立即领取' : '珠数充足', bx + btnW / 2, by + btnH / 2 + 0.5);
    if (snap.canClaimDailyFree) {
      this.addHit(bx, by, btnW, btnH, () => this.actions.onClaimDailyFree());
    }

    // Card 2: 弹珠卡 Exchange (1 弹珠卡 -> 20 珠)
    const y2 = y + cardH + 12;
    this.drawRoundRect(ctx, x, y2, w, cardH, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd43b';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`🃏 弹珠卡兑换弹珠 (1 换 ${MACHINE_CONFIG.cardExchangeRate})`, x + 14, y2 + 24);
    ctx.fillStyle = '#a8b3c2';
    ctx.font = '11px sans-serif';
    ctx.fillText(`当前持有 ${snap.cards} 张永久弹珠卡 · 可兑换或买皮肤`, x + 14, y2 + 45);

    const canEx = snap.cards >= 1;
    const by2 = y2 + 64;
    this.drawRoundRect(ctx, bx, by2, btnW, btnH, 10);
    ctx.fillStyle = canEx ? '#f59f00' : 'rgba(255,255,255,0.12)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = canEx ? '#121318' : '#6c757d';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(
      canEx ? `兑换 +${MACHINE_CONFIG.cardExchangeRate} 珠` : '暂无弹珠卡',
      bx + btnW / 2,
      by2 + btnH / 2 + 0.5,
    );
    if (canEx) {
      this.addHit(bx, by2, btnW, btnH, () => this.actions.onExchangeCard());
    }

    // Rules note
    const y3 = y2 + cardH + 22;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px sans-serif';
    ctx.fillText('• 每日首登不足 200 珠自动补给，单局最低投 5 珠', x + 6, y3);
    ctx.fillText('• 单次中奖每获 25 珠自动出 1 张永久弹珠卡（可累加）', x + 6, y3 + 22);
    ctx.fillText('• 按「开始」定好倍率后，发射前倍率完全锁定', x + 6, y3 + 44);
  }

  private drawSkinsTab(
    ctx: CanvasRenderingContext2D,
    snap: MachineSnapshot,
    x: number,
    y: number,
    w: number,
  ): void {
    // 3 category sub-tabs: 弹珠 / 拉杆 / 机台
    const cats: Array<{ id: SkinCategory; label: string }> = [
      { id: 'ball', label: '弹珠皮肤' },
      { id: 'plunger', label: '拉杆皮肤' },
      { id: 'cabinet', label: '机台灯效' },
    ];
    const cw = (w - 12) / 3;
    cats.forEach((cat, idx) => {
      const cx = x + idx * (cw + 6);
      const active = this.skinCategory === cat.id;
      this.drawRoundRect(ctx, cx, y, cw, 28, 8);
      ctx.fillStyle = active ? '#ffd43b' : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = active ? '#121318' : '#cbd5e1';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(cat.label, cx + cw / 2, y + 14.5);
      this.addHit(cx, y, cw, 28, () => {
        this.skinCategory = cat.id;
      });
    });

    const filtered = SKIN_CATALOG.filter((s) => s.category === this.skinCategory);
    const listY = y + 40;
    const rowH = 52;
    filtered.forEach((skin, idx) => {
      const ry = listY + idx * (rowH + 8);
      const owned = snap.ownedSkins.includes(skin.id);
      const equipped =
        (skin.category === 'ball' && snap.equippedSkins.ball === skin.key) ||
        (skin.category === 'plunger' && snap.equippedSkins.plunger === skin.key) ||
        (skin.category === 'cabinet' && snap.equippedSkins.cabinet === skin.key);

      this.drawRoundRect(ctx, x, ry, w, rowH, 12);
      ctx.fillStyle = equipped ? 'rgba(234, 94, 30, 0.22)' : 'rgba(255,255,255,0.06)';
      ctx.fill();

      // Color swatch
      ctx.beginPath();
      ctx.arc(x + 22, ry + rowH / 2, 10, 0, Math.PI * 2);
      ctx.fillStyle = `#${skin.accentHex.toString(16).padStart(6, '0')}`;
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#f5efe6';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(skin.name, x + 42, ry + rowH / 2 - 7);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px sans-serif';
      ctx.fillText(
        skin.priceCards === 0 ? '免费基础款' : `需 ${skin.priceCards} 张弹珠卡永久解锁`,
        x + 42,
        ry + rowH / 2 + 11,
      );

      const btnW = 86;
      const btnH = 30;
      const bx = x + w - btnW - 10;
      const by = ry + (rowH - btnH) / 2;
      const canBuy = owned || snap.cards >= skin.priceCards;
      this.drawRoundRect(ctx, bx, by, btnW, btnH, 9);
      ctx.fillStyle = equipped
        ? '#2f9e44'
        : owned
          ? '#3b82f6'
          : canBuy
            ? '#f59f00'
            : 'rgba(255,255,255,0.12)';
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.fillStyle = equipped || owned ? '#ffffff' : canBuy ? '#121318' : '#6c757d';
      ctx.font = 'bold 12px sans-serif';
      const label = equipped ? '已装备' : owned ? '装备' : `${skin.priceCards} 卡解锁`;
      ctx.fillText(label, bx + btnW / 2, by + btnH / 2 + 0.5);

      if (!equipped && canBuy) {
        this.addHit(bx, by, btnW, btnH, () => this.actions.onBuyOrEquipSkin(skin.id));
      }
    });
  }

  private drawRankTab(
    ctx: CanvasRenderingContext2D,
    snap: MachineSnapshot,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    // Sub-tabs: 日榜 / 总榜
    const sw = (w - 8) / 2;
    const modes: Array<{ id: RankMode; label: string }> = [
      { id: 'daily', label: '好友日榜' },
      { id: 'total', label: '好友总榜' },
    ];
    modes.forEach((m, idx) => {
      const mx = x + idx * (sw + 8);
      const active = this.rankMode === m.id;
      this.drawRoundRect(ctx, mx, y, sw, 28, 8);
      ctx.fillStyle = active ? '#ffd43b' : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = active ? '#121318' : '#cbd5e1';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(m.label, mx + sw / 2, y + 14.5);
      this.addHit(mx, y, sw, 28, () => {
        this.rankMode = m.id;
        this.notifyOpenDataRank();
      });
    });

    const selfBarH = 44;
    const boxY = y + 36;
    const boxH = h - 36 - selfBarH - 10;
    this.drawRoundRect(ctx, x, boxY, w, boxH, 12);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fill();

    // Position the WebGL sharedCanvas overlay quad precisely over (x+4, boxY+4, w-8, boxH-8) in NDC [-1, 1]
    if (this.sharedRankMesh) {
      const { width: W, height: H } = this.metrics;
      const rx = x + 4;
      const ry = boxY + 4;
      const rw = w - 8;
      const rh = Math.max(40, boxH - 8);
      const ndcW = (rw / W) * 2;
      const ndcH = (rh / H) * 2;
      const ndcCx = ((rx + rw / 2) / W) * 2 - 1;
      const ndcCy = 1 - ((ry + rh / 2) / H) * 2;
      this.sharedRankMesh.scale.set(ndcW, ndcH, 1);
      this.sharedRankMesh.position.set(ndcCx, ndcCy, 0.1);
    } else {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px sans-serif';
      ctx.fillText('在微信小游戏环境中自动拉取好友排行', x + w / 2, boxY + boxH / 2);
    }

    // Always show pinned "我的成绩" bar at the bottom so the player always sees themselves immediately!
    const selfY = boxY + boxH + 8;
    this.drawRoundRect(ctx, x, selfY, w, selfBarH, 12);
    ctx.fillStyle = 'rgba(234, 94, 30, 0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 212, 59, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd43b';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('我的成绩', x + 12, selfY + selfBarH / 2 + 0.5);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#f5efe6';
    ctx.font = 'bold 13px sans-serif';
    const myVal = this.rankMode === 'daily' ? snap.dailyScore : snap.totalScore;
    ctx.fillText(
      `${this.rankMode === 'daily' ? '今日' : '总分'} ${myVal} 珠  ·  🃏 ${snap.cards} 张`,
      x + w - 12,
      selfY + selfBarH / 2 + 0.5,
    );
  }

  private drawSettingsTab(
    ctx: CanvasRenderingContext2D,
    snap: MachineSnapshot,
    x: number,
    y: number,
    w: number,
  ): void {
    const topRows = [
      {
        label: '游戏音效',
        value: snap.muted ? '已静音' : '开启中',
        active: !snap.muted,
        onTap: () => this.actions.onToggleMute(),
      },
      {
        label: '背景音乐',
        value: snap.bgmEnabled && !snap.muted ? '开启中' : '已关闭',
        active: snap.bgmEnabled && !snap.muted,
        onTap: () => this.actions.onToggleBgm(),
      },
    ];

    const bottomRows = [
      {
        label: '震动反馈',
        value: snap.vibrationEnabled ? '开启中' : '已关闭',
        active: snap.vibrationEnabled,
        onTap: () => this.actions.onToggleVibration(),
      },
      {
        label: '观察视角',
        value: snap.cameraMode === 'seated' ? '第一人称' : '高俯视',
        active: true,
        onTap: () => this.actions.onToggleCamera(),
      },
      {
        label: '新手引导',
        value: '重新查看',
        active: false,
        onTap: () => {
          this.tutorialStep = 1;
          this.menuOpen = false;
        },
      },
    ];

    const rowH = 40;
    const rowStep = 46;
    const drawToggleRow = (
      row: { label: string; value: string; active: boolean; onTap: () => void },
      ry: number,
    ) => {
      this.drawRoundRect(ctx, x, ry, w, rowH, 11);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f5efe6';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(row.label, x + 14, ry + rowH / 2 + 0.5);

      const bw = 82;
      const bh = 26;
      const bx = x + w - bw - 10;
      const by = ry + (rowH - bh) / 2;
      this.drawRoundRect(ctx, bx, by, bw, bh, 8);
      ctx.fillStyle = row.active ? '#ea5e1e' : 'rgba(255,255,255,0.12)';
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(row.value, bx + bw / 2, by + bh / 2 + 0.5);
      this.addHit(bx, by, bw, bh, row.onTap);
    };

    let curY = y;
    topRows.forEach((row) => {
      drawToggleRow(row, curY);
      curY += rowStep;
    });

    // Volume control row (5 clickable levels + '-' / '+' buttons, defaults to 100% max)
    const volY = curY;
    this.drawRoundRect(ctx, x, volY, w, rowH, 11);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();

    const effectiveVol = snap.muted ? 0 : snap.volume;
    const volPct = Math.round(effectiveVol * 100);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5efe6';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`音量大小`, x + 14, volY + rowH / 2 + 0.5);

    const ctrlRight = x + w - 10;
    const stepBtnW = 26;
    const stepBtnH = 26;
    const stepBtnY = volY + (rowH - stepBtnH) / 2;

    // '+' button on far right
    const plusX = ctrlRight - stepBtnW;
    this.drawRoundRect(ctx, plusX, stepBtnY, stepBtnW, stepBtnH, 7);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('+', plusX + stepBtnW / 2, stepBtnY + stepBtnH / 2 + 0.5);
    this.addHit(plusX - 2, stepBtnY - 2, stepBtnW + 4, stepBtnH + 4, () => {
      this.actions.onSetVolume(Math.min(1, Math.round((effectiveVol + 0.2) * 5) / 5));
    });

    // 5 interactive bar segments in the middle
    const segCount = 5;
    const segGap = 4;
    const segW = 14;
    const segTotalW = segCount * segW + (segCount - 1) * segGap;
    const segStartX = plusX - 8 - segTotalW;
    for (let i = 0; i < segCount; i++) {
      const level = (i + 1) / segCount;
      const sx = segStartX + i * (segW + segGap);
      const barH = 10 + i * 3;
      const sy = volY + rowH / 2 + 11 - barH;
      const filled = effectiveVol >= level - 0.05;
      this.drawRoundRect(ctx, sx, sy, segW, barH, 3);
      ctx.fillStyle = filled ? '#ea5e1e' : 'rgba(255,255,255,0.14)';
      ctx.fill();
      this.addHit(sx - 2, volY + 4, segW + 4, rowH - 8, () => {
        this.actions.onSetVolume(level);
      });
    }

    // '-' button to the left of bars
    const minusX = segStartX - 8 - stepBtnW;
    this.drawRoundRect(ctx, minusX, stepBtnY, stepBtnW, stepBtnH, 7);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('−', minusX + stepBtnW / 2, stepBtnY + stepBtnH / 2 + 0.5);
    this.addHit(minusX - 2, stepBtnY - 2, stepBtnW + 4, stepBtnH + 4, () => {
      this.actions.onSetVolume(Math.max(0, Math.round((effectiveVol - 0.2) * 5) / 5));
    });

    // Percentage label to the left of '-'
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffd43b';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`${volPct}%`, minusX - 8, volY + rowH / 2 + 0.5);

    curY += rowStep;

    bottomRows.forEach((row) => {
      drawToggleRow(row, curY);
      curY += rowStep;
    });
  }
}
