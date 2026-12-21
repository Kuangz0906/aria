import { beforeEach, describe, expect, it } from 'vitest';
import { INTENSITY_LEVELS } from '../wall/camera.ts';
import {
  DEFAULT_PARALLAX_INTENSITY,
  isParallaxIntensity,
  useSettingsStore,
} from './settings.ts';

describe('isParallaxIntensity', () => {
  it('accepts all four levels and rejects everything else', () => {
    for (const level of INTENSITY_LEVELS) expect(isParallaxIntensity(level)).toBe(true);
    for (const value of [-1, 0.2, 2, '1', null, undefined]) {
      expect(isParallaxIntensity(value)).toBe(false);
    }
  });
});

describe('settings store', () => {
  beforeEach(() => {
    useSettingsStore.setState({ parallaxIntensity: DEFAULT_PARALLAX_INTENSITY });
  });

  it('defaults to full intensity', () => {
    expect(useSettingsStore.getState().parallaxIntensity).toBe(1);
  });

  it('stores each of the four levels', () => {
    for (const level of INTENSITY_LEVELS) {
      useSettingsStore.getState().setParallaxIntensity(level);
      expect(useSettingsStore.getState().parallaxIntensity).toBe(level);
    }
  });
});
