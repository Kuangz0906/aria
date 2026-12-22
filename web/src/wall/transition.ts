import { FOCUS_ADVANCE, FOCUS_SCALE } from './focus.ts';
import type { WallPose } from './layout.ts';

export const FOCUS_TRANSITION_MS = 520;
export const FOCUS_ALIGNMENT_RAMP_MS = 90;
const WEIGHT_EPSILON = 0.0001;
const ALIGNMENT_START = 0.6;
const ALIGNMENT_END = 0.95;
const TWO_PI = Math.PI * 2;

export type FocusWeights = ReadonlyMap<number, number>;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return value > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, value));
}

export function focusTransitionProgress(
  elapsedMs: number,
  durationMs = FOCUS_TRANSITION_MS,
): number {
  if (durationMs <= 0) return elapsedMs >= 0 ? 1 : 0;
  const progress = clamp01(elapsedMs / durationMs);
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
}

export function shortestAngleDelta(from: number, to: number): number {
  const delta = (((to - from + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI - Math.PI;
  return delta === -Math.PI ? Math.PI : delta;
}

export function focusAngleAt(from: number, to: number, progress: number): number {
  return from + shortestAngleDelta(from, to) * clamp01(progress);
}

export function settleFocusWeights(
  from: FocusWeights,
  targetIndex: number | null,
  progress: number,
): Map<number, number> {
  const amount = clamp01(progress);
  const result = new Map<number, number>();
  for (const [index, value] of from) {
    const start = clamp01(value);
    const end = index === targetIndex ? 1 : 0;
    const weight = start + (end - start) * amount;
    if (weight >= WEIGHT_EPSILON) result.set(index, weight);
  }
  if (targetIndex !== null && !from.has(targetIndex) && amount >= WEIGHT_EPSILON) {
    result.set(targetIndex, amount);
  }
  return result;
}

export function focusScaleAt(weight: number): number {
  return 1 + (FOCUS_SCALE - 1) * clamp01(weight);
}

export function focusAdvanceAt(weight: number): number {
  return FOCUS_ADVANCE * clamp01(weight);
}

export function focusHeightOffsetAt(rowY: number, weight: number): number {
  const amount = clamp01(weight);
  return amount === 0 ? 0 : -rowY * (1 - Math.pow(1 - amount, 2));
}

export function dominantFocusWeight(weights: FocusWeights): number {
  let dominant = 0;
  for (const weight of weights.values()) {
    if (weight > dominant) dominant = weight;
  }
  return dominant;
}

export function focusAlignmentAt(
  weight: number,
  dominantWeight: number,
  strength = 1,
): number {
  if (dominantWeight <= 0) return 0;
  const ratio = clamp01(weight / dominantWeight);
  const progress = clamp01(
    (ratio - ALIGNMENT_START) / (ALIGNMENT_END - ALIGNMENT_START),
  );
  return progress * progress * (3 - 2 * progress) * clamp01(strength);
}

export function focusAlignmentRampAt(
  elapsedMs: number,
  durationMs = FOCUS_ALIGNMENT_RAMP_MS,
): number {
  if (durationMs <= 0) return elapsedMs >= 0 ? 1 : 0;
  const progress = clamp01(elapsedMs / durationMs);
  return 1 - Math.pow(1 - progress, 3);
}

export function alignFocusPose(
  pose: WallPose,
  radius: number,
  viewAngle: number,
  weight: number,
  dominantWeight: number,
  strength: number,
): WallPose {
  const alignment = focusAlignmentAt(weight, dominantWeight, strength);
  if (alignment === 0) return pose;
  const angle = pose.angle + shortestAngleDelta(pose.angle, viewAngle) * alignment;
  return {
    ...pose,
    angle,
    x: radius * Math.sin(angle),
    z: -radius * Math.cos(angle),
    rotationY: -angle,
  };
}
