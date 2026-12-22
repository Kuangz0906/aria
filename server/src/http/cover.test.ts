import { afterEach, describe, expect, it, vi } from 'vitest';
import { coverUpstreamUrl, createCoverRoute } from './cover.ts';

const app = createCoverRoute();

function coverRequest(url: string, size?: string): string {
  const query = `url=${encodeURIComponent(url)}${size === undefined ? '' : `&size=${size}`}`;
  return `/api/cover?${query}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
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
    const stub = vi.fn(async (url: string) => {
      void url;
      return new Response('image-bytes', { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    });
    vi.stubGlobal('fetch', stub);

    const res = await app.request(coverRequest('https://example.com/a.jpg', 'l'));

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(await res.text()).toBe('image-bytes');
    expect(stub).toHaveBeenCalledOnce();
  });

  it('upgrades existing QQ covers to 800px and keeps the small tier at 300px', async () => {
    const stub = vi.fn(async (url: string) => {
      void url;
      return new Response('image-bytes', { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    });
    vi.stubGlobal('fetch', stub);
    const stored = 'https://y.gtimg.cn/music/photo_new/T002R300x300M000003qp8IX21MXH0.jpg';

    await app.request(coverRequest(stored, 'l'));
    await app.request(coverRequest(stored, 's'));

    expect(stub.mock.calls.map(([url]) => url)).toEqual([
      'https://y.gtimg.cn/music/photo_new/T002R800x800M000003qp8IX21MXH0.jpg',
      'https://y.gtimg.cn/music/photo_new/T002R300x300M000003qp8IX21MXH0.jpg',
    ]);
  });

  it('leaves non-QQ cover URLs unchanged when selecting a tier', () => {
    expect(coverUpstreamUrl('https://example.com/a.jpg', 'l')).toBe('https://example.com/a.jpg');
    expect(coverUpstreamUrl('https://example.com/a.jpg', 's')).toBe('https://example.com/a.jpg');
    expect(coverUpstreamUrl('https://example.com/a.jpg', undefined)).toBe(
      'https://example.com/a.jpg',
    );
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
