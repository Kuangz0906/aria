export const DRAG_THRESHOLD_PX = 5;
export const ROAM_COLUMNS_PER_VIEWPORT = 6;
export const ROAM_STOP_COLUMNS_PER_SECOND = 0.08;
export const ROAM_MAX_COLUMNS_PER_SECOND = 16;
export const ROAM_SPRING_OMEGA = 7.5;
export const ROAM_SPRING_STOP_COLUMNS = 0.004;
export const ROAM_SPRING_STOP_COLUMNS_PER_SECOND = 0.05;
export const ROAM_FOCUS_START_COLUMNS = 0.55;
export const ROAM_FOCUS_START_COLUMNS_PER_SECOND = 0.9;
export const ROAM_FOCUS_RAMP_MS = 280;
export const WHEEL_LINE_PX = 16;
export const WHEEL_PAGE_PX = 800;
export const RELEASE_WINDOW_MS = 90;

export interface RoamSample {
  x: number;
  at: number;
}

export interface RoamSpringStep {
  deltaColumns: number;
  velocity: number;
  settled: boolean;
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
  const origin = recent[0].at;
  let count = 0;
  let sumT = 0;
  let sumX = 0;
  let sumTT = 0;
  let sumTX = 0;
  for (const sample of recent) {
    if (!Number.isFinite(sample.x) || !Number.isFinite(sample.at)) continue;
    const t = sample.at - origin;
    count += 1;
    sumT += t;
    sumX += sample.x;
    sumTT += t * t;
    sumTX += t * sample.x;
  }
  if (count < 2) return 0;
  const denominator = count * sumTT - sumT * sumT;
  if (denominator <= 0) return 0;
  const pixelsPerMs = (count * sumTX - sumT * sumX) / denominator;
  const columnsPerSecond = -columnsFromPixels(pixelsPerMs * 1000, viewportWidth);
  return clampRoamVelocity(columnsPerSecond);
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

export function predictedRoamColumns(
  positionColumns: number,
  velocity: number,
  omega = ROAM_SPRING_OMEGA,
): number {
  if (!Number.isFinite(positionColumns)) return 0;
  if (!Number.isFinite(velocity) || velocity === 0) return positionColumns;
  if (!Number.isFinite(omega) || omega <= 0) return positionColumns;
  return positionColumns + velocity / omega;
}

export function stepRoamSpring(
  offsetColumns: number,
  velocity: number,
  dtSeconds: number,
  omega = ROAM_SPRING_OMEGA,
): RoamSpringStep {
  const offset = Number.isFinite(offsetColumns) ? offsetColumns : 0;
  const initialVelocity = Number.isFinite(velocity) ? velocity : 0;
  const toTarget = offset === 0 ? 0 : -offset;
  if (!Number.isFinite(omega) || omega <= 0) {
    return { deltaColumns: toTarget, velocity: 0, settled: true };
  }
  if (
    Math.abs(offset) <= ROAM_SPRING_STOP_COLUMNS &&
    Math.abs(initialVelocity) <= ROAM_SPRING_STOP_COLUMNS_PER_SECOND
  ) {
    return { deltaColumns: toTarget, velocity: 0, settled: true };
  }
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return { deltaColumns: 0, velocity: initialVelocity, settled: false };
  }
  const decay = Math.exp(-omega * dtSeconds);
  if (!Number.isFinite(decay) || decay === 0) {
    return { deltaColumns: toTarget, velocity: 0, settled: true };
  }
  const slope = initialVelocity + omega * offset;
  const nextOffset = (offset + slope * dtSeconds) * decay;
  const nextVelocity = (initialVelocity - omega * slope * dtSeconds) * decay;
  if (
    Math.abs(nextOffset) <= ROAM_SPRING_STOP_COLUMNS &&
    Math.abs(nextVelocity) <= ROAM_SPRING_STOP_COLUMNS_PER_SECOND
  ) {
    return { deltaColumns: toTarget, velocity: 0, settled: true };
  }
  const deltaColumns = nextOffset - offset;
  return {
    deltaColumns: deltaColumns === 0 ? 0 : deltaColumns,
    velocity: nextVelocity,
    settled: false,
  };
}

export function roamFocusWeight(
  elapsedMs: number,
  durationMs = ROAM_FOCUS_RAMP_MS,
): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 1;
  const amount = Math.min(1, elapsedMs / durationMs);
  return amount * amount * (3 - 2 * amount);
}
