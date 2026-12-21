import { describe, expect, it } from 'vitest';
import {
  exponentialSmooth,
  INTENSITY_LEVELS,
  parallaxAngles,
  PITCH_DEGREES,
  settlingTimeMs,
  SMOOTH_TAU_MS,
  smoothAngles,
  YAW_DEGREES,
} from './camera.ts';

const DEG_TO_RAD = Math.PI / 180;

describe('parallaxAngles', () => {
  it('maps full-right pointer to the yaw limit at full intensity', () => {
    const angles = parallaxAngles({ x: 1, y: 0 }, 1);
    expect(angles.yaw).toBeCloseTo(YAW_DEGREES * DEG_TO_RAD, 10);
    expect(angles.pitch).toBe(0);
  });

  it('maps full-up pointer to the pitch limit at full intensity', () => {
    const angles = parallaxAngles({ x: 0, y: 1 }, 1);
    expect(angles.pitch).toBeCloseTo(PITCH_DEGREES * DEG_TO_RAD, 10);
    expect(angles.yaw).toBe(0);
  });

  it('turns the view right when the pointer moves right', () => {
    expect(parallaxAngles({ x: 1, y: 0 }, 1).yaw).toBeGreaterThan(0);
    expect(parallaxAngles({ x: -1, y: 0 }, 1).yaw).toBeLessThan(0);
  });

  it('scales each intensity level exactly', () => {
    for (const intensity of INTENSITY_LEVELS) {
      const angles = parallaxAngles({ x: 1, y: 1 }, intensity);
      expect(angles.yaw).toBeCloseTo(YAW_DEGREES * intensity * DEG_TO_RAD, 10);
      expect(angles.pitch).toBeCloseTo(PITCH_DEGREES * intensity * DEG_TO_RAD, 10);
    }
  });

  it('keeps the camera fixed when parallax is off', () => {
    const angles = parallaxAngles({ x: 1, y: 1 }, 0);
    expect(angles.yaw).toBe(0);
    expect(angles.pitch).toBe(0);
  });
});

describe('exponentialSmooth', () => {
  it('holds at zero delta time', () => {
    expect(exponentialSmooth(0.2, 1, 0)).toBe(0.2);
  });

  it('reaches target immediately for zero time constant', () => {
    expect(exponentialSmooth(0.2, 1, 16, 0)).toBe(1);
  });

  it('closes a fraction of the gap per step', () => {
    const first = exponentialSmooth(0, 1, SMOOTH_TAU_MS);
    expect(first).toBeCloseTo(1 - Math.exp(-1), 10);
  });

  it('converges to the target', () => {
    let value = 0;
    for (let i = 0; i < 200; i += 1) value = exponentialSmooth(value, 1, 16);
    expect(value).toBeCloseTo(1, 6);
  });
});

function timeToSettle(target: number, deltaMs: number, tauMs: number): number {
  let value = 0;
  let elapsed = 0;
  while (Math.abs(value - target) / Math.abs(target) > 0.1 && elapsed < 10_000) {
    value = exponentialSmooth(value, target, deltaMs, tauMs);
    elapsed += deltaMs;
  }
  return elapsed;
}

describe('frame-rate independent settling', () => {
  it('settles within the same time at 30, 60 and 144 fps', () => {
    const target = YAW_DEGREES * DEG_TO_RAD;
    const at30 = timeToSettle(target, 1000 / 30, SMOOTH_TAU_MS);
    const at60 = timeToSettle(target, 1000 / 60, SMOOTH_TAU_MS);
    const at144 = timeToSettle(target, 1000 / 144, SMOOTH_TAU_MS);
    const times = [at30, at60, at144];
    const mean = times.reduce((sum, value) => sum + value, 0) / times.length;
    for (const time of times) {
      expect(Math.abs(time - mean) / mean).toBeLessThan(0.1);
    }
  });

  it('derives the settle time from the time constant', () => {
    expect(settlingTimeMs(100, 0.01)).toBeCloseTo(100 * Math.log(100), 10);
  });
});

describe('smoothAngles', () => {
  it('smooths yaw and pitch independently', () => {
    const current = { yaw: 0, pitch: 0 };
    const target = { yaw: 0.2, pitch: 0.1 };
    const next = smoothAngles(current, target, SMOOTH_TAU_MS);
    expect(next.yaw).toBeCloseTo(0.2 * (1 - Math.exp(-1)), 10);
    expect(next.pitch).toBeCloseTo(0.1 * (1 - Math.exp(-1)), 10);
  });
});
