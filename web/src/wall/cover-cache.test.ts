import { describe, expect, it } from 'vitest';
import type { WallPose } from './layout.ts';
import {
  DecodedCoverCache,
  coverCacheKey,
  planCoverCacheRestores,
  viewAngleForCoverCache,
} from './cover-cache.ts';

function pose(
  index: number,
  angle: number,
  options: {
    trackId?: string;
    coverUrl?: string;
    fill?: boolean;
    nullTrack?: boolean;
  } = {},
): WallPose {
  const track = {
    id: options.trackId ?? `track-${index}`,
    title: `Song ${index}`,
    artist: 'Artist',
    platform: 'qq' as const,
    coverUrl: options.coverUrl ?? `https://example.com/${index}.jpg`,
    playable: true,
    playlistIds: [],
    playlistOrders: {},
  };
  return {
    index,
    row: 0,
    col: index,
    angle,
    x: 0,
    y: 0,
    z: 0,
    rotationY: -angle,
    fill: options.fill === true,
    track: options.nullTrack === true ? null : track,
  };
}

describe('coverCacheKey', () => {
  it('cannot collide across different track-id and cover-url boundaries', () => {
    expect(coverCacheKey('a', 'bc')).not.toBe(coverCacheKey('ab', 'c'));
  });

  it('changes when either the track identity or cover URL changes', () => {
    const original = coverCacheKey('qq:1', 'https://example.com/old.jpg');
    expect(coverCacheKey('qq:1', 'https://example.com/new.jpg')).not.toBe(original);
    expect(coverCacheKey('qq:2', 'https://example.com/old.jpg')).not.toBe(original);
  });
});

describe('DecodedCoverCache', () => {
  it('evicts the least recently used entry at capacity', () => {
    const cache = new DecodedCoverCache<string>(2);
    cache.set('a', 'A');
    cache.set('b', 'B');
    expect(cache.get('a')).toBe('A');
    cache.set('c', 'C');

    expect(cache.peek('a')).toBe('A');
    expect(cache.peek('b')).toBeUndefined();
    expect(cache.peek('c')).toBe('C');
    expect(cache.size).toBe(2);
  });

  it('updates an existing key without consuming another slot', () => {
    const cache = new DecodedCoverCache<string>(2);
    cache.set('a', 'A1');
    cache.set('b', 'B');
    cache.set('a', 'A2');

    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBe('A2');
    expect(cache.get('b')).toBe('B');
  });

  it('treats zero capacity as disabled', () => {
    const cache = new DecodedCoverCache<string>(0);
    cache.set('a', 'A');
    expect(cache.size).toBe(0);
    expect(cache.get('a')).toBeUndefined();
  });
});

describe('planCoverCacheRestores', () => {
  it('keeps only cached, playable layout poses inside the active window', () => {
    const poses = [
      pose(0, 0.05),
      pose(1, -0.2),
      pose(2, 1.2),
      pose(3, 0.1, { fill: true }),
      pose(4, 0.1, { nullTrack: true }),
    ];
    const cached = new Set([
      coverCacheKey('track-0', 'https://example.com/0.jpg'),
      coverCacheKey('track-1', 'https://example.com/1.jpg'),
      coverCacheKey('track-2', 'https://example.com/2.jpg'),
      coverCacheKey('track-3', 'https://example.com/3.jpg'),
      coverCacheKey('track-4', 'https://example.com/4.jpg'),
    ]);

    expect(
      planCoverCacheRestores({
        poses,
        viewAngle: 0,
        maxDistance: 0.5,
        has: (key) => cached.has(key),
      }),
    ).toEqual([0, 1]);
  });

  it('does not restore a retained track whose cover URL changed', () => {
    const poses = [pose(0, 0, { trackId: 'same-track', coverUrl: 'https://example.com/new.jpg' })];
    const cached = new Set([
      coverCacheKey('same-track', 'https://example.com/old.jpg'),
    ]);

    expect(
      planCoverCacheRestores({
        poses,
        viewAngle: 0,
        maxDistance: 1,
        has: (key) => cached.has(key),
      }),
    ).toEqual([]);
  });

  it('orders restores by angular distance and then layout index', () => {
    const poses = [pose(0, 0.3), pose(1, -0.1), pose(2, 0.1)];
    const cached = new Set(poses.map((item) => coverCacheKey(item.track!.id, item.track!.coverUrl)));

    expect(
      planCoverCacheRestores({
        poses,
        viewAngle: 0,
        maxDistance: 1,
        has: (key) => cached.has(key),
      }),
    ).toEqual([1, 2, 0]);
  });
});

describe('viewAngleForCoverCache', () => {
  it('uses the same centred-pose convention as the loading queue', () => {
    const rotation = Math.PI / 3;
    expect(viewAngleForCoverCache(rotation)).toBeCloseTo(rotation, 12);
  });
});
