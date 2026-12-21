export const WALL_ROWS = 10;
export const MIN_RING_COLUMNS = 24;

function normalizeTrackCount(trackCount: number): number {
  return Number.isFinite(trackCount) ? Math.max(0, trackCount) : 0;
}

export function minimumWallColumns(trackCount: number): number {
  const count = normalizeTrackCount(trackCount);
  return Math.max(MIN_RING_COLUMNS, Math.ceil(count / WALL_ROWS));
}

export function decorativeFillCount(trackCount: number): number {
  const count = normalizeTrackCount(trackCount);
  return minimumWallColumns(count) * WALL_ROWS - count;
}
