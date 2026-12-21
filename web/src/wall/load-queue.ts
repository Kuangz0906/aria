import type { WallPose } from './layout.ts';

export type CoverTier = 'small' | 'large';

export interface CoverRequest {
  index: number;
  coverUrl: string;
  angle: number;
  distance: number;
  tier: CoverTier;
}

export interface QueueInput {
  poses: readonly WallPose[];
  viewAngle: number;
  loaded: ReadonlySet<number>;
  failed: ReadonlySet<number>;
  limit: number;
  nearTierThreshold?: number;
}

const DEFAULT_NEAR_TIER_THRESHOLD = 0.5;

export function wrapAngle(radians: number): number {
  const twoPi = Math.PI * 2;
  const wrapped = radians % twoPi;
  if (wrapped >= Math.PI) return wrapped - twoPi;
  if (wrapped < -Math.PI) return wrapped + twoPi;
  return wrapped;
}

export function angularDistance(a: number, b: number): number {
  return Math.abs(wrapAngle(a - b));
}

// The camera is fixed at angle 0. A card authored at angle α lands at α − θ
// once the wall group rotates by θ radians, so the card centred in view is α = θ.
export function viewAngleFromRotation(groupRotationY: number): number {
  return wrapAngle(groupRotationY);
}

export function planCoverLoads(input: QueueInput): CoverRequest[] {
  const threshold = input.nearTierThreshold ?? DEFAULT_NEAR_TIER_THRESHOLD;
  const candidates: CoverRequest[] = [];

  for (const pose of input.poses) {
    if (pose.fill) continue;
    if (pose.track === null) continue;
    if (input.loaded.has(pose.index)) continue;
    if (input.failed.has(pose.index)) continue;
    const coverUrl = pose.track.coverUrl;
    if (coverUrl === '') continue;
    const distance = angularDistance(pose.angle, input.viewAngle);
    candidates.push({
      index: pose.index,
      coverUrl,
      angle: pose.angle,
      distance,
      tier: distance < threshold ? 'large' : 'small',
    });
  }

  candidates.sort((a, b) => a.distance - b.distance || a.index - b.index);
  if (input.limit <= 0) return [];
  return candidates.slice(0, input.limit);
}
