import { describe, expect, it } from 'vitest';
import {
  brightnessForDistance,
  DEFAULT_FADE_DISTANCE,
  FOCUS_ADVANCE,
  FOCUS_SCALE,
  focusAngleOf,
  FULL_BRIGHTNESS,
  MIN_BRIGHTNESS,
} from './focus.ts';
import type { WallPose } from './layout.ts';

function pose(angle: number): WallPose {
  return {
    index: 0,
    row: 2,
    col: 0,
    angle,
    x: 0,
    y: 0,
    z: -1,
    rotationY: -angle,
    fill: false,
    track: null,
  };
}

describe('brightnessForDistance', () => {
  it('is full brightness at the focus', () => {
    expect(brightnessForDistance(0)).toBe(FULL_BRIGHTNESS);
  });

  it('interpolates halfway through the fade range', () => {
    expect(brightnessForDistance(DEFAULT_FADE_DISTANCE / 2)).toBeCloseTo(0.7, 10);
  });

  it('reaches minimum brightness at fadeDistance', () => {
    expect(brightnessForDistance(DEFAULT_FADE_DISTANCE)).toBeCloseTo(MIN_BRIGHTNESS, 10);
  });

  it('clamps beyond fadeDistance', () => {
    expect(brightnessForDistance(DEFAULT_FADE_DISTANCE * 3)).toBe(MIN_BRIGHTNESS);
  });

  it('treats negative distance as zero', () => {
    expect(brightnessForDistance(-1)).toBe(FULL_BRIGHTNESS);
  });

  it('honours a custom config and clamps to its bounds', () => {
    const config = { fadeDistance: 1, minBrightness: 0.2 };
    expect(brightnessForDistance(0.5, config)).toBeCloseTo(0.6, 10);
    expect(brightnessForDistance(2, config)).toBe(0.2);
    expect(brightnessForDistance(-2, config)).toBe(FULL_BRIGHTNESS);
  });
});

describe('focus pose', () => {
  it('reads the angle used to centre the wall', () => {
    expect(focusAngleOf(pose(0.75))).toBe(0.75);
  });

  it('exposes the focus transform constants', () => {
    expect(FOCUS_SCALE).toBe(1.8);
    expect(FOCUS_ADVANCE).toBeGreaterThan(0);
  });
});
