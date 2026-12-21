import type { WallLayout, WallTrack } from './layout.ts';

export type WallPick =
  | { kind: 'track'; index: number; track: WallTrack }
  | { kind: 'fill' }
  | { kind: 'missing' };

export function pickInstance(layout: WallLayout, instanceId: number | null | undefined): WallPick {
  if (typeof instanceId !== 'number' || !Number.isInteger(instanceId)) return { kind: 'missing' };
  if (instanceId < 0 || instanceId >= layout.poses.length) return { kind: 'missing' };
  const pose = layout.poses[instanceId];
  if (pose === undefined) return { kind: 'missing' };
  if (pose.fill || pose.track === null) return { kind: 'fill' };
  return { kind: 'track', index: pose.index, track: pose.track };
}
