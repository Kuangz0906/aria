export const PLAYBACK_MODES = ['list', 'one', 'shuffle'] as const;

export type PlaybackMode = (typeof PLAYBACK_MODES)[number];
export type PlaybackAdvance = 'ended' | 'manual';

export const PLAYBACK_MODE_LABELS: Record<PlaybackMode, string> = {
  list: '列表循环',
  one: '单曲循环',
  shuffle: '随机播放',
};

export function cyclePlaybackMode(mode: PlaybackMode): PlaybackMode {
  switch (mode) {
    case 'list':
      return 'one';
    case 'one':
      return 'shuffle';
    case 'shuffle':
      return 'list';
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

export function previousPlaybackIndex(index: number, length: number): number {
  if (length <= 0) return -1;
  const safeIndex = index >= 0 && index < length ? index : 0;
  return (safeIndex - 1 + length) % length;
}

export function nextPlaybackIndex(
  index: number,
  length: number,
  mode: PlaybackMode,
  advance: PlaybackAdvance,
  random: () => number = Math.random,
): number {
  if (length <= 0) return -1;
  if (length === 1) return 0;
  const safeIndex = index >= 0 && index < length ? index : 0;
  if (mode === 'one' && advance === 'ended') return safeIndex;
  if (mode !== 'shuffle') return (safeIndex + 1) % length;

  const sample = random();
  const normalized = Number.isFinite(sample) ? Math.min(1 - Number.EPSILON, Math.max(0, sample)) : 0;
  const candidateCount = length - 1;
  const candidate = Math.floor(normalized * candidateCount);
  return candidate >= safeIndex ? candidate + 1 : candidate;
}
