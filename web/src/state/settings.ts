import { create } from 'zustand';
import { INTENSITY_LEVELS } from '../wall/camera.ts';
import type { ParallaxIntensity } from '../wall/camera.ts';

export const DEFAULT_PARALLAX_INTENSITY: ParallaxIntensity = 1;

export function isParallaxIntensity(value: unknown): value is ParallaxIntensity {
  return typeof value === 'number' && (INTENSITY_LEVELS as readonly number[]).includes(value);
}

export interface SettingsState {
  parallaxIntensity: ParallaxIntensity;
  setParallaxIntensity: (intensity: ParallaxIntensity) => void;
}

export const useSettingsStore = create<SettingsState>()((set) => ({
  parallaxIntensity: DEFAULT_PARALLAX_INTENSITY,
  setParallaxIntensity: (intensity) => set({ parallaxIntensity: intensity }),
}));
