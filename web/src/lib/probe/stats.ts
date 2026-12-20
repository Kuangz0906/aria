import type { FrameStats, InputLatencyStats } from './types.ts';

const MS_PER_SECOND = 1000;

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const low = sorted[lower];
  const high = sorted[upper];
  return low + (high - low) * (rank - lower);
}

export function summarizeFrames(frameDurationsMs: number[]): FrameStats {
  const count = frameDurationsMs.length;
  if (count === 0) {
    return { count: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, fps: 0 };
  }
  const sorted = [...frameDurationsMs].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  const meanMs = total / count;
  return {
    count,
    meanMs,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    fps: meanMs > 0 ? MS_PER_SECOND / meanMs : 0,
  };
}

export function summarizeInputLatency(samplesMs: number[]): InputLatencyStats {
  const samples = samplesMs.length;
  if (samples === 0) return { samples: 0, p50Ms: 0, p95Ms: 0 };
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return {
    samples,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
  };
}
