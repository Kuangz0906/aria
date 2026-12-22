import { describe, expect, it } from 'vitest';
import { computeWallLayout } from './layout.ts';
import type { WallTrack } from './layout.ts';
import { pickInstance } from './pick.ts';

function track(index: number): WallTrack {
  return {
    id: `qq:${index}`,
    title: `song-${index}`,
    artist: 'artist',
    platform: 'qq',
    coverUrl: `https://example.com/${index}.jpg`,
    playable: index !== 0,
    playlistIds: ['qq:pl-test'],
    playlistOrders: { 'qq:pl-test': index },
  };
}

describe('pickInstance', () => {
  const layout = computeWallLayout([track(0), track(1), track(2)], { rows: 2 });

  it('returns the track and pose for an instance that holds a track', () => {
    const picked = pickInstance(layout, 1);
    expect(picked).toEqual({ kind: 'track', index: 1, track: track(1) });
  });

  it('returns fill for decorative cards', () => {
    expect(layout.poses[3]?.fill).toBe(true);
    expect(pickInstance(layout, 3)).toEqual({ kind: 'fill' });
  });

  it('returns missing for out-of-range or non-integer instance ids', () => {
    expect(pickInstance(layout, null)).toEqual({ kind: 'missing' });
    expect(pickInstance(layout, undefined)).toEqual({ kind: 'missing' });
    expect(pickInstance(layout, -1)).toEqual({ kind: 'missing' });
    expect(pickInstance(layout, layout.poses.length)).toEqual({ kind: 'missing' });
    expect(pickInstance(layout, 1.5)).toEqual({ kind: 'missing' });
    expect(pickInstance(layout, Number.NaN)).toEqual({ kind: 'missing' });
  });
});
