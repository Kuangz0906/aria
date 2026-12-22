import { describe, expect, it } from 'vitest';
import { createPlaybackUrlCache, streamRefreshAt } from './url-cache.ts';

function stream(expiresAt: number, quality: 'standard' | 'high' | 'lossless' | 'hires' = 'high') {
  return { url: `https://cdn.example.com/${quality}`, expiresAt, quality } as const;
}

describe('createPlaybackUrlCache', () => {
  it('keeps a fresh url and removes it before expiry so callers can refresh early', () => {
    let now = 1_000;
    const cache = createPlaybackUrlCache({ now: () => now });

    cache.set('qq:a', 'high', stream(11_000));
    expect(cache.get('qq:a', 'high')?.stream.url).toBe('https://cdn.example.com/high');

    now = streamRefreshAt(1_000, 11_000) - 1;
    expect(cache.get('qq:a', 'high')).not.toBeNull();

    now += 1;
    expect(cache.get('qq:a', 'high')).toBeNull();
    expect(cache.size()).toBe(0);
  });

  it('separates qualities and evicts the oldest entry at the configured limit', () => {
    const now = 1_000;
    const cache = createPlaybackUrlCache({ now: () => now, maxEntries: 2 });

    cache.set('qq:a', 'high', stream(101_000));
    cache.set('qq:a', 'lossless', stream(101_000, 'lossless'));
    cache.get('qq:a', 'high');
    cache.set('qq:b', 'high', stream(101_000));

    expect(cache.get('qq:a', 'high')).toBeNull();
    expect(cache.get('qq:a', 'lossless')).not.toBeNull();
    expect(cache.get('qq:b', 'high')).not.toBeNull();
    expect(cache.size()).toBe(2);
  });

  it('never caches a url that has already expired', () => {
    const cache = createPlaybackUrlCache({ now: () => 20_000 });
    cache.set('qq:a', 'high', stream(20_000));
    expect(cache.get('qq:a', 'high')).toBeNull();
  });
});
