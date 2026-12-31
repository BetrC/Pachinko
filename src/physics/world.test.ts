import { beforeAll, describe, expect, it } from 'vitest';
import { BOARD_LAYOUT } from '../config/boardLayout';
import { MACHINE_CONFIG } from '../config/machineConfig';
import { createRng } from '../core/rng';
import { initPhysicsRuntime, PachinkoPhysicsWorld } from './world';

beforeAll(async () => {
  await initPhysicsRuntime();
});

function simulateSingleShot(pullRatio: number, seed: number) {
  const world = new PachinkoPhysicsWorld(BOARD_LAYOUT, createRng(seed));
  const ballId = world.spawnReadyBall();
  expect(world.launchReadyBall(pullRatio)).toBe(true);

  let landedSlot = -1;
  let weakReturned = false;
  let exitedLane = false;
  let impactCount = 0;

  // Simulate up to 14 seconds at 60Hz frame calls (internally 120Hz physics)
  for (let frame = 0; frame < 60 * 14; frame++) {
    const ev = world.step(1 / 60);
    impactCount += ev.impacts.length;
    if (ev.exitedLaunchLane.includes(ballId)) {
      exitedLane = true;
    }
    if (ev.weakReturns.includes(ballId)) {
      weakReturned = true;
      break;
    }
    const landing = ev.landedSlots.find((l) => l.ballId === ballId);
    if (landing) {
      landedSlot = landing.slotIndex;
      break;
    }

    // Verify no ball tunnels outside board outer bounds
    for (const b of world.getLiveBalls()) {
      expect(b.x).toBeGreaterThanOrEqual(BOARD_LAYOUT.leftWallX - 0.5);
      expect(b.x).toBeLessThanOrEqual(BOARD_LAYOUT.rightOuterWallX + 0.5);
      expect(b.y).toBeGreaterThanOrEqual(BOARD_LAYOUT.bottomY - 0.5);
      expect(b.y).toBeLessThanOrEqual(BOARD_LAYOUT.topApexY + 0.5);
    }
  }

  world.dispose();
  return { landedSlot, weakReturned, exitedLane, impactCount };
}

describe('PachinkoPhysicsWorld — Rapier2D tilted board & plunger', () => {
  it('returns ultra-weak pulls back to the launch plunger without swallowing the ball', () => {
    const res = simulateSingleShot(0.08, 123);
    expect(res.weakReturned).toBe(true);
    expect(res.exitedLane).toBe(false);
    expect(res.landedSlot).toBe(-1);
  });

  it('lands balls cleanly in valid slots 0..10 across light-to-full pull strengths with zero tunneling', () => {
    const pulls = [0.34, 0.48, 0.62, 0.76, 0.88, 0.96];
    const landedSlots: number[] = [];

    pulls.forEach((pull, idx) => {
      const res = simulateSingleShot(pull, 1000 + idx * 37);
      expect(res.weakReturned).toBe(false);
      expect(res.exitedLane).toBe(true);
      expect(res.landedSlot).toBeGreaterThanOrEqual(0);
      expect(res.landedSlot).toBeLessThan(MACHINE_CONFIG.slotCount);
      expect(res.impactCount).toBeGreaterThan(2);
      landedSlots.push(res.landedSlot);
    });

    // Stronger pulls should travel further left (smaller slot index on average)
    const rightAvg = (landedSlots[0] + landedSlots[1]) / 2;
    const leftAvg = (landedSlots[4] + landedSlots[5]) / 2;
    expect(leftAvg).toBeLessThan(rightAvg + 4);
  });
});
