import type { Quality, ResolvedQuality } from '../../../shared/src/domain.ts';

export interface CachedStreamUrl {
  url: string;
  expiresAt: number;
  quality: ResolvedQuality;
}

export interface StreamUrlCache {
  get(trackId: string, quality: Quality): CachedStreamUrl | null;
  set(trackId: string, quality: Quality, stream: CachedStreamUrl): void;
  clear(): void;
  size(): number;
}

export interface CreateStreamUrlCacheOptions {
  now?: () => number;
  maxEntries?: number;
}

const DEFAULT_MAX_ENTRIES = 256;

function cacheKey(trackId: string, quality: Quality): string {
  return `${trackId}\u0000${quality}`;
}

export function createStreamUrlCache(options: CreateStreamUrlCacheOptions = {}): StreamUrlCache {
  const now = options.now ?? Date.now;
  const requestedMax = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxEntries = Number.isFinite(requestedMax) ? Math.max(1, Math.floor(requestedMax)) : DEFAULT_MAX_ENTRIES;
  const entries = new Map<string, CachedStreamUrl>();

  function pruneExpired(currentTime: number): void {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= currentTime) entries.delete(key);
    }
  }

  return {
    get(trackId, quality) {
      const key = cacheKey(trackId, quality);
      const entry = entries.get(key);
      if (entry === undefined) return null;
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return null;
      }
      return { ...entry };
    },
    set(trackId, quality, stream) {
      const currentTime = now();
      if (stream.expiresAt <= currentTime) return;
      const key = cacheKey(trackId, quality);
      entries.delete(key);
      pruneExpired(currentTime);
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      entries.set(key, { ...stream });
    },
    clear() {
      entries.clear();
    },
    size() {
      return entries.size;
    },
  };
}
