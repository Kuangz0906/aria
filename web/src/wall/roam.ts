export const DRAG_THRESHOLD_PX = 5;
export const ROAM_COLUMNS_PER_VIEWPORT = 6;
export const ROAM_DECAY_SECONDS = 0.18;
export const ROAM_STOP_COLUMNS_PER_SECOND = 0.08;
export const ROAM_MAX_COLUMNS_PER_SECOND = 12;
export const WHEEL_LINE_PX = 16;
export const WHEEL_PAGE_PX = 800;
export const RELEASE_WINDOW_MS = 90;

export interface RoamSample {
  x: number;
  at: number;
}

export interface RoamStep {
  deltaColumns: number;
  velocity: number;
}

export function dragExceededThreshold(
  dx: number,
  dy: number,
  threshold = DRAG_THRESHOLD_PX,
): boolean {
  return Math.hypot(dx, dy) >= threshold;
}

export function roamRadiansPerPixel(angularStep: number, viewportWidth: number): number {
  if (!Number.isFinite(angularStep) || angularStep <= 0) return 0;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return 0;
  return (angularStep * ROAM_COLUMNS_PER_VIEWPORT) / viewportWidth;
}

export function columnsFromPixels(deltaPixels: number, viewportWidth: number): number {
  if (!Number.isFinite(deltaPixels) || deltaPixels === 0) return 0;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return 0;
  return (deltaPixels * ROAM_COLUMNS_PER_VIEWPORT) / viewportWidth;
}

export function dragRotationDelta(dx: number, radiansPerPixel: number): number {
  const delta = -dx * radiansPerPixel;
  return delta === 0 ? 0 : delta;
}

export function normalizeWheelPixels(delta: number, deltaMode: number): number {
  if (!Number.isFinite(delta)) return 0;
  if (deltaMode === 1) return delta * WHEEL_LINE_PX;
  if (deltaMode === 2) return delta * WHEEL_PAGE_PX;
  return delta;
}

export function wheelAxisPixels(deltaX: number, deltaY: number, deltaMode: number): number {
  const horizontal = normalizeWheelPixels(deltaX, deltaMode);
  const vertical = normalizeWheelPixels(deltaY, deltaMode);
  return Math.abs(horizontal) > Math.abs(vertical) ? horizontal : vertical;
}

export function clampRoamVelocity(velocity: number): number {
  if (!Number.isFinite(velocity)) return 0;
  const clamped = Math.max(
    -ROAM_MAX_COLUMNS_PER_SECOND,
    Math.min(ROAM_MAX_COLUMNS_PER_SECOND, velocity),
  );
  return Math.abs(clamped) < ROAM_STOP_COLUMNS_PER_SECOND ? 0 : clamped;
}

export function releaseColumnVelocity(
  samples: readonly RoamSample[],
  viewportWidth: number,
  now: number,
  windowMs = RELEASE_WINDOW_MS,
): number {
  const recent = samples.filter((sample) => sample.at >= now - windowMs && sample.at <= now);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const elapsedMs = last.at - first.at;
  if (elapsedMs <= 0) return 0;
  const columns = -columnsFromPixels(last.x - first.x, viewportWidth);
  return clampRoamVelocity(columns / (elapsedMs / 1000));
}

export function wheelColumnVelocity(
  previous: number,
  deltaPixels: number,
  elapsedMs: number,
  viewportWidth: number,
): number {
  const columns = columnsFromPixels(deltaPixels, viewportWidth);
  const instant = columns / (Math.max(elapsedMs, 16) / 1000);
  return clampRoamVelocity(previous * 0.5 + instant * 0.5);
}

export function decayRoamVelocity(
  velocity: number,
  dtSeconds: number,
  decaySeconds = ROAM_DECAY_SECONDS,
): RoamStep {
  if (!Number.isFinite(velocity) || Math.abs(velocity) < ROAM_STOP_COLUMNS_PER_SECOND) {
    return { deltaColumns: 0, velocity: 0 };
  }
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return { deltaColumns: 0, velocity };
  }
  const factor = Math.exp(-dtSeconds / decaySeconds);
  const nextVelocity = velocity * factor;
  const deltaColumns = velocity * decaySeconds * (1 - factor);
  if (Math.abs(nextVelocity) < ROAM_STOP_COLUMNS_PER_SECOND) {
    return { deltaColumns, velocity: 0 };
  }
  return { deltaColumns, velocity: nextVelocity };
}
