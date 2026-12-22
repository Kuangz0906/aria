import { describe, expect, it } from 'vitest';
import {
  cyclePlaybackMode,
  nextPlaybackIndex,
  previousPlaybackIndex,
} from './mode.ts';

describe('playback modes', () => {
  it('cycles list loop, single loop and shuffle in the visible button order', () => {
    expect(cyclePlaybackMode('list')).toBe('one');
    expect(cyclePlaybackMode('one')).toBe('shuffle');
    expect(cyclePlaybackMode('shuffle')).toBe('list');
  });

  it('wraps list playback in both directions', () => {
    expect(nextPlaybackIndex(3, 4, 'list', 'ended')).toBe(0);
    expect(nextPlaybackIndex(3, 4, 'list', 'manual')).toBe(0);
    expect(previousPlaybackIndex(0, 4)).toBe(3);
    expect(previousPlaybackIndex(2, 4)).toBe(1);
  });

  it('repeats only on natural end in single-loop mode', () => {
    expect(nextPlaybackIndex(2, 4, 'one', 'ended')).toBe(2);
    expect(nextPlaybackIndex(2, 4, 'one', 'manual')).toBe(3);
  });

  it('shuffle never chooses the current track when another track exists', () => {
    for (const index of [0, 1, 2, 3]) {
      for (const sample of [0, 0.24, 0.5, 0.74, 0.999]) {
        const next = nextPlaybackIndex(index, 4, 'shuffle', 'ended', () => sample);
        expect(next).toBeGreaterThanOrEqual(0);
        expect(next).toBeLessThan(4);
        expect(next).not.toBe(index);
      }
    }
    expect(nextPlaybackIndex(0, 1, 'shuffle', 'ended', () => 0.5)).toBe(0);
  });
});
