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
 * Wide-body Scheme-D2 first-person arcade board geometry (52 cm wide × 44 cm tall).
 * Fills ~82-86% of a 16:9 screen while keeping vertical playfield height generously uncompressed.
 */
export function buildBoardLayout(): BoardLayout {
  const leftWallX = -26.0;
  const rightOuterWallX = 26.0;
  const laneDividerX = 22.8;
  const dividerHalf = 0.28;
  const playfieldRightX = laneDividerX - dividerHalf;
  const launchLaneLeftX = laneDividerX + dividerHalf;
  const launchLaneCenterX = (launchLaneLeftX + rightOuterWallX) / 2;

  const bottomY = -22.0;
  const archBaseY = 9.0;
  const topApexY = 22.0;
  const archRx = 26.0;
  const archRy = topApexY - archBaseY;

  const plungerRestY = -19.0;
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

  // Bottom 11 wide brushed-aluminum divider channels
  const slotCount = MACHINE_CONFIG.slotCount;
  const playfieldSpan = playfieldRightX - leftWallX;
  const slotWidth = playfieldSpan / slotCount;
  const dividerTopY = -13.6;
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

  // Dense precision CNC vertical steel pin field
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
  const upperArcAngles = [0.64, 0.86, 1.08, 1.32, 1.57, 1.82, 2.06, 2.28, 2.50];
  for (const ang of upperArcAngles) {
    const x = Math.cos(ang) * 20.6;
    const y = archBaseY + Math.sin(ang) * 9.5;
    if (x > leftWallX + 2.2 && x < playfieldRightX - 2.0) {
      addPin(x, y, 'standard');
    }
  }

  const crownAngles = [0.78, 1.08, 1.38, 1.76, 2.06, 2.36];
  for (const ang of crownAngles) {
    const x = Math.cos(ang) * 15.2;
    const y = archBaseY + Math.sin(ang) * 6.2;
    if (x > leftWallX + 2.6 && x < playfieldRightX - 2.4) {
      addPin(x, y, 'standard');
    }
  }

  // 2. Main staggered pin matrix (7 crisp rows across the wide 48.5cm span)
  const playfieldCenterX = (leftWallX + playfieldRightX) / 2;
  const rowYs = [10.4, 7.1, 3.8, 0.5, -2.8, -6.1, -9.4];
  const colSpacing = 4.15;

  rowYs.forEach((y, rowIdx) => {
    const isOdd = rowIdx % 2 === 1;
    const cols = isOdd ? 11 : 12;
    const startX = playfieldCenterX - ((cols - 1) * colSpacing) / 2;
    for (let c = 0; c < cols; c++) {
      const x = startX + c * colSpacing;
      if (x < leftWallX + 1.8 || x > playfieldRightX - 1.8) continue;
      if (y > 8.5 && x > 16.5) continue;
      addPin(x, y, 'standard');
    }
  });

  // 3. Side edge deflector bumpers
  for (const y of [6.2, 0.2, -5.8]) {
    addPin(leftWallX + 0.9, y, 'bumper', 0.25);
    addPin(playfieldRightX - 0.9, y, 'bumper', 0.25);
  }

  // 4. Suspense guard row aligned directly above the 10 divider tips
  for (const divider of dividers) {
    addPin(divider.x, dividerTopY + 2.25, 'guard', 0.19);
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
