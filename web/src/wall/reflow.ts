import type { WallPose } from './layout.ts';
import { shortestAngleDelta } from './transition.ts';

export const WALL_REFLOW_MS = 720;
export const REFLOW_ENTRY_SCALE = 0.84;
const REFLOW_ENTRY_INSET = 0.28;
const REFLOW_ENTRY_DROP = 0.18;

export interface ReflowPoseStart {
  pose: WallPose;
  scale: number;
}

export interface ReflowStarts {
  poses: WallPose[];
  scales: Float32Array;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return value > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, value));
}

export function cloneWallPose(pose: WallPose): WallPose {
  return {
    index: pose.index,
    row: pose.row,
    col: pose.col,
    angle: pose.angle,
    x: pose.x,
    y: pose.y,
    z: pose.z,
    rotationY: pose.rotationY,
    fill: pose.fill,
    track: pose.track,
  };
}

export function reflowProgress(elapsedMs: number, durationMs = WALL_REFLOW_MS): number {
  if (durationMs <= 0) return elapsedMs >= 0 ? 1 : 0;
  const linear = clamp01(elapsedMs / durationMs);
  return 1 - Math.pow(1 - linear, 3);
}

export function entryReflowStart(target: WallPose): ReflowPoseStart {
  const radius = Math.hypot(target.x, target.z);
  const inset =
    radius > 0.0001 ? Math.max(0.35, (radius - REFLOW_ENTRY_INSET) / radius) : 1;
  return {
    pose: {
      ...cloneWallPose(target),
      x: target.x * inset,
      y: target.y - REFLOW_ENTRY_DROP,
      z: target.z * inset,
    },
    scale: REFLOW_ENTRY_SCALE,
  };
}

export function buildReflowStarts(
  previousPoses: readonly WallPose[],
  nextPoses: readonly WallPose[],
  previousScales?: ArrayLike<number>,
): ReflowStarts {
  const previousById = new Map<string, ReflowPoseStart>();
  for (let index = 0; index < previousPoses.length; index += 1) {
    const pose = previousPoses[index];
    const track = pose.track;
    if (track === null) continue;
    previousById.set(track.id, {
      pose: cloneWallPose(pose),
      scale: previousScales?.[index] ?? 1,
    });
  }

  const poses: WallPose[] = [];
  const scales = new Float32Array(nextPoses.length);
  for (let index = 0; index < nextPoses.length; index += 1) {
    const target = nextPoses[index];
    const previous = target.track === null ? undefined : previousById.get(target.track.id);
    if (previous === undefined) {
      const entry = entryReflowStart(target);
      poses.push(entry.pose);
      scales[index] = entry.scale;
      continue;
    }
    poses.push(cloneWallPose(previous.pose));
    scales[index] = previous.scale;
  }
  return { poses, scales };
}

export function reflowScaleAt(startScale: number, progress: number): number {
  const amount = clamp01(progress);
  return startScale + (1 - startScale) * amount;
}

export function interpolateReflowPose(
  start: WallPose,
  target: WallPose,
  progress: number,
  out: WallPose,
): void {
  const amount = clamp01(progress);
  out.index = target.index;
  out.row = target.row;
  out.col = target.col;
  out.x = start.x + (target.x - start.x) * amount;
  out.y = start.y + (target.y - start.y) * amount;
  out.z = start.z + (target.z - start.z) * amount;
  out.angle = start.angle + shortestAngleDelta(start.angle, target.angle) * amount;
  out.rotationY = start.rotationY + shortestAngleDelta(start.rotationY, target.rotationY) * amount;
  out.fill = target.fill;
  out.track = target.track;
}
