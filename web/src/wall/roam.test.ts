import { describe, expect, it } from 'vitest';
import {
  DRAG_THRESHOLD_PX,
  ROAM_COLUMNS_PER_VIEWPORT,
  ROAM_FOCUS_RAMP_MS,
  ROAM_MAX_COLUMNS_PER_SECOND,
  ROAM_SPRING_OMEGA,
  clampRoamVelocity,
  columnsFromPixels,
  dragExceededThreshold,
  dragRotationDelta,
  normalizeWheelPixels,
  predictedRoamColumns,
  releaseColumnVelocity,
  roamFocusWeight,
  roamRadiansPerPixel,
  stepRoamSpring,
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

  it('blends wheel pixels into a clamped launch velocity', () => {
    const first = wheelColumnVelocity(0, 100, 32, 1280);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(ROAM_MAX_COLUMNS_PER_SECOND);
    expect(wheelColumnVelocity(first, 100, 16, 1280)).toBeGreaterThan(first);
    expect(wheelColumnVelocity(first, -100, 32, 1280)).toBeLessThan(first);
    expect(wheelColumnVelocity(0, 100, 16, 0)).toBe(0);
    expect(wheelColumnVelocity(999, 100, 16, 1280)).toBeLessThanOrEqual(
      ROAM_MAX_COLUMNS_PER_SECOND,
    );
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

  it('fits all recent samples instead of letting an uneven endpoint gap spike the fling', () => {
    const velocity = releaseColumnVelocity(
      [
        { x: 1000, at: 0 },
        { x: 700, at: 20 },
        { x: 695, at: 80 },
      ],
      1280,
      80,
    );
    // Least-squares slope is -2.951923 px/ms; the final pair alone would read 5 px/ms.
    expect(velocity).toBeCloseTo(13.837139423, 6);
    expect(velocity).toBeLessThan(ROAM_MAX_COLUMNS_PER_SECOND);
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
    expect(
      releaseColumnVelocity(
        [
          { x: 100, at: 100 },
          { x: 200, at: 100 },
        ],
        1280,
        100,
      ),
    ).toBe(0);
  });
});

describe('magnetic prediction', () => {
  it('predicts where a critical spring will coast before choosing the nearest column', () => {
    expect(ROAM_SPRING_OMEGA).toBeGreaterThan(0);
    expect(predictedRoamColumns(2, 0)).toBe(2);
    expect(predictedRoamColumns(2, 6)).toBeCloseTo(2 + 6 / ROAM_SPRING_OMEGA, 10);
    expect(predictedRoamColumns(2, -6)).toBeCloseTo(2 - 6 / ROAM_SPRING_OMEGA, 10);
    expect(predictedRoamColumns(Number.NaN, 6)).toBe(0);
    expect(predictedRoamColumns(2, 6, 0)).toBe(2);
  });
});

describe('critical spring settle', () => {
  it('is frame-rate independent for the same elapsed time', () => {
    const simulate = (frames: number, dt: number) => {
      let offset = -1.4;
      let velocity = 6;
      for (let frame = 0; frame < frames; frame += 1) {
        const step = stepRoamSpring(offset, velocity, dt);
        offset += step.deltaColumns;
        velocity = step.velocity;
      }
      return { offset, velocity };
    };
    const at60 = simulate(15, 1 / 60);
    const at120 = simulate(30, 1 / 120);
    const at240 = simulate(60, 1 / 240);
    expect(at120.offset).toBeCloseTo(at60.offset, 8);
    expect(at240.offset).toBeCloseTo(at60.offset, 8);
    expect(at120.velocity).toBeCloseTo(at60.velocity, 8);
    expect(at240.velocity).toBeCloseTo(at60.velocity, 8);
  });

  it('converges without sustained oscillation and settles exactly on its target', () => {
    let offset = -0.8;
    let velocity = 8;
    let total = 0;
    let positiveOffset = 0;
    let velocitySignChanges = 0;
    let previousSign = Math.sign(velocity);
    let settled = false;
    for (let frame = 0; frame < 600; frame += 1) {
      const step = stepRoamSpring(offset, velocity, 1 / 60);
      total += step.deltaColumns;
      offset += step.deltaColumns;
      velocity = step.velocity;
      positiveOffset = Math.max(positiveOffset, offset);
      const sign = Math.sign(velocity);
      if (sign !== 0 && previousSign !== 0 && sign !== previousSign) velocitySignChanges += 1;
      if (sign !== 0) previousSign = sign;
      if (step.settled) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(offset).toBe(0);
    expect(velocity).toBe(0);
    expect(total).toBeCloseTo(0.8, 10);
    expect(positiveOffset).toBeLessThan(0.01);
    expect(velocitySignChanges).toBeLessThanOrEqual(1);
    expect(stepRoamSpring(offset, velocity, 1 / 60)).toEqual({
      deltaColumns: 0,
      velocity: 0,
      settled: true,
    });
  });

  it('guards zero, invalid and degenerate inputs', () => {
    expect(stepRoamSpring(-0.5, 2, 0)).toEqual({
      deltaColumns: 0,
      velocity: 2,
      settled: false,
    });
    expect(stepRoamSpring(0.002, 0.02, 1 / 60)).toEqual({
      deltaColumns: -0.002,
      velocity: 0,
      settled: true,
    });
    expect(stepRoamSpring(Number.NaN, Number.NaN, 1 / 60)).toEqual({
      deltaColumns: 0,
      velocity: 0,
      settled: true,
    });
    expect(stepRoamSpring(-0.5, 2, 1 / 60, 0)).toEqual({
      deltaColumns: 0.5,
      velocity: 0,
      settled: true,
    });
    expect(stepRoamSpring(-0.5, 2, 1e308)).toEqual({
      deltaColumns: 0.5,
      velocity: 0,
      settled: true,
    });
  });
});

describe('focus handoff inside the spring', () => {
  it('ramps smoothly from zero to one and clamps outside the duration', () => {
    expect(roamFocusWeight(0)).toBe(0);
    expect(roamFocusWeight(-10)).toBe(0);
    expect(roamFocusWeight(Number.NaN)).toBe(0);
    expect(roamFocusWeight(ROAM_FOCUS_RAMP_MS / 2)).toBeCloseTo(0.5, 10);
    expect(roamFocusWeight(ROAM_FOCUS_RAMP_MS)).toBe(1);
    expect(roamFocusWeight(ROAM_FOCUS_RAMP_MS * 2)).toBe(1);
    expect(roamFocusWeight(10, 0)).toBe(1);
  });

  it('is monotonic and continuous across the ramp', () => {
    let previous = 0;
    for (let sample = 1; sample <= 60; sample += 1) {
      const weight = roamFocusWeight((ROAM_FOCUS_RAMP_MS * sample) / 60);
      expect(weight).toBeGreaterThanOrEqual(previous);
      expect(weight - previous).toBeLessThan(0.04);
      previous = weight;
    }
    expect(previous).toBe(1);
  });
});
