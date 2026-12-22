import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openCoverCache } from '../cache/cover-cache.ts';
import type { CoverDiskCache } from '../cache/cover-cache.ts';
import { createCoverRoute } from './cover.ts';

const app = createCoverRoute();
const directories: string[] = [];

async function temporaryCache(maxBytes?: number) {
  const dir = await mkdtemp(join(tmpdir(), 'mfr-cover-route-'));
  directories.push(dir);
  const cache = await openCoverCache({ dir, maxBytes });
  return { dir, cache };
}

function coverRequest(url: string, size?: string): string {
  const query = `url=${encodeURIComponent(url)}${size === undefined ? '' : `&size=${size}`}`;
  return `/api/cover?${query}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('GET /api/cover', () => {
  it('returns 400 when url is missing', async () => {
    const res = await app.request('/api/cover');
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { kind: string } };
    expect(body.error.kind).toBe('invalidUrl');
  });

  it('returns 400 for a non-http scheme', async () => {
    const res = await app.request(coverRequest('ftp://example.com/a.jpg'));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { kind: string } };
    expect(body.error.kind).toBe('invalidUrl');
  });

  it('returns 400 for private and loopback hosts', async () => {
    for (const url of [
      'http://127.0.0.1:8080/a.jpg',
      'http://10.1.2.3/a.jpg',
      'http://172.16.0.1/a.jpg',
      'http://192.168.1.1/a.jpg',
      'http://169.254.1.1/a.jpg',
      'http://0.0.0.0/a.jpg',
      'http://localhost/a.jpg',
    ]) {
      const res = await app.request(coverRequest(url));
      expect(res.status).toBe(400);
    }
  });

  it('returns 400 for an invalid size', async () => {
    const res = await app.request(coverRequest('https://example.com/a.jpg', 'xl'));
    expect(res.status).toBe(400);
  });

  it('passes through a valid cover with no-store', async () => {
    const stub = vi.fn(async () =>
      new Response('image-bytes', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
    );
    vi.stubGlobal('fetch', stub);

    const res = await app.request(coverRequest('https://example.com/a.jpg', 'l'));

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(await res.text()).toBe('image-bytes');
    expect(stub).toHaveBeenCalledOnce();
  });

  it('returns 502 when the upstream fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
    const res = await app.request(coverRequest('https://example.com/a.jpg'));
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { kind: string } };
    expect(body.error.kind).toBe('upstreamFailed');
  });

  it('returns 502 when the upstream request throws', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    const res = await app.request(coverRequest('https://example.com/a.jpg'));
    expect(res.status).toBe(502);
  });
});

describe('GET /api/cover disk cache', () => {
  it('writes the first response and serves the next request without upstream access', async () => {
    const { cache } = await temporaryCache();
    const upstream = vi.fn(async () =>
      new Response('cached-image', { status: 200, headers: { 'Content-Type': 'image/png' } }),
    );
    const route = createCoverRoute({ cache, fetch: upstream });

    const first = await route.request(coverRequest('https://example.com/a.jpg', 'l'));
    expect(first.status).toBe(200);
    expect(first.headers.get('x-aria-cover-cache')).toBe('miss');
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(first.headers.get('content-type')).toBe('image/png');
    expect(await first.text()).toBe('cached-image');

    const second = await route.request(coverRequest('https://example.com/a.jpg', 'l'));
    expect(second.status).toBe(200);
    expect(second.headers.get('x-aria-cover-cache')).toBe('hit');
    expect(await second.text()).toBe('cached-image');
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('stores small and large variants independently', async () => {
    const { cache } = await temporaryCache();
    const upstream = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('small-image', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
      )
      .mockResolvedValueOnce(
        new Response('large-image', { status: 200, headers: { 'Content-Type': 'image/png' } }),
      );
    const route = createCoverRoute({ cache, fetch: upstream });

    expect(await (await route.request(coverRequest('https://example.com/a.jpg', 's'))).text()).toBe(
      'small-image',
    );
    expect(await (await route.request(coverRequest('https://example.com/a.jpg', 'l'))).text()).toBe(
      'large-image',
    );
    const smallAgain = await route.request(coverRequest('https://example.com/a.jpg', 's'));
    expect(smallAgain.headers.get('x-aria-cover-cache')).toBe('hit');
    expect(await smallAgain.text()).toBe('small-image');
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('normalizes omitted size and equivalent URL spelling to the same address', async () => {
    const { cache } = await temporaryCache();
    const upstream = vi.fn(async () =>
      new Response('normalized', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
    );
    const route = createCoverRoute({ cache, fetch: upstream });

    const first = await route.request(coverRequest('https://EXAMPLE.com:443/a.jpg'));
    expect(first.headers.get('x-aria-cover-cache')).toBe('miss');
    const second = await route.request(coverRequest('https://example.com/a.jpg', 's'));
    expect(second.headers.get('x-aria-cover-cache')).toBe('hit');
    expect(await second.text()).toBe('normalized');
    expect(upstream).toHaveBeenCalledWith(
      'https://example.com/a.jpg',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('does not cache an upstream failure', async () => {
    const { cache } = await temporaryCache();
    const upstream = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('down', { status: 503 }))
      .mockResolvedValueOnce(
        new Response('recovered', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
      );
    const route = createCoverRoute({ cache, fetch: upstream });

    expect((await route.request(coverRequest('https://example.com/a.jpg'))).status).toBe(502);
    const recovered = await route.request(coverRequest('https://example.com/a.jpg'));
    expect(recovered.status).toBe(200);
    expect(recovered.headers.get('x-aria-cover-cache')).toBe('miss');
    expect(await recovered.text()).toBe('recovered');
    expect((await route.request(coverRequest('https://example.com/a.jpg'))).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('returns the online cover when cache reads and writes both fail', async () => {
    const broken: CoverDiskCache = {
      async get() {
        throw new Error('read failed');
      },
      async put() {
        throw new Error('write failed');
      },
      stats() {
        return { entries: 0, bytes: 0, maxBytes: 100 };
      },
    };
    const upstream = vi.fn(async () =>
      new Response('online', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
    );
    const route = createCoverRoute({ cache: broken, fetch: upstream });

    const res = await route.request(coverRequest('https://example.com/a.jpg'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-aria-cover-cache')).toBe('bypass');
    expect(await res.text()).toBe('online');
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('reports bypass when the entry cannot fit in the configured cap', async () => {
    const { cache } = await temporaryCache(150);
    const upstream = vi.fn(async () =>
      new Response('x'.repeat(140), { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
    );
    const route = createCoverRoute({ cache, fetch: upstream });

    const res = await route.request(coverRequest('https://example.com/a.jpg'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-aria-cover-cache')).toBe('bypass');
    expect(cache.stats().entries).toBe(0);
  });

  it('allows loopback upstreams only when the dev option is enabled', async () => {
    const upstream = vi.fn(async () =>
      new Response('local', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
    );
    const route = createCoverRoute({ allowLoopback: true, fetch: upstream });

    const res = await route.request(coverRequest('http://127.0.0.1:9000/a.jpg'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-aria-cover-cache')).toBe('bypass');
    expect(await res.text()).toBe('local');
  });
});
