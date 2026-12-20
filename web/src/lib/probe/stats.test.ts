import { describe, expect, it } from 'vitest';
import { percentile, summarizeFrames, summarizeInputLatency } from './stats.ts';

describe('percentile', () => {
  it('interpolates linearly at rank = (p / 100) * (n - 1)', () => {
    const sorted = [10, 20, 30, 40];

    expect(percentile(sorted, 0)).toBe(10);
    expect(percentile(sorted, 25)).toBeCloseTo(17.5);
    expect(percentile(sorted, 50)).toBeCloseTo(25);
    expect(percentile(sorted, 95)).toBeCloseTo(38.5);
    expect(percentile(sorted, 100)).toBe(40);
  });

  it('returns the only value for any rank in a one-element array', () => {
    expect(percentile([7], 95)).toBe(7);
  });

  it('returns zero for an empty array', () => {
    expect(percentile([], 50)).toBe(0);
  });
});

describe('summarizeFrames', () => {
  it('returns zeroed stats for no frames', () => {
    expect(summarizeFrames([])).toEqual({
      count: 0,
      meanMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      fps: 0,
    });
  });

  it('derives mean, percentiles and fps from frame durations', () => {
    const stats = summarizeFrames([10, 20, 30, 40]);

    expect(stats.count).toBe(4);
    expect(stats.meanMs).toBeCloseTo(25);
    expect(stats.p50Ms).toBeCloseTo(25);
    expect(stats.p95Ms).toBeCloseTo(38.5);
    expect(stats.p99Ms).toBeCloseTo(39.7);
    expect(stats.fps).toBeCloseTo(40);
  });

  it('sorts unsorted samples without mutating the input', () => {
    const frames = [8, 16, 8, 24];
    const stats = summarizeFrames(frames);

    expect(stats.meanMs).toBeCloseTo(14);
    expect(stats.p50Ms).toBeCloseTo(12);
    expect(stats.p95Ms).toBeCloseTo(22.8);
    expect(stats.fps).toBeCloseTo(1000 / 14);
    expect(frames).toEqual([8, 16, 8, 24]);
  });

  it('reports 60 fps for steady 16.67 ms frames', () => {
    const stats = summarizeFrames(Array.from({ length: 30 }, () => 1000 / 60));

    expect(stats.count).toBe(30);
    expect(stats.meanMs).toBeCloseTo(1000 / 60);
    expect(stats.p99Ms).toBeCloseTo(1000 / 60);
    expect(stats.fps).toBeCloseTo(60);
  });
});

describe('summarizeInputLatency', () => {
  it('returns zeroed stats for no samples', () => {
    expect(summarizeInputLatency([])).toEqual({ samples: 0, p50Ms: 0, p95Ms: 0 });
  });

  it('computes p50 and p95 over latency samples', () => {
    const stats = summarizeInputLatency([4, 8, 12, 16, 20]);

    expect(stats.samples).toBe(5);
    expect(stats.p50Ms).toBeCloseTo(12);
    expect(stats.p95Ms).toBeCloseTo(19.2);
  });

  it('sorts unsorted samples without mutating the input', () => {
    const samples = [30, 10, 20];
    const stats = summarizeInputLatency(samples);

    expect(stats.samples).toBe(3);
    expect(stats.p50Ms).toBeCloseTo(20);
    expect(stats.p95Ms).toBeCloseTo(29);
    expect(samples).toEqual([30, 10, 20]);
  });
});
