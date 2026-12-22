import { describe, expect, it } from 'vitest';
import { shouldFocusPlaybackTrack } from './playback-focus.ts';

describe('playback focus synchronization', () => {
  it('focuses a newly loaded track on loading, playing or paused snapshots', () => {
    expect(shouldFocusPlaybackTrack(null, { status: 'loading', trackId: 'a' })).toBe(true);
    expect(shouldFocusPlaybackTrack('a', { status: 'loading', trackId: 'b' })).toBe(true);
    expect(shouldFocusPlaybackTrack('a', { status: 'playing', trackId: 'b' })).toBe(true);
    expect(shouldFocusPlaybackTrack('a', { status: 'paused', trackId: 'b' })).toBe(true);
  });

  it('does not pull focus back for same-track progress, pause or resume snapshots', () => {
    expect(shouldFocusPlaybackTrack('a', { status: 'playing', trackId: 'a' })).toBe(false);
    expect(shouldFocusPlaybackTrack('a', { status: 'paused', trackId: 'a' })).toBe(false);
  });

  it('focuses the track again when a retry emits a new loading snapshot', () => {
    expect(shouldFocusPlaybackTrack('a', { status: 'loading', trackId: 'a' })).toBe(true);
  });

  it('ignores idle, failed and trackless snapshots', () => {
    expect(shouldFocusPlaybackTrack('a', { status: 'idle', trackId: null })).toBe(false);
    expect(shouldFocusPlaybackTrack(null, { status: 'failed', trackId: 'a' })).toBe(false);
    expect(shouldFocusPlaybackTrack('a', { status: 'failed', trackId: 'a' })).toBe(false);
  });
});
