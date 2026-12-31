import * as THREE from 'three';
import type { RoundPhase } from '../core/types';

export interface HeadboardDisplayData {
  basketBalls: number;
  inFunnelBalls: number;
  payoutTrayBalls: number;
  pendingPayout: number;
  cashYen: number;
  netProfitYen: number;
  combo: number;
  phase: RoundPhase;
  stagedBetBalls: number;
  activeBet: number;
  ladderLevel: number;
}

const LADDER_STOPS = [
  { label: '×2', color: '#ff922b' },
  { label: '×4', color: '#ffc078' },
  { label: '×6', color: '#ff6b6b' },
  { label: '×8', color: '#4dabf7' },
  { label: '×10', color: '#66d9e8' },
  { label: '×12 MAX', color: '#ffd43b' },
] as const;

/**
 * Ultra-Clear 26°-Angled 2560×512 Two-Row Industrial LED Headboard:
 * - Faces nearly perpendicular to the player's camera sightline (zero oblique foreshortening blur!)
 * - Oversized, high-contrast numbers with zero cramped tiny helper sentences
 * - High-legibility bottom multiplier progression ladder (×2 · ×4 · ×6 · ×8 · ×10 · ×12 MAX)
 */
export class HeadboardDisplay {
  public readonly mesh: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private lastSignature = '';

  constructor(boardWidth: number, topApexY: number, maxAnisotropy: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 2560;
    this.canvas.height = 512;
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

    // Exact alignment with Blender's 26°-tilted TopFaceplate (origin at y = topApexY + 2.4, z = 7.75, h = 7.15)
    const tiltRad = THREE.MathUtils.degToRad(26);
    const localDepth = -0.305;
    const wy = topApexY + 2.4 + localDepth * Math.cos(-tiltRad);
    const wz = 7.75 + localDepth * Math.sin(-tiltRad);

    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(boardWidth - 3.4, 6.62), mat);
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
      data.cashYen,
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

    // =========================================================================
    // TOP ROW (y = 14 .. 308): Oversized Razor-Sharp 3-Module Readouts
    // =========================================================================
    // 1. LEFT: 已有珠子 + 现金
    this.drawSideModule(
      34,
      16,
      790,
      292,
      '已有珠子',
      String(data.basketBalls),
      '#ffffff',
      `现金 ¥${data.cashYen}`,
      '#ffca52',
    );

    // 2. CENTER HERO: 当前投珠 (Giant glowing amber-orange digits!)
    const betFormatted = currentBet < 10 ? `0${currentBet}` : String(currentBet);
    const betColor =
      currentBet > 0
        ? data.phase === 'BET_SPINNING' && blink === 1
          ? '#fff3bf'
          : '#ff852e'
        : '#d68f56';
    this.drawCenterHero(858, 12, 844, 300, betFormatted, currentBet, data.inFunnelBalls, betColor);

    // 3. RIGHT: 出珠奖励 + 连中
    const winText = rewardCount > 0 ? `+${rewardCount}` : '+0';
    const winColor =
      rewardCount > 0
        ? blink === 1
          ? '#d3f9d8'
          : '#5ce075'
        : '#e9eef5';
    const rightSub =
      data.combo >= 1
        ? `连中 ×${data.combo}`
        : `盈亏 ${data.netProfitYen >= 0 ? '+' : '-'}¥${Math.abs(data.netProfitYen).toFixed(0)}`;
    this.drawSideModule(
      1736,
      16,
      790,
      292,
      '出珠奖励',
      winText,
      winColor,
      rightSub,
      data.combo >= 2 ? '#ffe066' : '#c6cfdb',
    );

    // =========================================================================
    // BOTTOM ROW (y = 338 .. 496): Crisp High-Contrast Multiplier Ladder
    // =========================================================================
    this.drawMultiplierLadder(185, 340, 2190, 152, data.ladderLevel, data.phase, timeSec);

    this.texture.needsUpdate = true;
  }

  private drawSideModule(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    mainVal: string,
    mainColor: string,
    subBadge: string,
    subColor: string,
  ): void {
    const ctx = this.ctx;
    ctx.save();

    ctx.fillStyle = '#080a0e';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 16);
    ctx.fill();
    ctx.stroke();

    // Left clean title + bold cash/combo badge
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f2efe9';
    ctx.font = '900 58px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.fillText(label, x + 38, y + 92);

    ctx.fillStyle = subColor;
    ctx.font = '800 46px "Consolas", "Microsoft YaHei", sans-serif';
    ctx.fillText(subBadge, x + 38, y + 206);

    // Right oversized luminous digits
    ctx.textAlign = 'right';
    const fontSize = mainVal.length >= 4 ? 132 : 168;
    ctx.font = `900 ${fontSize}px "Consolas", "Courier New", monospace`;
    ctx.shadowColor = mainColor;
    ctx.shadowBlur = 20;
    ctx.fillStyle = mainColor;
    ctx.fillText(mainVal, x + w - 36, y + h * 0.54);

    ctx.restore();
  }

  private drawCenterHero(
    x: number,
    y: number,
    w: number,
    h: number,
    betVal: string,
    rawBet: number,
    inFunnelBalls: number,
    color: string,
  ): void {
    const ctx = this.ctx;
    ctx.save();

    ctx.fillStyle = '#06070a';
    ctx.strokeStyle = rawBet > 0 || inFunnelBalls > 0 ? '#ff923b' : 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 18);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 62px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.fillText('当前投珠', x + 42, y + 98);

    const subText = inFunnelBalls > 0 ? `滚入中 +${inFunnelBalls}` : rawBet > 0 ? '无限加注中' : '放珠自动 +1';
    ctx.fillStyle = inFunnelBalls > 0 ? '#66e3ff' : '#ffb870';
    ctx.font = '800 42px "Microsoft YaHei", sans-serif';
    ctx.fillText(subText, x + 42, y + 210);

    ctx.textAlign = 'right';
    const fontSize = betVal.length >= 3 ? 148 : 186;
    ctx.font = `900 ${fontSize}px "Consolas", "Courier New", monospace`;
    ctx.shadowColor = color;
    ctx.shadowBlur = 28;
    ctx.fillStyle = color;
    ctx.fillText(betVal, x + w - 42, y + h * 0.55);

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

    ctx.fillStyle = '#080a0e';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 16);
    ctx.fill();
    ctx.stroke();

    const stepW = w / LADDER_STOPS.length;
    const cy = y + h * 0.52;

    for (let i = 0; i < LADDER_STOPS.length; i++) {
      const stop = LADDER_STOPS[i];
      const cx = x + stepW * (i + 0.5);
      const isLit =
        phase === 'PAYOUT_WIN'
          ? Math.floor(timeSec * 10 + i) % 2 === 0
          : i <= ladderLevel;

      const pipX = cx - (i === LADDER_STOPS.length - 1 ? 128 : 74);
      ctx.beginPath();
      ctx.arc(pipX, cy, 16, 0, Math.PI * 2);
      if (isLit) {
        ctx.shadowColor = stop.color;
        ctx.shadowBlur = 22;
        ctx.fillStyle = stop.color;
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#4f5968';
      }
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font =
        i === LADDER_STOPS.length - 1
          ? '900 54px "Segoe UI", "Consolas", sans-serif'
          : '900 66px "Segoe UI", "Consolas", sans-serif';
      if (isLit) {
        ctx.shadowColor = stop.color;
        ctx.shadowBlur = 20;
        ctx.fillStyle = stop.color;
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#8b96a8';
      }
      ctx.fillText(stop.label, pipX + 30, cy);
      ctx.shadowBlur = 0;

      if (i < LADDER_STOPS.length - 1) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.beginPath();
        ctx.arc(x + stepW * (i + 1), cy, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
