import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestStream } from './stream.ts';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requestStream', () => {
  it('posts to the track stream endpoint and returns the parsed stream', async () => {
    const fetchStub = vi.fn(async () =>
      jsonResponse({ url: 'https://cdn.example.com/a.flac', expiresAt: 1234, quality: 'lossless' }),
    );
    vi.stubGlobal('fetch', fetchStub);

    const result = await requestStream('qq:tr-1');

    expect(result).toEqual({
      ok: true,
      stream: { url: 'https://cdn.example.com/a.flac', expiresAt: 1234, quality: 'lossless' },
    });
    const calls = fetchStub.mock.calls as unknown[][];
    expect(String(calls[0]?.[0])).toBe('/api/tracks/qq%3Atr-1/stream');
    const init = calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{}');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends an explicit quality when one is requested', async () => {
    const fetchStub = vi.fn(async () =>
      jsonResponse({ url: 'https://cdn.example.com/a.flac', expiresAt: 1234, quality: 'lossless' }),
    );
    vi.stubGlobal('fetch', fetchStub);

    await requestStream('qq:tr-1', 'lossless');

    const calls = fetchStub.mock.calls as unknown[][];
    const init = calls[0]?.[1] as RequestInit;
    expect(init.body).toBe('{"quality":"lossless"}');
  });

  it('maps structured unplayable and unauthorized errors', async () => {
    vi.stubGlobal('fetch', async () =>
      jsonResponse({ error: { kind: 'unplayable', message: '该歌曲不可播放' } }, 422),
    );
    expect(await requestStream('qq:tr-3')).toEqual({
      ok: false,
      reason: 'unplayable',
      message: '该歌曲不可播放',
    });

    vi.stubGlobal('fetch', async () =>
      jsonResponse({ error: { kind: 'notLoggedIn', message: '请先绑定账号' } }, 401),
    );
    expect(await requestStream('qq:tr-1')).toEqual({
      ok: false,
      reason: 'unauthorized',
      message: '请先绑定账号',
    });
  });

  it('returns other for unexpected statuses, kinds or malformed bodies', async () => {
    vi.stubGlobal('fetch', async () => jsonResponse({ error: { kind: 'network', message: '网络异常' } }, 502));
    expect(await requestStream('qq:tr-1')).toEqual({ ok: false, reason: 'other', message: '网络异常' });

    vi.stubGlobal('fetch', async () => jsonResponse({ error: 'trackNotFound' }, 404));
    expect(await requestStream('qq:missing')).toEqual({ ok: false, reason: 'other', message: null });

    vi.stubGlobal('fetch', async () => jsonResponse({ error: { kind: 'unplayable' } }, 422));
    expect(await requestStream('qq:tr-3')).toEqual({ ok: false, reason: 'unplayable', message: null });

    vi.stubGlobal('fetch', async () => jsonResponse({ error: { kind: 'unplayable', message: 'x' } }, 503));
    expect(await requestStream('qq:tr-3')).toEqual({ ok: false, reason: 'other', message: 'x' });

    vi.stubGlobal('fetch', async () => jsonResponse({ url: '', expiresAt: 1, quality: 'high' }, 200));
    expect(await requestStream('qq:tr-1')).toEqual({ ok: false, reason: 'other', message: null });

    vi.stubGlobal('fetch', async () => jsonResponse({ url: 'https://cdn/x', expiresAt: 1, quality: 'auto' }, 200));
    expect(await requestStream('qq:tr-1')).toEqual({ ok: false, reason: 'other', message: null });

    vi.stubGlobal('fetch', async () => new Response('not json', { status: 200 }));
    expect(await requestStream('qq:tr-1')).toEqual({ ok: false, reason: 'other', message: null });
  });

  it('returns network when fetch rejects or is aborted', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await requestStream('qq:tr-1')).toEqual({ ok: false, reason: 'network', message: null });

    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    const pending = requestStream('qq:tr-1', 'auto', controller.signal);
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: 'network', message: null });
  });
});
