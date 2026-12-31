import * as THREE from 'three';
import type { BoardLayout } from '../config/boardLayout';

/**
 * Composites crisp architectural slot alignment rails & subtle launch-lane chevron guides
 * onto the high-resolution Swiss-Japanese geometric playfield artwork.
 */
export function createPlayfieldCompositeTexture(
  layout: BoardLayout,
  artTexture: THREE.Texture,
): THREE.CanvasTexture {
  const width = 1024;
  const height = 1456;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const img = artTexture.image as HTMLImageElement | HTMLCanvasElement;
  ctx.drawImage(img, 0, 0, width, height);

  const toCanvasX = (bx: number) =>
    ((bx - layout.leftWallX) / (layout.rightOuterWallX - layout.leftWallX)) * width;
  const toCanvasY = (by: number) =>
    ((layout.topApexY - by) / (layout.topApexY - layout.bottomY)) * height;

  // Clean recessed dark brushed-titanium slot bed aligned to exact physical divider top
  const slotTopPx = toCanvasY(layout.slots[0].yTop);
  const laneLeftPx = toCanvasX(layout.laneDividerX);
  const bedGrad = ctx.createLinearGradient(0, slotTopPx, 0, height);
  bedGrad.addColorStop(0, '#1e2128');
  bedGrad.addColorStop(0.22, '#16181e');
  bedGrad.addColorStop(1, '#101217');
  ctx.fillStyle = bedGrad;
  ctx.fillRect(0, slotTopPx, laneLeftPx, height - slotTopPx);

  // Subtle machined aluminum threshold hairline
  ctx.fillStyle = 'rgba(235, 240, 248, 0.42)';
  ctx.fillRect(0, slotTopPx - 2, laneLeftPx, 4);

  // Clean Swiss mono channel indices 01..11 near the bottom
  ctx.font = '700 22px "Consolas", "Arial", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const slot of layout.slots) {
    ctx.fillStyle = 'rgba(220, 226, 238, 0.34)';
    ctx.fillText(String(slot.index + 1).padStart(2, '0'), toCanvasX(slot.xCenter), height - 30);
  }

  // Right launch lane subtle technical guide ticks
  const laneCenterPx = (laneLeftPx + width) * 0.5;
  ctx.fillStyle = 'rgba(210, 92, 42, 0.28)';
  for (let y = 160; y < height - 110; y += 72) {
    ctx.beginPath();
    ctx.moveTo(laneCenterPx, y);
    ctx.lineTo(laneCenterPx - 11, y + 14);
    ctx.lineTo(laneCenterPx + 11, y + 14);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
