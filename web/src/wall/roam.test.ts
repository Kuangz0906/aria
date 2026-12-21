import { describe, expect, it } from 'vitest';
import {
  clampScroll,
  followOffset,
  INERTIA_TAU_MS,
  scrollLimitFor,
  stepInertia,
} from './roam.ts';

describe('followOffset', () => {
  it('moves the wall right and up for a positive pointer offset', () => {
    const offset = followOffset({ x: 1, y: 1 }, 1);
    expect(offset.x).toBeCloseTo(1.2, 10);
    expect(offset.y).toBeCloseTo(0.7, 10);
  });

  it('moves the wall left and down for a negative pointer offset', () => {
    const offset = followOffset({ x: -1, y: -1 }, 1);
    expect(offset.x).toBeCloseTo(-1.2, 10);
    expect(offset.y).toBeCloseTo(-0.7, 10);
  });

  it('scales with intensity and collapses to zero when off', () => {
    expect(followOffset({ x: 1, y: 1 }, 0)).toEqual({ x: 0, y: 0 });
    expect(followOffset({ x: 1, y: 1 }, 0.5).x).toBeCloseTo(0.6, 10);
    expect(followOffset({ x: 1, y: 1 }, 1.6).y).toBeCloseTo(1.12, 10);
  });
});

describe('stepInertia', () => {
  it('integrates velocity in seconds and decays it exponentially', () => {
    const step = stepInertia(2, 3, 500, 500);
    expect(step.value).toBeCloseTo(3.5, 10);
    expect(step.velocity).toBeCloseTo(3 * Math.exp(-1), 10);
  });

  it('decays velocity to zero over time', () => {
    let step = stepInertia(0, 1, 100, INERTIA_TAU_MS);
    for (let index = 0; index < 200; index += 1) {
      step = stepInertia(step.value, step.velocity, 100, INERTIA_TAU_MS);
    }
    expect(step.velocity).toBeCloseTo(0, 6);
  });

  it('is frame-rate independent within 1% between 60 and 144 fps over one second', () => {
    const travel = (fps: number): number => {
      const deltaMs = 1000 / fps;
      let value = 0;
      let velocity = 1;
      for (let frame = 0; frame < fps; frame += 1) {
        const step = stepInertia(value, velocity, deltaMs, INERTIA_TAU_MS);
        value = step.value;
        velocity = step.velocity;
      }
      return value;
    };
    const at60 = travel(60);
    const at144 = travel(144);
    expect(Math.abs(at60 - at144) / at60).toBeLessThan(0.01);
  });
});

describe('clampScroll', () => {
  it('clamps to both limits and leaves interior values alone', () => {
    expect(clampScroll(9, 3)).toBe(3);
    expect(clampScroll(-9, 3)).toBe(-3);
    expect(clampScroll(1.25, 3)).toBe(1.25);
  });

  it('returns zero when the limit is zero', () => {
    expect(clampScroll(5, 0)).toBe(0);
    expect(clampScroll(-5, 0)).toBe(0);
  });
});

describe('scrollLimitFor', () => {
  it('uses the visible world height and halves the overflow', () => {
    const visibleHeight = 2 * 3.2 * Math.tan((60 * Math.PI) / 360);
    const expected = (10 * (1 + 0.2) - visibleHeight) / 2;
    expect(scrollLimitFor(10, 1, 0.2, 60, 3.2)).toBeCloseTo(expected, 10);
  });

  it('returns zero when the wall fits inside the view', () => {
    expect(scrollLimitFor(1, 1, 0, 60, 3.2)).toBe(0);
  });
});
