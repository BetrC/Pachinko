import { MACHINE_CONFIG } from '../config/machineConfig';
import type { Rng } from '../core/rng';

export interface PlungerShot {
  speedY: number;
  speedX: number;
  pullRatio: number;
}

/**
 * Models the tactile physical metal spring plunger on the bottom-right corner.
 * Hooke's law impulse with subtle real-world mechanical variance so shots feel organic.
 */
export function computePlungerShot(pullRatio: number, rng: Rng): PlungerShot {
  const clamped = Math.max(0, Math.min(1, pullRatio));
  // Slight non-linear spring response for finer control in the sweet-spot middle range
  const curved = Math.pow(clamped, 0.92);
  const baseSpeed =
    MACHINE_CONFIG.plungerMinSpeed +
    curved * (MACHINE_CONFIG.plungerMaxSpeed - MACHINE_CONFIG.plungerMinSpeed);

  const noise = (rng.next() * 2 - 1) * MACHINE_CONFIG.plungerNoiseRatio;
  const speedY = baseSpeed * (1 + noise);
  // Subtle lateral micro-imperfection from plunger head strike
  const speedX = (rng.next() * 2 - 1) * 1.6;

  return {
    speedY,
    speedX,
    pullRatio: clamped,
  };
}
