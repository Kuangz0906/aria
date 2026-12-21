import { describe, expect, it } from 'vitest';
import { decorativeFillCount, MIN_RING_COLUMNS, minimumWallColumns, WALL_ROWS } from './fill.ts';

describe('wall fill math', () => {
  it('keeps the ring at least 24 columns and 5 rows', () => {
    expect(WALL_ROWS).toBe(5);
    expect(MIN_RING_COLUMNS).toBe(24);
  });

  it('covers the contract examples', () => {
    const cases: [number, number, number][] = [
      [0, 24, 120],
      [1, 24, 119],
      [37, 24, 83],
      [119, 24, 1],
      [120, 24, 0],
      [121, 25, 4],
      [1999, 400, 1],
      [2000, 400, 0],
    ];
    for (const [trackCount, columns, fills] of cases) {
      expect(minimumWallColumns(trackCount)).toBe(columns);
      expect(decorativeFillCount(trackCount)).toBe(fills);
    }
  });

  it('clamps negative and non-finite counts to zero', () => {
    for (const count of [-1, -37, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(minimumWallColumns(count)).toBe(24);
      expect(decorativeFillCount(count)).toBe(120);
    }
  });
});
