import { describe, expect, it } from 'vitest';
import type { WallTrack } from './layout.ts';
import { computeWallLayout } from './layout.ts';

function tracks(count: number): WallTrack[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `qq:${index}`,
    title: `song-${index}`,
    artist: `artist-${index % 7}`,
    platform: 'qq' as const,
    coverUrl: `https://example.com/${index}.jpg`,
    playable: true,
  }));
}

describe('computeWallLayout', () => {
  it('uses five rows and one column per ceil(tracks / rows)', () => {
    const layout = computeWallLayout(tracks(2000));
    expect(layout.rows).toBe(5);
    expect(layout.columns).toBe(400);
    expect(layout.poses).toHaveLength(2000);
    expect(layout.poses.every((pose) => !pose.fill)).toBe(true);
  });

  it('fills the remaining slots with decorative cards when tracks do not fill a ring', () => {
    const layout = computeWallLayout(tracks(7));
    expect(layout.columns).toBe(2);
    expect(layout.poses).toHaveLength(10);
    expect(layout.poses.filter((pose) => pose.fill)).toHaveLength(3);
    expect(layout.poses.filter((pose) => !pose.fill).map((pose) => pose.track?.id)).toEqual(
      tracks(7).map((track) => track.id),
    );
  });

  it('keeps adjacent cards one pitch apart around the ring', () => {
    const layout = computeWallLayout(tracks(2000));
    const first = layout.poses[0];
    const second = layout.poses[layout.rows];
    const chord = Math.hypot(second.x - first.x, second.z - first.z);
    expect(chord).toBeCloseTo(2 * layout.radius * Math.sin(layout.angularStep / 2), 10);
    expect(layout.radius * layout.angularStep).toBeCloseTo(layout.cardWidth + layout.gap, 6);
    expect(layout.gap).toBe(0);
    expect(layout.rowGap).toBe(0);
  });

  it('closes the ring after columns angular steps', () => {
    const layout = computeWallLayout(tracks(37));
    const first = layout.poses[0];
    const wrappedAngle = layout.columns * layout.angularStep;
    expect(wrappedAngle).toBeCloseTo(2 * Math.PI, 10);
    expect(layout.radius * Math.sin(wrappedAngle)).toBeCloseTo(first.x, 10);
    expect(-layout.radius * Math.cos(wrappedAngle)).toBeCloseTo(first.z, 10);
  });

  it('faces every card inward toward the observer at the centre', () => {
    const layout = computeWallLayout(tracks(2000));
    for (const pose of layout.poses) {
      const normalX = Math.sin(pose.rotationY);
      const normalZ = Math.cos(pose.rotationY);
      const inwardX = -Math.sin(pose.angle);
      const inwardZ = Math.cos(pose.angle);
      expect(normalX * inwardX + normalZ * inwardZ).toBeCloseTo(1, 10);
    }
  });

  it('stacks rows with uniform vertical spacing', () => {
    const layout = computeWallLayout(tracks(2000), { rows: 5, cardHeight: 1, rowGap: 0.2 });
    const column = layout.poses.slice(0, layout.rows);
    expect(column.map((pose) => pose.y)).toEqual([-2.4, -1.2, 0, 1.2, 2.4]);
  });

  it('keeps an empty library as one closed column of decorative cards', () => {
    const layout = computeWallLayout([]);
    expect(layout.columns).toBe(1);
    expect(layout.poses).toHaveLength(layout.rows);
    expect(layout.poses.every((pose) => pose.fill && pose.track === null)).toBe(true);
  });

  it('honours a minimum column count for an empty decorative ring', () => {
    const layout = computeWallLayout([], { minimumColumns: 24 });
    expect(layout.columns).toBe(24);
    expect(layout.poses).toHaveLength(120);
    expect(layout.poses.every((pose) => pose.fill && pose.track === null)).toBe(true);
  });

  it('uses the minimum column count without shrinking larger layouts', () => {
    const layout = computeWallLayout(tracks(121), { minimumColumns: 24 });
    expect(layout.columns).toBe(25);
    expect(layout.poses).toHaveLength(125);
    expect(layout.poses.filter((pose) => pose.fill)).toHaveLength(4);
  });

  it('honours an explicit ten-row wall for the full-viewport scene', () => {
    const layout = computeWallLayout(tracks(2000), { rows: 10, minimumColumns: 24 });
    expect(layout.rows).toBe(10);
    expect(layout.columns).toBe(200);
    expect(layout.poses).toHaveLength(2000);
    expect(layout.poses.every((pose) => pose.row >= 0 && pose.row < 10)).toBe(true);
  });
});
