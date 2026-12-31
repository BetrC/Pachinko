import { MACHINE_CONFIG } from './machineConfig';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Segment2D {
  a: Vec2;
  b: Vec2;
}

export interface PinDef {
  id: number;
  x: number;
  y: number;
  radius: number;
  kind: 'standard' | 'bumper' | 'guard';
}

export interface DividerDef {
  index: number;
  x: number;
  yBottom: number;
  yTop: number;
  thickness: number;
  capRadius: number;
}

export interface SlotDef {
  index: number;
  xCenter: number;
  xMin: number;
  xMax: number;
  yFloor: number;
  yTop: number;
  sensorY: number;
}

export interface BoardLayout {
  leftWallX: number;
  rightOuterWallX: number;
  laneDividerX: number;
  playfieldRightX: number;
  launchLaneCenterX: number;
  bottomY: number;
  archBaseY: number;
  topApexY: number;
  plungerRestY: number;
  ballSpawnPos: Vec2;
  exitGateSegment: Segment2D;
  exitLineX: number;
  exitLineY: number;
  outerBoundary: Vec2[];
  innerLaneWall: Vec2[];
  pins: PinDef[];
  dividers: DividerDef[];
  slots: SlotDef[];
}

/**
 * V3 Tall Slim Upright Arcade Board Geometry (40 cm wide × 56 cm tall).
 * Authentic vertical mall pachinko proportions: fills portrait smartphone screens edge-to-edge
 * while giving steel balls a rich, dramatic 10-row vertical cascade!
 */
export function buildBoardLayout(): BoardLayout {
  const leftWallX = -20.0;
  const rightOuterWallX = 20.0;
  const laneDividerX = 17.3;
  const dividerHalf = 0.24;
  const playfieldRightX = laneDividerX - dividerHalf;
  const launchLaneLeftX = laneDividerX + dividerHalf;
  const launchLaneCenterX = (launchLaneLeftX + rightOuterWallX) / 2;

  const bottomY = -28.0;
  const archBaseY = 14.0;
  const topApexY = 28.0;
  const archRx = 20.0;
  const archRy = topApexY - archBaseY;

  const plungerRestY = -24.8;
  const ballSpawnPos: Vec2 = {
    x: launchLaneCenterX,
    y: plungerRestY + MACHINE_CONFIG.ballRadius + 0.35,
  };

  // Outer perimeter: right wall up -> smooth wide semi-elliptical arch -> left wall down -> floor
  const outerBoundary: Vec2[] = [];
  outerBoundary.push({ x: rightOuterWallX, y: bottomY });
  outerBoundary.push({ x: rightOuterWallX, y: archBaseY });

  const archSteps = 44;
  for (let i = 1; i <= archSteps; i++) {
    const theta = (i / archSteps) * Math.PI;
    outerBoundary.push({
      x: Math.cos(theta) * archRx,
      y: archBaseY + Math.sin(theta) * archRy,
    });
  }

  outerBoundary.push({ x: leftWallX, y: bottomY });
  outerBoundary.push({ x: rightOuterWallX, y: bottomY });

  // Inner guide separating the right launch lane from the wide playfield
  const innerLaneWall: Vec2[] = [
    { x: laneDividerX, y: bottomY },
    { x: laneDividerX, y: archBaseY },
  ];
  const innerRx = laneDividerX;
  const innerRy = archRy - (rightOuterWallX - laneDividerX);
  const innerGuideEndTheta = 0.4;
  const innerSteps = 10;
  for (let i = 1; i <= innerSteps; i++) {
    const theta = (i / innerSteps) * innerGuideEndTheta;
    innerLaneWall.push({
      x: Math.cos(theta) * innerRx,
      y: archBaseY + Math.sin(theta) * innerRy,
    });
  }

  const exitTip = innerLaneWall[innerLaneWall.length - 1];
  const outerAtExit: Vec2 = {
    x: Math.cos(innerGuideEndTheta) * archRx,
    y: archBaseY + Math.sin(innerGuideEndTheta) * archRy,
  };
  const exitGateSegment: Segment2D = {
    a: exitTip,
    b: outerAtExit,
  };

  // Bottom 11 crisp brushed-aluminum divider channels (generous 9.2cm vertical lanes)
  const slotCount = MACHINE_CONFIG.slotCount;
  const playfieldSpan = playfieldRightX - leftWallX;
  const slotWidth = playfieldSpan / slotCount;
  const dividerTopY = -18.8;
  const dividers: DividerDef[] = [];
  const slots: SlotDef[] = [];

  for (let i = 0; i < slotCount; i++) {
    const xMin = leftWallX + i * slotWidth;
    const xMax = xMin + slotWidth;
    slots.push({
      index: i,
      xCenter: (xMin + xMax) / 2,
      xMin,
      xMax,
      yFloor: bottomY,
      yTop: dividerTopY,
      sensorY: bottomY + 2.4,
    });

    if (i > 0) {
      dividers.push({
        index: i - 1,
        x: xMin,
        yBottom: bottomY,
        yTop: dividerTopY,
        thickness: MACHINE_CONFIG.dividerThickness,
        capRadius: MACHINE_CONFIG.dividerCapRadius,
      });
    }
  }

  // Dense precision CNC vertical steel pin field (tall 10-row vertical cascade!)
  const pins: PinDef[] = [];
  let pinId = 0;
  const addPin = (
    x: number,
    y: number,
    kind: PinDef['kind'] = 'standard',
    radius: number = MACHINE_CONFIG.pinRadius,
  ) => {
    pins.push({ id: pinId++, x, y, radius, kind });
  };

  // 1. Upper arch scatter pins
  const upperArcAngles = [0.68, 0.94, 1.22, 1.57, 1.92, 2.20, 2.46];
  for (const ang of upperArcAngles) {
    const x = Math.cos(ang) * 15.8;
    const y = archBaseY + Math.sin(ang) * 10.6;
    if (x > leftWallX + 1.9 && x < playfieldRightX - 1.9) {
      addPin(x, y, 'standard');
    }
  }

  const crownAngles = [0.82, 1.18, 1.57, 1.96, 2.32];
  for (const ang of crownAngles) {
    const x = Math.cos(ang) * 11.4;
    const y = archBaseY + Math.sin(ang) * 7.2;
    if (x > leftWallX + 2.2 && x < playfieldRightX - 2.2) {
      addPin(x, y, 'standard');
    }
  }

  // 2. Main staggered vertical pin matrix (9 crisp rows across the 37cm slim span)
  const playfieldCenterX = (leftWallX + playfieldRightX) / 2;
  const rowYs = [16.4, 12.6, 8.8, 5.0, 1.2, -2.6, -6.4, -10.2, -14.0];
  const colSpacing = 3.55;

  rowYs.forEach((y, rowIdx) => {
    const isOdd = rowIdx % 2 === 1;
    const cols = isOdd ? 9 : 10;
    const startX = playfieldCenterX - ((cols - 1) * colSpacing) / 2;
    for (let c = 0; c < cols; c++) {
      const x = startX + c * colSpacing;
      if (x < leftWallX + 1.65 || x > playfieldRightX - 1.65) continue;
      if (y > 13.5 && x > 12.5) continue;
      addPin(x, y, 'standard');
    }
  });

  // 3. Side edge deflector bumpers
  for (const y of [10.4, 3.0, -4.4, -11.8]) {
    addPin(leftWallX + 0.85, y, 'bumper', 0.23);
    addPin(playfieldRightX - 0.85, y, 'bumper', 0.23);
  }

  // 4. Suspense guard row aligned directly above the 10 divider tips
  for (const divider of dividers) {
    addPin(divider.x, dividerTopY + 2.2, 'guard', 0.18);
  }

  return {
    leftWallX,
    rightOuterWallX,
    laneDividerX,
    playfieldRightX,
    launchLaneCenterX,
    bottomY,
    archBaseY,
    topApexY,
    plungerRestY,
    ballSpawnPos,
    exitGateSegment,
    exitLineX: exitTip.x - 0.4,
    exitLineY: exitTip.y + 0.25,
    outerBoundary,
    innerLaneWall,
    pins,
    dividers,
    slots,
  };
}

export const BOARD_LAYOUT: BoardLayout = buildBoardLayout();
