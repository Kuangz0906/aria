import type { WallPose } from './layout.ts';

export const FOCUS_SCALE = 1.8;
export const FOCUS_ADVANCE = 1.2;
export const FULL_BRIGHTNESS = 1;
export const MIN_BRIGHTNESS = 0.4;
export const DEFAULT_FADE_DISTANCE = Math.PI / 3;

export interface FocusConfig {
  fadeDistance?: number;
  minBrightness?: number;
}

export function brightnessForDistance(distance: number, config: FocusConfig = {}): number {
  const fadeDistance = config.fadeDistance ?? DEFAULT_FADE_DISTANCE;
  const minBrightness = config.minBrightness ?? MIN_BRIGHTNESS;
  const ratio = Math.max(0, distance) / fadeDistance;
  const value = FULL_BRIGHTNESS - ratio * (FULL_BRIGHTNESS - minBrightness);
  return Math.min(FULL_BRIGHTNESS, Math.max(minBrightness, value));
}

export function focusAngleOf(pose: WallPose): number {
  return pose.angle;
}
