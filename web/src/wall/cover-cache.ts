import type { WallPose } from './layout.ts';
import { angularDistance, viewAngleFromRotation } from './load-queue.ts';

export interface CoverCachePlanInput {
  poses: readonly WallPose[];
  viewAngle: number;
  maxDistance: number;
  has: (key: string) => boolean;
}

export function coverCacheKey(trackId: string, coverUrl: string): string {
  return `${trackId.length}:${trackId}${coverUrl}`;
}

export class DecodedCoverCache<T> {
  readonly #entries = new Map<string, T>();
  readonly #capacity: number;

  constructor(capacity: number) {
    this.#capacity = Math.max(0, Math.floor(capacity));
  }

  get size(): number {
    return this.#entries.size;
  }

  get(key: string): T | undefined {
    const value = this.#entries.get(key);
    if (value === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  peek(key: string): T | undefined {
    return this.#entries.get(key);
  }

  set(key: string, value: T): void {
    if (this.#capacity === 0) return;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    while (this.#entries.size > this.#capacity) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
  }

  clear(): void {
    this.#entries.clear();
  }
}

export function planCoverCacheRestores(input: CoverCachePlanInput): number[] {
  const candidates: { index: number; distance: number }[] = [];
  for (const pose of input.poses) {
    if (pose.fill || pose.track === null) continue;
    const distance = angularDistance(pose.angle, input.viewAngle);
    if (distance > input.maxDistance) continue;
    if (!input.has(coverCacheKey(pose.track.id, pose.track.coverUrl))) continue;
    candidates.push({ index: pose.index, distance });
  }
  candidates.sort((left, right) => left.distance - right.distance || left.index - right.index);
  return candidates.map((candidate) => candidate.index);
}

export function viewAngleForCoverCache(rotationY: number): number {
  return viewAngleFromRotation(rotationY);
}
