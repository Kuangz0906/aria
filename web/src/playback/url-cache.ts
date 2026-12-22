import type { Quality } from '../../../shared/src/domain.ts';
import type { StreamInfo } from '../api/stream.ts';

export const STREAM_REFRESH_LEAD_MS = 5_000;

export interface CachedPlaybackStream {
  readonly stream: StreamInfo;
  readonly fetchedAt: number;
}

export interface PlaybackUrlCache {
  get(trackId: string, quality: Quality): CachedPlaybackStream | null;
  set(trackId: string, quality: Quality, stream: StreamInfo, fetchedAt?: number): void;
  clear(): void;
  size(): number;
}

export interface PlaybackUrlCacheOptions {
  now?: () => number;
  maxEntries?: number;
}

const DEFAULT_MAX_ENTRIES = 128;

function cacheKey(trackId: string, quality: Quality): string {
  return `${trackId}\u0000${quality}`;
}

export function streamRefreshLeadMs(fetchedAt: number, expiresAt: number): number {
  const ttl = expiresAt - fetchedAt;
  if (!Number.isFinite(ttl) || ttl <= 0) return 0;
  return Math.min(STREAM_REFRESH_LEAD_MS, Math.max(25, Math.floor(ttl / 5)));
}

export function streamRefreshAt(fetchedAt: number, expiresAt: number): number {
  return expiresAt - streamRefreshLeadMs(fetchedAt, expiresAt);
}

export function createPlaybackUrlCache(options: PlaybackUrlCacheOptions = {}): PlaybackUrlCache {
  const now = options.now ?? Date.now;
  const requestedMax = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxEntries = Number.isFinite(requestedMax)
    ? Math.max(1, Math.floor(requestedMax))
    : DEFAULT_MAX_ENTRIES;
  const entries = new Map<string, CachedPlaybackStream>();

  function pruneExpired(currentTime: number): void {
    for (const [key, entry] of entries) {
      if (entry.stream.expiresAt <= currentTime) entries.delete(key);
    }
  }

  return {
    get(trackId, quality) {
      const key = cacheKey(trackId, quality);
      const entry = entries.get(key);
      if (entry === undefined) return null;
      const currentTime = now();
      if (
        entry.stream.expiresAt <= currentTime ||
        streamRefreshAt(entry.fetchedAt, entry.stream.expiresAt) <= currentTime
      ) {
        entries.delete(key);
        return null;
      }
      return entry;
    },
    set(trackId, quality, stream, fetchedAt = now()) {
      if (stream.expiresAt <= fetchedAt) return;
      const key = cacheKey(trackId, quality);
      entries.delete(key);
      pruneExpired(fetchedAt);
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      entries.set(key, { stream: { ...stream }, fetchedAt });
    },
    clear() {
      entries.clear();
    },
    size() {
      return entries.size;
    },
  };
}
