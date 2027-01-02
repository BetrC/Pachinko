import * as THREE from 'three';
import type { RoundPhase } from '../core/types';

export interface HeadboardDisplayData {
  basketBalls: number;
  inFunnelBalls: number;
  payoutTrayBalls: number;
  pendingPayout: number;
  cards: number;
  cardFlashActive?: boolean;
  lastCardsAwarded?: number;
  combo: number;
  phase: RoundPhase;
  stagedBetBalls: number;
  activeBet: number;
  ladderLevel: number;
}

const LADDER_STOPS = [
  { label: '×1', color: '#ff922b' },
  { label: '×2', color: '#ffc078' },
  { label: '×3', color: '#ff6b6b' },
  { label: '×5', color: '#4dabf7' },
  { label: '×8', color: '#66d9e8' },
  { label: '×12 MAX', color: '#ffd43b' },
] as const;

/**
 * V3 Tall Upright 2048×1024 Industrial LED Scoreboard Tower:
 * - Stands 18.2 cm tall above the 40×56 cm slim playfield (+15° ergonomic backward lean)
 * - Top marquee crown ("PACHINKO 01"), 3 oversized high-contrast digital readouts,
 *   and glowing 6-stage multiplier progression ladder (×2 · ×4 · ×6 · ×8 · ×10 · ×12 MAX)
 */
export class HeadboardDisplay {
  public readonly mesh: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private lastSignature = '';

  constructor(boardWidth: number, topApexY: number, maxAnisotropy: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 2048;
    this.canvas.height = 1024;
    this.ctx = this.canvas.getContext('2d')!;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = maxAnisotropy;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;

    const mat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      toneMapped: false,
    });

    // Exact alignment with Blender V3 tall upright TopFaceplate (tower_dy=4.7, tower_dz=17.6, center=(0, topApexY+2.95, 14.40))
    const towerDy = 4.7;
    const towerDz = 17.6;
    const tiltRad = Math.atan2(towerDy, towerDz);
    const faceH = Math.hypot(towerDy, towerDz);
    const localDepth = -0.06;
    const wy = topApexY + 2.95 + localDepth * Math.cos(-tiltRad);
    const wz = 14.4 + localDepth * Math.sin(-tiltRad);

    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(boardWidth - 0.8, faceH - 0.55), mat);
    this.mesh.position.set(0, wy, wz);
    this.mesh.rotation.x = Math.PI / 2 - tiltRad;
  }

  public update(data: HeadboardDisplayData, timeSec: number): void {
    const blink =
      data.phase === 'PAYOUT_WIN' || data.phase === 'BET_SPINNING' || data.payoutTrayBalls > 0
        ? Math.floor(timeSec * 5) % 2
        : 0;
    const currentBet = data.activeBet > 0 ? data.activeBet : data.stagedBetBalls;
    const rewardCount = data.payoutTrayBalls + data.pendingPayout;
    const sig = [
      data.basketBalls,
      data.inFunnelBalls,
      rewardCount,
      data.cards,
      data.cardFlashActive ? 1 : 0,
      data.combo,
      data.phase,
      currentBet,
      data.ladderLevel,
      blink,
    ].join('|');

    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle obsidian glass panel background + bevel frame
    ctx.fillStyle = '#090a0e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255, 244, 226, 0.16)';
    ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, w - 28, h - 28);

    // =========================================================================
    // TOP MARQUEE CROWN (y = 56 .. 216): shifted down cleanly below top cabinet overhang!
    // =========================================================================
    const mg = ctx.createLinearGradient(0, 56, 0, 216);
    mg.addColorStop(0, '#1a1920');
    mg.addColorStop(1, '#0d0e12');
    ctx.fillStyle = mg;
    ctx.fillRect(28, 56, w - 56, 158);

    ctx.save();
    ctx.fillStyle = '#ff6b2b';
    ctx.shadowColor = '#ff6b2b';
    ctx.shadowBlur = 24;
    ctx.beginPath();
    ctx.arc(700, 146, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff8ec';
    ctx.font = '900 78px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.fillText('快乐弹珠球', w * 0.5 + 18, 148);
    ctx.restore();

    const lineGrad = ctx.createLinearGradient(28, 0, w - 28, 0);
    lineGrad.addColorStop(0, '#22d3ee');
    lineGrad.addColorStop(0.5, '#f472b6');
    lineGrad.addColorStop(1, '#fbbf24');
    ctx.fillStyle = lineGrad;
    ctx.fillRect(28, 214, w - 56, 6);

    // =========================================================================
    // MIDDLE ROW (y = 244 .. 714): 3 Oversized High-Contrast Digital Score Cards
    // =========================================================================
    this.drawTallModule(
      44,
      250,
      592,
      456,
      data.cardFlashActive ? 'rgba(255, 212, 59, 0.92)' : 'rgba(255, 244, 226, 0.22)',
      '已有珠子',
      String(data.basketBalls),
      '#f7f3eb',
      data.cardFlashActive ? `★ 弹珠卡 +${data.lastCardsAwarded || 1} (共${data.cards})` : `弹珠卡 ×${data.cards}`,
      data.cardFlashActive ? '#ffe066' : '#ffca52',
    );

    const betFormatted = currentBet < 10 ? `0${currentBet}` : String(currentBet);
    const betColor =
      currentBet > 0
        ? data.phase === 'BET_SPINNING' && blink === 1
          ? '#fff3bf'
          : '#ff7b39'
        : '#d68f56';
    const betSub =
      data.inFunnelBalls > 0
        ? `滚入中 +${data.inFunnelBalls}`
        : data.activeBet > 0 && data.stagedBetBalls > 0
          ? `下局预投 +${data.stagedBetBalls}`
          : data.phase === 'READY_TO_LAUNCH'
            ? '倍率已锁 · 可加注'
            : currentBet > 0 && currentBet < 5
              ? `还差 ${5 - currentBet} 珠开打`
              : currentBet >= 5
                ? '可拍开始开打'
                : '最低投 5 珠开打';
    this.drawTallModule(
      664,
      242,
      720,
      472,
      currentBet > 0 || data.inFunnelBalls > 0 ? 'rgba(255, 128, 52, 0.72)' : 'rgba(255, 244, 226, 0.30)',
      '当前投珠 · 最低5珠',
      betFormatted,
      betColor,
      betSub,
      data.inFunnelBalls > 0 ? '#66e3ff' : '#ffb870',
      true,
    );

    const winText = rewardCount > 0 ? `+${rewardCount}` : '+0';
    const winColor =
      rewardCount > 0
        ? blink === 1
          ? '#d3f9d8'
          : '#51cf66'
        : '#e9eef5';
    const rightSub =
      data.cardFlashActive
        ? `获得 ${data.lastCardsAwarded || 1} 张弹珠卡!`
        : data.combo >= 1
          ? `连中 ×${data.combo}`
          : '每25珠出1张弹珠卡';
    this.drawTallModule(
      1412,
      250,
      592,
      456,
      rewardCount > 0 ? 'rgba(81, 207, 102, 0.62)' : 'rgba(255, 244, 226, 0.22)',
      '出珠奖励',
      winText,
      winColor,
      rightSub,
      data.combo >= 2 ? '#ffe066' : '#a8b3c2',
    );

    // =========================================================================
    // BOTTOM ROW (y = 754 .. 972): 6-Stage Glowing Multiplier Progression Ladder
    // =========================================================================
    this.drawMultiplierLadder(44, 754, w - 88, 218, data.ladderLevel, data.phase, timeSec);

    this.texture.needsUpdate = true;
  }

  private drawTallModule(
    x: number,
    y: number,
    w: number,
    h: number,
    borderColor: string,
    title: string,
    mainVal: string,
    mainColor: string,
    subBadge: string,
    subColor: string,
    isHero = false,
  ): void {
    const ctx = this.ctx;
    ctx.save();

    ctx.fillStyle = isHero ? '#06070a' : '#080a0e';
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = isHero ? 6 : 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 18);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = isHero ? '#f5efe6' : '#e2dbd0';
    ctx.font = `900 ${isHero ? 48 : 46}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    ctx.fillText(title, x + w * 0.5, y + 74);

    const fontSize =
      mainVal.length >= 4 ? (isHero ? 168 : 152) : isHero ? 222 : 204;
    ctx.font = `900 ${fontSize}px "Consolas", "Courier New", monospace`;
    ctx.shadowColor = mainColor;
    ctx.shadowBlur = isHero ? 32 : 24;
    ctx.fillStyle = mainColor;
    ctx.fillText(mainVal, x + w * 0.5, y + h * 0.55);
    ctx.shadowBlur = 0;

    ctx.fillStyle = subColor;
    ctx.font = '900 42px "Microsoft YaHei", "Consolas", sans-serif';
    ctx.fillText(subBadge, x + w * 0.5, y + h - 48);

    ctx.restore();
  }

  private drawMultiplierLadder(
    x: number,
    y: number,
    w: number,
    h: number,
    ladderLevel: number,
    phase: RoundPhase,
    timeSec: number,
  ): void {
    const ctx = this.ctx;
    ctx.save();

    ctx.fillStyle = '#07090c';
    ctx.strokeStyle = 'rgba(255, 244, 226, 0.18)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 18);
    ctx.fill();
    ctx.stroke();

    const gap = 22;
    const padX = 28;
    const pillW = (w - padX * 2 - gap * (LADDER_STOPS.length - 1)) / LADDER_STOPS.length;
    const pillH = h - 68;
    const pillY = y + 34;

    for (let i = 0; i < LADDER_STOPS.length; i++) {
      const stop = LADDER_STOPS[i];
      const px = x + padX + i * (pillW + gap);
      const isLit =
        phase === 'PAYOUT_WIN'
          ? Math.floor(timeSec * 10 + i) % 2 === 0
          : i <= ladderLevel;

      ctx.fillStyle = isLit ? `${stop.color}28` : 'rgba(255, 255, 255, 0.03)';
      ctx.strokeStyle = isLit ? stop.color : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = isLit ? 6 : 3;
      ctx.beginPath();
      ctx.roundRect(px, pillY, pillW, pillH, 14);
      ctx.fill();
      ctx.stroke();

      const cy = pillY + pillH * 0.52;
      ctx.beginPath();
      ctx.arc(px + 38, cy, 15, 0, Math.PI * 2);
      if (isLit) {
        ctx.shadowColor = stop.color;
        ctx.shadowBlur = 22;
        ctx.fillStyle = stop.color;
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#404652';
      }
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font =
        i === LADDER_STOPS.length - 1
          ? '900 44px "Consolas", "Segoe UI", sans-serif'
          : '900 58px "Consolas", "Segoe UI", sans-serif';
      if (isLit) {
        ctx.shadowColor = stop.color;
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#fff8ec';
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#6f7785';
      }
      ctx.fillText(stop.label, px + pillW * 0.5 + 16, cy + 2);
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }
}
