import { describe, expect, it } from 'vitest';
import { FOCUS_ADVANCE, FOCUS_SCALE } from './focus.ts';
import {
  FOCUS_TRANSITION_MS,
  focusAdvanceAt,
  focusAngleAt,
  focusHeightOffsetAt,
  focusScaleAt,
  focusTransitionProgress,
  growFocusWeight,
  settleFocusWeights,
  shortestAngleDelta,
} from './transition.ts';

describe('focusTransitionProgress', () => {
  it('uses a 520ms transition below the 600ms failure line', () => {
    expect(FOCUS_TRANSITION_MS).toBe(520);
    expect(FOCUS_TRANSITION_MS).toBeLessThan(600);
  });

  it('eases from zero to one with a symmetric midpoint', () => {
    expect(focusTransitionProgress(-20)).toBe(0);
    expect(focusTransitionProgress(0)).toBe(0);
    expect(focusTransitionProgress(130)).toBeCloseTo(0.0625, 10);
    expect(focusTransitionProgress(260)).toBe(0.5);
    expect(focusTransitionProgress(390)).toBeCloseTo(0.9375, 10);
    expect(focusTransitionProgress(520)).toBe(1);
    expect(focusTransitionProgress(999)).toBe(1);
    expect(focusTransitionProgress(100, 0)).toBe(1);
  });

  it('is monotonic across a transition', () => {
    let previous = -1;
    for (let elapsed = 0; elapsed <= FOCUS_TRANSITION_MS; elapsed += 20) {
      const value = focusTransitionProgress(elapsed);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });
});

describe('focus interpolation', () => {
  it('grows a parked card across the full duration instead of waiting half a transition', () => {
    expect(growFocusWeight(-20)).toBe(0);
    expect(growFocusWeight(0)).toBe(0);
    expect(growFocusWeight(260)).toBeCloseTo(0.5, 10);
    expect(growFocusWeight(520)).toBe(1);
    expect(growFocusWeight(999)).toBe(1);
    expect(growFocusWeight(0, 0)).toBe(1);
  });

  it('keeps the direct growth weight monotonic and visible early', () => {
    let previous = -1;
    for (let elapsed = 0; elapsed <= FOCUS_TRANSITION_MS; elapsed += 20) {
      const value = growFocusWeight(elapsed);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    expect(growFocusWeight(16)).toBeGreaterThan(0.001);
  });

  it('interpolates angle along the shortest wrap-around path', () => {
    expect(shortestAngleDelta(0.1, -0.1)).toBeCloseTo(-0.2, 10);
    expect(shortestAngleDelta(Math.PI * 1.9, Math.PI * 0.1)).toBeGreaterThan(0);
    expect(focusAngleAt(Math.PI * 1.9, Math.PI * 0.1, 0.5)).toBeCloseTo(Math.PI * 2, 10);
  });

  it('hands focus over without two enlarged cards overlapping', () => {
    const from = new Map([
      [1, 1],
      [2, 0.4],
    ]);

    expect([...settleFocusWeights(from, 3, 0)]).toEqual([
      [1, 1],
      [2, 0.4],
    ]);
    expect([...settleFocusWeights(from, 3, 0.25)]).toEqual([
      [1, 0.5],
      [2, 0.2],
    ]);
    expect([...settleFocusWeights(from, 3, 0.5)]).toEqual([]);
    expect([...settleFocusWeights(from, 3, 0.75)]).toEqual([[3, 0.5]]);
    expect([...settleFocusWeights(from, 3, 1)]).toEqual([[3, 1]]);
    expect([...from]).toEqual([
      [1, 1],
      [2, 0.4],
    ]);
  });

  it('maps weights to scale, advance and vertical centering', () => {
    expect(focusScaleAt(0)).toBe(1);
    expect(focusScaleAt(1)).toBe(FOCUS_SCALE);
    expect(focusAdvanceAt(0)).toBe(0);
    expect(focusAdvanceAt(1)).toBe(FOCUS_ADVANCE);
    expect(focusHeightOffsetAt(2, 0)).toBe(0);
    expect(focusHeightOffsetAt(2, 0.5)).toBe(-1.5);
    expect(focusHeightOffsetAt(2, 1)).toBe(-2);
    expect(focusScaleAt(2)).toBe(FOCUS_SCALE);
  });
});
