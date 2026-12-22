import { describe, expect, it } from 'vitest';
import {
  DRAG_THRESHOLD_PX,
  ROAM_COLUMNS_PER_VIEWPORT,
  ROAM_DECAY_SECONDS,
  ROAM_MAX_COLUMNS_PER_SECOND,
  clampRoamVelocity,
  columnsFromPixels,
  decayRoamVelocity,
  dragExceededThreshold,
  dragRotationDelta,
  normalizeWheelPixels,
  releaseColumnVelocity,
  roamRadiansPerPixel,
  wheelAxisPixels,
  wheelColumnVelocity,
} from './roam.ts';

describe('drag threshold and sensitivity', () => {
  it('keeps gestures under five pixels as clicks and starts dragging at five', () => {
    expect(DRAG_THRESHOLD_PX).toBe(5);
    expect(dragExceededThreshold(4.9, 0)).toBe(false);
    expect(dragExceededThreshold(0, -4.9)).toBe(false);
    expect(dragExceededThreshold(5, 0)).toBe(true);
    expect(dragExceededThreshold(-5, 0)).toBe(true);
    expect(dragExceededThreshold(3, 4)).toBe(true);
  });

  it('moves six columns per viewport width and follows a left drag forward', () => {
    const step = (Math.PI * 2) / 400;
    const sensitivity = roamRadiansPerPixel(step, 1280);
    expect(columnsFromPixels(1280, 1280)).toBeCloseTo(ROAM_COLUMNS_PER_VIEWPORT, 10);
    expect(columnsFromPixels(-1280, 1280)).toBeCloseTo(-ROAM_COLUMNS_PER_VIEWPORT, 10);
    expect(dragRotationDelta(-1280, sensitivity)).toBeCloseTo(step * ROAM_COLUMNS_PER_VIEWPORT, 10);
    expect(dragRotationDelta(1280, sensitivity)).toBeCloseTo(-step * ROAM_COLUMNS_PER_VIEWPORT, 10);
    expect(dragRotationDelta(100, 0)).toBe(0);
    expect(roamRadiansPerPixel(0, 1280)).toBe(0);
    expect(roamRadiansPerPixel(step, 0)).toBe(0);
  });
});

describe('wheel input', () => {
  it('prefers horizontal scrolling and falls back to vertical or shift wheel', () => {
    expect(wheelAxisPixels(40, 10, 0)).toBe(40);
    expect(wheelAxisPixels(-30, 120, 0)).toBe(120);
    expect(wheelAxisPixels(0, -100, 0)).toBe(-100);
    expect(normalizeWheelPixels(3, 1)).toBe(48);
    expect(normalizeWheelPixels(0.5, 2)).toBe(400);
    expect(wheelAxisPixels(0, 3, 1)).toBe(48);
    expect(wheelAxisPixels(Number.NaN, 0, 0)).toBe(0);
  });

  it('turns wheel pixels into decaying column velocity', () => {
    const first = wheelColumnVelocity(0, 100, 32, 1280);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(ROAM_MAX_COLUMNS_PER_SECOND);
    expect(wheelColumnVelocity(first, -100, 32, 1280)).toBeLessThan(first);
    expect(wheelColumnVelocity(0, 100, 16, 0)).toBe(0);
  });
});

describe('release velocity', () => {
  it('measures the last 90 ms of pointer movement and clamps it', () => {
    const samples = [
      { x: 900, at: 0 },
      { x: 820, at: 40 },
      { x: 700, at: 80 },
      { x: 560, at: 120 },
    ];
    const velocity = releaseColumnVelocity(samples, 1280, 120);
    expect(velocity).toBeGreaterThan(0);
    expect(velocity).toBeLessThanOrEqual(ROAM_MAX_COLUMNS_PER_SECOND);
    expect(clampRoamVelocity(99)).toBe(ROAM_MAX_COLUMNS_PER_SECOND);
    expect(clampRoamVelocity(-99)).toBe(-ROAM_MAX_COLUMNS_PER_SECOND);
  });

  it('returns zero when the pointer paused before release or moved too little', () => {
    expect(
      releaseColumnVelocity(
        [
          { x: 100, at: 0 },
          { x: 400, at: 30 },
        ],
        1280,
        400,
      ),
    ).toBe(0);
    expect(
      releaseColumnVelocity(
        [
          { x: 100, at: 100 },
          { x: 100, at: 120 },
        ],
        1280,
        120,
      ),
    ).toBe(0);
  });
});

describe('inertia decay', () => {
  it('is frame-rate independent for the same elapsed time', () => {
    const oneStep = decayRoamVelocity(8, 0.3);
    let velocity = 8;
    let total = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      const step = decayRoamVelocity(velocity, 0.01);
      total += step.deltaColumns;
      velocity = step.velocity;
    }
    expect(total).toBeCloseTo(oneStep.deltaColumns, 8);
    expect(velocity).toBeCloseTo(oneStep.velocity, 8);
  });

  it('decays monotonically, stops, and uses the closed-form travel', () => {
    let velocity = 6;
    let total = 0;
    let previous = velocity;
    for (let frame = 0; frame < 200; frame += 1) {
      const step = decayRoamVelocity(velocity, 1 / 60);
      total += step.deltaColumns;
      expect(Math.abs(step.velocity)).toBeLessThanOrEqual(previous);
      previous = step.velocity;
      velocity = step.velocity;
      if (velocity === 0) break;
    }
    expect(velocity).toBe(0);
    expect(total).toBeGreaterThan(6 * ROAM_DECAY_SECONDS - 0.02);
    expect(total).toBeLessThanOrEqual(6 * ROAM_DECAY_SECONDS);
    expect(decayRoamVelocity(0, 1 / 60)).toEqual({ deltaColumns: 0, velocity: 0 });
    expect(decayRoamVelocity(1, 0)).toEqual({ deltaColumns: 0, velocity: 1 });
  });
});
