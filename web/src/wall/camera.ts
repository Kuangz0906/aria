const DEG_TO_RAD = Math.PI / 180;

export const YAW_DEGREES = 12;
export const PITCH_DEGREES = 5;
export const SMOOTH_TAU_MS = 120;
export const INTENSITY_LEVELS = [0, 0.5, 1, 1.6] as const;

export type ParallaxIntensity = (typeof INTENSITY_LEVELS)[number];

export interface ParallaxOffset {
  x: number;
  y: number;
}

export interface CameraAngles {
  yaw: number;
  pitch: number;
}

export function parallaxAngles(offset: ParallaxOffset, intensity: number): CameraAngles {
  return {
    yaw: offset.x * YAW_DEGREES * intensity * DEG_TO_RAD,
    pitch: offset.y * PITCH_DEGREES * intensity * DEG_TO_RAD,
  };
}

export function exponentialSmooth(
  current: number,
  target: number,
  deltaMs: number,
  tauMs: number = SMOOTH_TAU_MS,
): number {
  if (deltaMs <= 0) return current;
  if (tauMs <= 0) return target;
  const alpha = 1 - Math.exp(-deltaMs / tauMs);
  return current + (target - current) * alpha;
}

export function smoothAngles(
  current: CameraAngles,
  target: CameraAngles,
  deltaMs: number,
  tauMs: number = SMOOTH_TAU_MS,
): CameraAngles {
  return {
    yaw: exponentialSmooth(current.yaw, target.yaw, deltaMs, tauMs),
    pitch: exponentialSmooth(current.pitch, target.pitch, deltaMs, tauMs),
  };
}

export function settlingTimeMs(tauMs: number = SMOOTH_TAU_MS, tolerance = 0.01): number {
  return -tauMs * Math.log(tolerance);
}
