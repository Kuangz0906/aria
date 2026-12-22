import { FOCUS_ADVANCE, FOCUS_SCALE } from './focus.ts';
import type { WallPose } from './layout.ts';

export const FOCUS_TRANSITION_MS = 520;
export const FOCUS_ALIGNMENT_RAMP_MS = 90;
export const FOCUS_HANDOFF_WEIGHT = 0.08;
export const FOCUS_HANDOFF_AT = 0.4;
export const FOCUS_ARRIVAL_AT = 0.3;
const WEIGHT_EPSILON = 0.0001;
const FOCUS_RETURN_SPAN = 0.08;
const TWO_PI = Math.PI * 2;

export type FocusWeights = ReadonlyMap<number, number>;
export type FocusAlignments = ReadonlyMap<number, number>;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return value > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, value));
}

function smoothstep(value: number): number {
  const amount = clamp01(value);
  return amount * amount * (3 - 2 * amount);
}

function easeOutCubic(value: number): number {
  const remaining = 1 - clamp01(value);
  return 1 - remaining * remaining * remaining;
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
  if (amount < FOCUS_HANDOFF_AT) {
    const handoff = smoothstep(amount / FOCUS_HANDOFF_AT);
    const remaining = 1 - handoff;
    const incoming = FOCUS_HANDOFF_WEIGHT * handoff;
    for (const [index, value] of from) {
      const outgoing = clamp01(value) * remaining;
      const weight = index === targetIndex ? Math.max(outgoing, incoming) : outgoing;
      if (weight >= WEIGHT_EPSILON) result.set(index, weight);
    }
    if (targetIndex !== null && !from.has(targetIndex) && incoming >= WEIGHT_EPSILON) {
      result.set(targetIndex, incoming);
    }
    return result;
  }
  const entered =
    FOCUS_HANDOFF_WEIGHT +
    (1 - FOCUS_HANDOFF_WEIGHT) *
      easeOutCubic((amount - FOCUS_HANDOFF_AT) / (1 - FOCUS_HANDOFF_AT));
  if (targetIndex !== null) {
    result.set(targetIndex, entered);
  }
  return result;
}

export function focusAlignmentRampAt(
  elapsedMs: number,
  durationMs = FOCUS_ALIGNMENT_RAMP_MS,
): number {
  if (durationMs <= 0) return elapsedMs >= 0 ? 1 : 0;
  const amount = clamp01(elapsedMs / durationMs);
  return 1 - Math.pow(1 - amount, 3);
}

export function focusArrivalAt(progress: number): number {
  return smoothstep(clamp01(progress) / FOCUS_ARRIVAL_AT);
}

export function settleFocusAlignments(
  from: FocusWeights,
  fromAlignments: FocusAlignments,
  targetIndex: number | null,
  progress: number,
  ramp: number,
): Map<number, number> {
  const amount = clamp01(progress);
  const strength = clamp01(ramp);
  const result = new Map<number, number>();
  const returnStart = FOCUS_HANDOFF_AT - FOCUS_RETURN_SPAN;
  const returnAmount = 1 - smoothstep((amount - returnStart) / FOCUS_RETURN_SPAN);
  for (const index of from.keys()) {
    if (index === targetIndex) continue;
    const initial = clamp01(fromAlignments.get(index) ?? 0);
    const alignment = (initial + (1 - initial) * strength) * returnAmount;
    if (alignment >= WEIGHT_EPSILON) result.set(index, alignment);
  }
  if (targetIndex !== null) {
    const initial = clamp01(fromAlignments.get(targetIndex) ?? 0);
    const alignment = initial + (1 - initial) * focusArrivalAt(amount);
    if (alignment >= WEIGHT_EPSILON) result.set(targetIndex, alignment);
  }
  return result;
}

export function alignFocusPose(
  pose: WallPose,
  radius: number,
  viewAngle: number,
  alignment: number,
): WallPose {
  const amount = clamp01(alignment);
  if (amount === 0) return pose;
  const angle = pose.angle + shortestAngleDelta(pose.angle, viewAngle) * amount;
  return {
    ...pose,
    angle,
    x: radius * Math.sin(angle),
    z: -radius * Math.cos(angle),
    rotationY: -angle,
  };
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
