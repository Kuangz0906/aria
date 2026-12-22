import { describe, expect, it } from 'vitest';
import { FOCUS_ADVANCE, FOCUS_SCALE } from './focus.ts';
import type { WallPose } from './layout.ts';
import {
  FOCUS_ARRIVAL_AT,
  FOCUS_HANDOFF_AT,
  FOCUS_HANDOFF_WEIGHT,
  FOCUS_TRANSITION_MS,
  alignFocusPose,
  focusAlignmentRampAt,
  focusAdvanceAt,
  focusAngleAt,
  focusHeightOffsetAt,
  focusScaleAt,
  focusTransitionProgress,
  settleFocusAlignments,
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

  it('hands focus over without two enlarged cards overlapping', () => {
    const from = new Map([
      [1, 1],
      [2, 0.4],
    ]);

    expect([...settleFocusWeights(from, 3, 0)]).toEqual([
      [1, 1],
      [2, 0.4],
    ]);
    expect([...settleFocusWeights(from, 3, 0.2)]).toEqual([
      [1, 0.5],
      [2, 0.2],
      [3, FOCUS_HANDOFF_WEIGHT * 0.5],
    ]);
    expect(FOCUS_HANDOFF_AT).toBe(0.4);
    expect([...settleFocusWeights(from, 3, FOCUS_HANDOFF_AT)]).toEqual([
      [3, FOCUS_HANDOFF_WEIGHT],
    ]);
    expect([...settleFocusWeights(from, 3, 0.55)]).toEqual([
      [3, FOCUS_HANDOFF_WEIGHT + (1 - FOCUS_HANDOFF_WEIGHT) * (1 - 0.75 ** 3)],
    ]);
    expect([...settleFocusWeights(from, 3, 1)]).toEqual([[3, 1]]);
    expect([...from]).toEqual([
      [1, 1],
      [2, 0.4],
    ]);
  });

  it('pops soon after handoff and settles without overshoot', () => {
    const from = new Map([[1, 1]]);
    const atMidpoint = settleFocusWeights(from, 3, 0.5).get(3) ?? 0;
    const atSixty = settleFocusWeights(from, 3, 0.6).get(3) ?? 0;

    expect(atMidpoint).toBeCloseTo(0.46759, 5);
    expect(atSixty).toBeCloseTo(0.72741, 5);
    let previous = FOCUS_HANDOFF_WEIGHT;
    for (let progress = FOCUS_HANDOFF_AT; progress < 1; progress += 0.01) {
      const weight = settleFocusWeights(from, 3, progress).get(3) ?? 0;
      expect(weight).toBeGreaterThanOrEqual(previous);
      expect(weight).toBeLessThanOrEqual(1);
      previous = weight;
    }
    expect(settleFocusWeights(from, 3, 1).get(3)).toBe(1);
  });

  it('brings the incoming card into view while the outgoing card returns', () => {
    const from = new Map([[1, 1]]);
    expect([...settleFocusAlignments(from, new Map(), 3, 0, 0)]).toEqual([]);
    expect([...settleFocusAlignments(from, new Map(), 3, 0, 1)]).toEqual([[1, 1]]);
    const crossing = settleFocusAlignments(from, new Map(), 3, FOCUS_ARRIVAL_AT / 2, 1);
    expect(crossing.get(1)).toBe(1);
    expect(crossing.get(3)).toBeCloseTo(0.5, 10);
    expect([...settleFocusAlignments(from, new Map(), 3, FOCUS_ARRIVAL_AT, 1)]).toEqual([
      [1, 1],
      [3, 1],
    ]);
    expect([...settleFocusAlignments(from, new Map(), 3, 0.32, 1)]).toEqual([
      [1, 1],
      [3, 1],
    ]);
    const returning = settleFocusAlignments(from, new Map(), 3, 0.36, 1);
    expect(returning.get(1)).toBeCloseTo(0.5, 10);
    expect(returning.get(3)).toBe(1);
    expect([...settleFocusAlignments(from, new Map(), 3, FOCUS_HANDOFF_AT, 1)]).toEqual([
      [3, 1],
    ]);
    expect([...settleFocusAlignments(from, new Map(), 3, 0.75, 1)]).toEqual([[3, 1]]);
  });

  it('continues from existing focus alignment when a transition is interrupted', () => {
    const from = new Map([
      [1, 0.6],
      [3, 0.2],
    ]);
    const alignments = new Map([
      [1, 0.6],
      [3, 0.2],
    ]);
    expect([...settleFocusAlignments(from, alignments, 3, 0, 0)]).toEqual([
      [1, 0.6],
      [3, 0.2],
    ]);
    const midway = settleFocusAlignments(from, alignments, 3, FOCUS_ARRIVAL_AT / 2, 1);
    expect(midway.get(1)).toBe(1);
    expect(midway.get(3)).toBeCloseTo(0.6, 10);
    expect([...settleFocusAlignments(from, alignments, 3, FOCUS_HANDOFF_AT, 1)]).toEqual([
      [3, 1],
    ]);
  });

  it('moves a card around the ring toward the current view', () => {
    const pose: WallPose = {
      index: 0,
      row: 0,
      col: 0,
      angle: Math.PI,
      x: 0,
      y: 0,
      z: 10,
      rotationY: -Math.PI,
      fill: false,
      track: null,
    };
    expect(alignFocusPose(pose, 10, 0, 0)).toBe(pose);
    expect(alignFocusPose(pose, 10, 0, 0.5)).toMatchObject({
      x: -10,
      rotationY: -Math.PI * 1.5,
    });
    const aligned = alignFocusPose(pose, 10, 0, 1);
    expect(aligned.angle).toBeCloseTo(Math.PI * 2, 10);
    expect(aligned.x).toBeCloseTo(0, 10);
    expect(aligned.z).toBeCloseTo(-10, 10);
    expect(aligned.rotationY).toBeCloseTo(-Math.PI * 2, 10);
    expect(focusAlignmentRampAt(-10)).toBe(0);
    expect(focusAlignmentRampAt(45)).toBeCloseTo(0.875, 10);
    expect(focusAlignmentRampAt(90)).toBe(1);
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
