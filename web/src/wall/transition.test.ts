import { describe, expect, it } from 'vitest';
import { FOCUS_ADVANCE, FOCUS_SCALE } from './focus.ts';
import type { WallPose } from './layout.ts';
import {
  FOCUS_ALIGNMENT_RAMP_MS,
  FOCUS_TRANSITION_MS,
  alignFocusPose,
  dominantFocusWeight,
  focusAdvanceAt,
  focusAlignmentAt,
  focusAlignmentRampAt,
  focusAngleAt,
  focusHeightOffsetAt,
  focusScaleAt,
  focusTransitionProgress,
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
  it('interpolates angle along the shortest wrap-around path', () => {
    expect(shortestAngleDelta(0.1, -0.1)).toBeCloseTo(-0.2, 10);
    expect(shortestAngleDelta(Math.PI * 1.9, Math.PI * 0.1)).toBeGreaterThan(0);
    expect(focusAngleAt(Math.PI * 1.9, Math.PI * 0.1, 0.5)).toBeCloseTo(Math.PI * 2, 10);
  });

  it('cross-fades old and new focus weights without mutating the input', () => {
    const from = new Map([
      [1, 1],
      [2, 0.4],
    ]);

    expect([...settleFocusWeights(from, 3, 0)]).toEqual([
      [1, 1],
      [2, 0.4],
    ]);
    expect([...settleFocusWeights(from, 3, 0.25)]).toEqual([
      [1, 0.75],
      [2, 0.30000000000000004],
      [3, 0.25],
    ]);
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

  it('aligns a weighted card toward the current view without changing its row', () => {
    const pose: WallPose = {
      index: 1002,
      row: 2,
      col: 200,
      angle: Math.PI,
      x: 0,
      y: 0,
      z: 10,
      rotationY: -Math.PI,
      fill: false,
      track: null,
    };

    expect(dominantFocusWeight(new Map([[1, 0.25], [2, 0.75]]))).toBe(0.75);
    expect(focusAlignmentAt(0.5, 1)).toBe(0);
    expect(focusAlignmentAt(1, 1)).toBe(1);
    expect(focusAlignmentAt(0.49, 0.51)).toBeGreaterThan(0.95);

    const aligned = alignFocusPose(pose, 10, 0, 1, 1, 1);
    expect(Math.sin(aligned.angle)).toBeCloseTo(0, 10);
    expect(Math.cos(aligned.angle)).toBeCloseTo(1, 10);
    expect(aligned.x).toBeCloseTo(0, 10);
    expect(aligned.z).toBeCloseTo(-10, 10);
    expect(Math.sin(aligned.rotationY)).toBeCloseTo(0, 10);
    expect(Math.cos(aligned.rotationY)).toBeCloseTo(1, 10);
    expect(aligned.y).toBe(0);
    expect(alignFocusPose(pose, 10, 0, 1, 1, 0)).toBe(pose);
  });

  it('ramps focus alignment immediately when a transition starts', () => {
    expect(focusAlignmentRampAt(-10)).toBe(0);
    expect(focusAlignmentRampAt(0)).toBe(0);
    expect(focusAlignmentRampAt(FOCUS_ALIGNMENT_RAMP_MS / 2)).toBeCloseTo(0.875, 10);
    expect(focusAlignmentRampAt(FOCUS_ALIGNMENT_RAMP_MS)).toBe(1);
  });
});
