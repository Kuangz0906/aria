export interface RoamPointer {
  x: number;
  y: number;
}

export interface FollowOffset {
  x: number;
  y: number;
}

export interface InertiaStep {
  value: number;
  velocity: number;
}

export const FOLLOW_X = 1.2;
export const FOLLOW_Y = 0.7;
export const ROTATION_DRAG_SCALE = 0.004;
export const ROTATION_WHEEL_SCALE = 0.01;
export const SCROLL_DRAG_SCALE = 0.01;
export const SCROLL_WHEEL_SCALE = 0.02;
export const INERTIA_TAU_MS = 600;

export function followOffset(offset: RoamPointer, intensity: number): FollowOffset {
  return {
    x: offset.x * FOLLOW_X * intensity,
    y: offset.y * FOLLOW_Y * intensity,
  };
}

export function stepInertia(
  value: number,
  velocity: number,
  deltaMs: number,
  tauMs: number,
): InertiaStep {
  return {
    value: value + velocity * (deltaMs / 1000),
    velocity: velocity * Math.exp(-deltaMs / tauMs),
  };
}

export function clampScroll(scroll: number, limit: number): number {
  const clamped = Math.max(-limit, Math.min(limit, scroll));
  return clamped === 0 ? 0 : clamped;
}

export function scrollLimitFor(
  rows: number,
  cardHeight: number,
  rowGap: number,
  fovDeg: number,
  distance: number,
): number {
  const visibleHeight = 2 * distance * Math.tan((fovDeg * Math.PI) / 360);
  return Math.max(0, (rows * (cardHeight + rowGap) - visibleHeight) / 2);
}
