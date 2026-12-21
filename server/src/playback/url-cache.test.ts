import { describe, expect, it } from 'vitest';
import { createStreamUrlCache } from './url-cache.ts';

function stream(overrides: { url?: string; expiresAt?: number; quality?: 'standard' | 'high' | 'lossless' | 'hires' } = {}) {
  return {
    url: overrides.url ?? 'https://cdn.example.com/a.flac',
    expiresAt: overrides.expiresAt ?? 10_000,
    quality: overrides.quality ?? 'high',
  };
}

describe('createStreamUrlCache', () => {
  it('stores and returns a cached stream url until it expires', () => {
    let now = 1_000;
    const cache = createStreamUrlCache({ now: () => now });

    cache.set('qq:tr-1', 'auto', stream({ expiresAt: 5_000 }));
    expect(cache.get('qq:tr-1', 'auto')).toEqual(stream({ expiresAt: 5_000 }));
    expect(cache.size()).toBe(1);

    now = 4_999;
    expect(cache.get('qq:tr-1', 'auto')).toEqual(stream({ expiresAt: 5_000 }));

    now = 5_000;
    expect(cache.get('qq:tr-1', 'auto')).toBeNull();
    expect(cache.size()).toBe(0);
  });

  it('treats an entry as missing when expiresAt is not after now', () => {
    const now = 2_000;
    const cache = createStreamUrlCache({ now: () => now });

    cache.set('qq:tr-1', 'high', stream({ expiresAt: 2_000 }));
    expect(cache.get('qq:tr-1', 'high')).toBeNull();
    expect(cache.size()).toBe(0);

    cache.set('qq:tr-1', 'high', stream({ expiresAt: 1_500 }));
    expect(cache.get('qq:tr-1', 'high')).toBeNull();
  });

  it('keys entries by track id and requested quality', () => {
    const cache = createStreamUrlCache({ now: () => 0 });

    cache.set('qq:tr-1', 'auto', stream({ url: 'https://cdn.example.com/auto', quality: 'high', expiresAt: 100 }));
    cache.set('qq:tr-1', 'high', stream({ url: 'https://cdn.example.com/high', quality: 'high', expiresAt: 200 }));
    cache.set('qq:tr-2', 'auto', stream({ url: 'https://cdn.example.com/other', quality: 'high', expiresAt: 300 }));

    expect(cache.size()).toBe(3);
    expect(cache.get('qq:tr-1', 'auto')?.url).toBe('https://cdn.example.com/auto');
    expect(cache.get('qq:tr-1', 'high')?.url).toBe('https://cdn.example.com/high');
    expect(cache.get('qq:tr-2', 'auto')?.url).toBe('https://cdn.example.com/other');
    expect(cache.get('qq:tr-2', 'high')).toBeNull();
  });

  it('overwrites an existing entry without growing the cache', () => {
    let now = 100;
    const cache = createStreamUrlCache({ now: () => now });

    cache.set('qq:tr-1', 'high', stream({ url: 'https://cdn.example.com/old', expiresAt: 1_000 }));
    now = 200;
    cache.set('qq:tr-1', 'high', stream({ url: 'https://cdn.example.com/new', expiresAt: 2_000 }));

    expect(cache.size()).toBe(1);
    expect(cache.get('qq:tr-1', 'high')?.url).toBe('https://cdn.example.com/new');
  });

  it('prunes expired entries and evicts the oldest entry when over capacity', () => {
    let now = 0;
    const cache = createStreamUrlCache({ now: () => now, maxEntries: 2 });

    cache.set('a', 'high', stream({ url: 'https://cdn/a', expiresAt: 100 }));
    now = 50;
    cache.set('b', 'high', stream({ url: 'https://cdn/b', expiresAt: 500 }));
    cache.set('c', 'high', stream({ url: 'https://cdn/c', expiresAt: 500 }));

    expect(cache.size()).toBe(2);
    expect(cache.get('a', 'high')).toBeNull();
    expect(cache.get('b', 'high')?.url).toBe('https://cdn/b');
    expect(cache.get('c', 'high')?.url).toBe('https://cdn/c');

    now = 100;
    cache.set('d', 'high', stream({ url: 'https://cdn/d', expiresAt: 900 }));
    expect(cache.size()).toBe(2);
    expect(cache.get('c', 'high')?.url).toBe('https://cdn/c');
    expect(cache.get('b', 'high')).toBeNull();
  });

  it('drops expired entries on set and clears everything on demand', () => {
    let now = 0;
    const cache = createStreamUrlCache({ now: () => now });

    cache.set('a', 'high', stream({ expiresAt: 100 }));
    now = 100;
    cache.set('b', 'high', stream({ expiresAt: 200 }));
    expect(cache.size()).toBe(1);
    expect(cache.get('a', 'high')).toBeNull();
    expect(cache.get('b', 'high')).not.toBeNull();

    cache.clear();
    expect(cache.size()).toBe(0);
    expect(cache.get('b', 'high')).toBeNull();
  });

  it('returns copies that cannot mutate stored entries', () => {
    const cache = createStreamUrlCache({ now: () => 0 });
    const original = stream({ expiresAt: 100 });
    cache.set('a', 'high', original);

    const hit = cache.get('a', 'high');
    if (hit !== null) hit.url = 'https://tampered.example.com';
    original.url = 'https://mutated.example.com';

    expect(cache.get('a', 'high')?.url).toBe('https://cdn.example.com/a.flac');
  });
});
