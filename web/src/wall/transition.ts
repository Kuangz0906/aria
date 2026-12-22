import { FOCUS_ADVANCE, FOCUS_SCALE } from './focus.ts';

export const FOCUS_TRANSITION_MS = 520;
export const FOCUS_WEIGHT_EPSILON = 0.0001;
const TWO_PI = Math.PI * 2;

export type FocusWeights = ReadonlyMap<number, number>;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return value > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, value));
}

function smoothstep(value: number): number {
  const amount = clamp01(value);
  return amount * amount * (3 - 2 * amount);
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

export function growFocusWeight(
  elapsedMs: number,
  durationMs = FOCUS_TRANSITION_MS,
): number {
  if (durationMs <= 0) return elapsedMs >= 0 ? 1 : 0;
  return smoothstep(clamp01(elapsedMs / durationMs));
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
  if (amount < 0.5) {
    const remaining = 1 - smoothstep(amount / 0.5);
    for (const [index, value] of from) {
      const weight = clamp01(value) * remaining;
      if (weight >= FOCUS_WEIGHT_EPSILON) result.set(index, weight);
    }
    return result;
  }
  const entered = smoothstep((amount - 0.5) / 0.5);
  if (targetIndex !== null && entered >= FOCUS_WEIGHT_EPSILON) {
    result.set(targetIndex, entered);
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
