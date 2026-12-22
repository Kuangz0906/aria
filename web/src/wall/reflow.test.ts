import { describe, expect, it } from 'vitest';
import type { WallPose, WallTrack } from './layout.ts';
import {
  REFLOW_ENTRY_SCALE,
  WALL_REFLOW_MS,
  buildReflowStarts,
  cloneWallPose,
  entryReflowStart,
  interpolateReflowPose,
  reflowProgress,
  reflowScaleAt,
} from './reflow.ts';

function track(id: string): WallTrack {
  return {
    id,
    title: id,
    artist: 'artist',
    platform: 'qq',
    coverUrl: '',
    playable: true,
    playlistIds: [],
    playlistOrders: {},
  };
}

function pose(index: number, id: string | null, overrides: Partial<WallPose> = {}): WallPose {
  const angle = index * 0.5;
  return {
    index,
    row: index % 5,
    col: Math.floor(index / 5),
    angle,
    x: Math.sin(angle) * 10,
    y: (index % 5) - 2,
    z: -Math.cos(angle) * 10,
    rotationY: -angle,
    fill: id === null,
    track: id === null ? null : track(id),
    ...overrides,
  };
}

describe('wall reflow helpers', () => {
  it('uses a 720 ms eased duration that reaches exact endpoints', () => {
    expect(WALL_REFLOW_MS).toBeGreaterThanOrEqual(720);
    expect(WALL_REFLOW_MS).toBeLessThanOrEqual(760);
    expect(reflowProgress(0)).toBe(0);
    expect(reflowProgress(360)).toBeCloseTo(0.875);
    expect(reflowProgress(720)).toBe(1);
    expect(reflowProgress(2000)).toBe(1);
    expect(reflowProgress(-10)).toBe(0);
    expect(reflowProgress(100, 0)).toBe(1);
  });

  it('starts retained tracks from their previous pose and added tracks nearby', () => {
    const previous = [pose(0, 'a'), pose(1, 'b')];
    const removed = pose(2, 'gone');
    const next = [
      pose(0, 'b', { x: 4, y: 1, z: -7, angle: 1, rotationY: -1 }),
      pose(1, 'c', { x: 5, y: 1, z: -8, angle: 1.2, rotationY: -1.2 }),
      pose(2, null),
    ];
    const starts = buildReflowStarts([...previous, removed], next, new Float32Array([0.7, 1, 0.9]));

    expect(starts.poses).toHaveLength(next.length);
    expect(starts.poses[0]).toEqual(previous[1]);
    expect(starts.scales[0]).toBe(1);
    const inset = (Math.hypot(5, -8) - 0.28) / Math.hypot(5, -8);
    expect(starts.poses[1].x).toBeCloseTo(5 * inset);
    expect(starts.poses[1].y).toBeCloseTo(1 - 0.18);
    expect(starts.poses[1].z).toBeCloseTo(-8 * inset);
    expect(starts.scales[1]).toBeCloseTo(REFLOW_ENTRY_SCALE);
    expect(starts.scales[2]).toBeCloseTo(REFLOW_ENTRY_SCALE);
  });

  it('copies an entry pose without mutating the target', () => {
    const target = pose(0, 'target', { x: 10, y: 2, z: -10, angle: 1, rotationY: -1 });
    const before = cloneWallPose(target);
    const entry = entryReflowStart(target);

    expect(target).toEqual(before);
    expect(entry.pose).not.toBe(target);
    expect(entry.pose.angle).toBe(1);
    expect(entry.pose.rotationY).toBe(-1);
    expect(entry.scale).toBe(REFLOW_ENTRY_SCALE);
  });

  it('interpolates motion across the shortest angular arc and writes into a reusable pose', () => {
    const start = pose(0, 'a', {
      x: 2,
      y: 1,
      z: -4,
      angle: Math.PI - 0.2,
      rotationY: -(Math.PI - 0.2),
    });
    const target = pose(1, 'b', {
      x: 6,
      y: -1,
      z: -8,
      angle: -Math.PI + 0.2,
      rotationY: Math.PI - 0.2,
    });
    const out = cloneWallPose(target);

    interpolateReflowPose(start, target, 0.5, out);

    expect(out.index).toBe(1);
    expect(out.x).toBe(4);
    expect(out.y).toBe(0);
    expect(out.z).toBe(-6);
    expect(out.angle).toBeCloseTo(Math.PI);
    expect(out.rotationY).toBeCloseTo(-Math.PI);
    expect(out.track?.id).toBe('b');
    expect(start.x).toBe(2);
    expect(target.x).toBe(6);
  });

  it('grows added scales to their final value', () => {
    expect(reflowScaleAt(0.5, 0)).toBe(0.5);
    expect(reflowScaleAt(0.5, 0.5)).toBe(0.75);
    expect(reflowScaleAt(0.5, 1)).toBe(1);
    expect(reflowScaleAt(0.5, 2)).toBe(1);
  });
});
