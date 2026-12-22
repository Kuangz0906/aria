import { describe, expect, it } from 'vitest';
import type { WallPose } from './layout.ts';
import { angularDistance, planCoverLoads, viewAngleFromRotation, wrapAngle } from './load-queue.ts';

function pose(index: number, angle: number, overrides: Partial<WallPose> = {}): WallPose {
  return {
    index,
    row: 0,
    col: index,
    angle,
    x: 0,
    y: 0,
    z: 0,
    rotationY: 0,
    fill: false,
    track: {
      id: `t${index}`,
      title: `song${index}`,
      artist: 'artist',
      platform: 'qq',
      coverUrl: `https://example.com/${index}.jpg`,
      playable: true,
      playlistIds: ['qq:pl-test'],
      playlistOrders: { 'qq:pl-test': index },
    },
    ...overrides,
  };
}

function withCover(index: number, angle: number, coverUrl: string): WallPose {
  const base = pose(index, angle);
  return {
    ...base,
    track: base.track === null ? null : { ...base.track, coverUrl },
  };
}

describe('wrapAngle', () => {
  it('normalises angles into [-π, π)', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI)).toBeCloseTo(-Math.PI, 10);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(-Math.PI, 10);
    expect(wrapAngle(2 * Math.PI)).toBeCloseTo(0, 10);
  });

  it('wraps values crossing zero and 2π', () => {
    expect(wrapAngle(2 * Math.PI + 0.1)).toBeCloseTo(0.1, 10);
    expect(wrapAngle(-2 * Math.PI - 0.1)).toBeCloseTo(-0.1, 10);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(-Math.PI, 10);
  });
});

describe('angularDistance', () => {
  it('measures the shorter arc across the 0/2π seam', () => {
    expect(angularDistance(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(0.2, 10);
    expect(angularDistance(0, Math.PI)).toBeCloseTo(Math.PI, 10);
    expect(angularDistance(1, 1)).toBe(0);
  });
});

describe('viewAngleFromRotation', () => {
  it('keeps the centred card at the group rotation angle, not its negation', () => {
    const rotation = Math.PI / 2;
    const centre = pose(1, rotation);
    const behind = pose(2, -rotation);
    const result = planCoverLoads({
      poses: [behind, centre],
      viewAngle: viewAngleFromRotation(rotation),
      loaded: new Set(),
      failed: new Set(),
      limit: 1,
    });
    expect(result[0]?.index).toBe(1);
  });
});

describe('planCoverLoads', () => {
  const base = {
    viewAngle: 0,
    loaded: new Set<number>(),
    failed: new Set<number>(),
    limit: 10,
  };

  it('sorts by distance to the view angle and breaks ties by index', () => {
    const result = planCoverLoads({
      ...base,
      poses: [pose(0, 1.2), pose(1, -0.4), pose(2, 0.4), pose(3, -1.2)],
    });
    expect(result.map((request) => request.index)).toEqual([1, 2, 0, 3]);
    expect(result.map((request) => request.distance)).toEqual([0.4, 0.4, 1.2, 1.2]);
  });

  it('ties resolve to the lower index', () => {
    const result = planCoverLoads({
      ...base,
      poses: [pose(5, 0.3), pose(2, -0.3), pose(9, 0.3)],
    });
    expect(result.map((request) => request.index)).toEqual([2, 5, 9]);
  });

  it('skips fill, null tracks, loaded, failed and empty cover urls', () => {
    const result = planCoverLoads({
      ...base,
      poses: [
        pose(0, 0, { fill: true }),
        pose(1, 0, { track: null }),
        withCover(2, 0, ''),
        pose(3, 0),
        pose(4, 0),
      ],
      loaded: new Set([3]),
      failed: new Set([4]),
    });
    expect(result).toEqual([]);
  });

  it('respects the limit', () => {
    const result = planCoverLoads({
      ...base,
      poses: [pose(0, 0.9), pose(1, 0.2), pose(2, 0.5)],
      limit: 2,
    });
    expect(result.map((request) => request.index)).toEqual([1, 2]);
  });

  it('returns nothing for a non-positive limit', () => {
    const result = planCoverLoads({ ...base, poses: [pose(0, 0)], limit: 0 });
    expect(result).toEqual([]);
  });

  it('assigns large to near poses and small to far poses', () => {
    const result = planCoverLoads({
      ...base,
      poses: [pose(0, 0.1), pose(1, 0.8)],
    });
    expect(result[0]?.tier).toBe('large');
    expect(result[1]?.tier).toBe('small');
  });

  it('honours a custom near-tier threshold', () => {
    const poses = [pose(0, 0.4), pose(1, 0.6)];
    const narrow = planCoverLoads({ ...base, poses, nearTierThreshold: 0.5 });
    const wide = planCoverLoads({ ...base, poses, nearTierThreshold: 0.7 });
    expect(narrow[0]?.tier).toBe('large');
    expect(narrow[1]?.tier).toBe('small');
    expect(wide.every((request) => request.tier === 'large')).toBe(true);
  });

  it('can force one tier for a dedicated loading pass', () => {
    const poses = [pose(0, 0.1), pose(1, 0.8)];
    const small = planCoverLoads({ ...base, poses, tierOverride: 'small' });
    const large = planCoverLoads({ ...base, poses, tierOverride: 'large' });
    expect(small.every((request) => request.tier === 'small')).toBe(true);
    expect(large.every((request) => request.tier === 'large')).toBe(true);
  });

  it('drops poses beyond maxDistance', () => {
    const result = planCoverLoads({
      ...base,
      poses: [pose(0, 0.1), pose(1, 0.5), pose(2, Math.PI - 0.1)],
      maxDistance: 0.4,
    });
    expect(result.map((request) => request.index)).toEqual([0]);
  });
});
