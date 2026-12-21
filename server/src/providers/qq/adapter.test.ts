import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { defineProviderContract } from '../../../tests/contract/suite.ts';
import type { ProviderFailure } from '../types.ts';
import { isProviderError, parseCredential, ProviderError } from '../types.ts';
import type { QqTransport } from './index.ts';
import {
  createHttpTransport,
  createQqAdapter,
  createRecordedTransport,
  loadRecordedFixture,
  QQ_PROVIDER_ID,
} from './index.ts';
import type { SidecarRequest, SidecarResponse } from './types.ts';

const fixture = loadRecordedFixture();
const CREDENTIAL = parseCredential('recorded-credential-1');
const PLAYLIST_ID = 'qq:created:201:9001';

defineProviderContract('qq', (options) =>
  createQqAdapter({
    transport: createRecordedTransport(fixture),
    minIntervalMs: 0,
    fault: options?.fault,
  }),
);

function recordedAdapter(): ReturnType<typeof createQqAdapter> {
  return createQqAdapter({ transport: createRecordedTransport(fixture), minIntervalMs: 0 });
}

function staticTransport(response: SidecarResponse): QqTransport {
  return { request: async () => response };
}

async function failureOf(action: Promise<unknown>): Promise<ProviderFailure> {
  try {
    await action;
  } catch (error) {
    if (isProviderError(error)) {
      return error.failure;
    }
    throw error;
  }
  throw new Error('expected ProviderError');
}

describe('qq adapter recorded behavior', () => {
  it('uses the qq provider id', () => {
    expect(QQ_PROVIDER_ID).toBe('qq');
  });

  it('maps the recorded playlists and tracks onto domain ids', async () => {
    const adapter = recordedAdapter();
    const account = await adapter.getProfile(CREDENTIAL);
    expect(account.id).toBe('qq:10001');
    expect(account.provider).toBe('qq');
    const playlists = await adapter.listPlaylists(CREDENTIAL);
    expect(playlists.length).toBeGreaterThan(0);
    for (const playlist of playlists) {
      expect(playlist.id).toBe(`qq:${playlist.remoteId}`);
      expect(playlist.accountId).toBe(account.id);
      expect(playlist.enabled).toBe(true);
    }
  });

  it('returns tracks in recorded order with the requested playlist id attached', async () => {
    const adapter = recordedAdapter();
    const tracks = await adapter.getPlaylistTracks(CREDENTIAL, PLAYLIST_ID);
    expect(tracks.length).toBeGreaterThan(0);
    expect(tracks.map((track) => track.order)).toEqual(tracks.map((_, index) => index));
    for (const track of tracks) {
      expect(track.id).toBe(`qq:${track.remoteId}`);
      expect(track.provider).toBe('qq');
      expect(track.playlistIds).toEqual([PLAYLIST_ID]);
    }
  });

  it('returns no tracks for an unknown playlist', async () => {
    const adapter = recordedAdapter();
    await expect(adapter.getPlaylistTracks(CREDENTIAL, 'qq:created:999:0000')).resolves.toEqual([]);
    await expect(adapter.getPlaylistTracks(CREDENTIAL, 'not-a-playlist')).resolves.toEqual([]);
  });

  it('surfaces unplayable stream failures with the domain track id', async () => {
    const adapter = recordedAdapter();
    const failure = await failureOf(adapter.getStreamUrl(CREDENTIAL, 'qq:rec0004', 'high'));
    expect(failure).toEqual({ kind: 'unplayable', trackId: 'qq:rec0004', message: '该曲目不可播放' });
    const missingQuality = await failureOf(adapter.getStreamUrl(CREDENTIAL, 'qq:rec0002', 'high'));
    expect(missingQuality.kind).toBe('unplayable');
    if (missingQuality.kind === 'unplayable') {
      expect(missingQuality.trackId).toBe('qq:rec0002');
    }
  });

  it('returns recorded lyrics and none for tracks without lyrics', async () => {
    const adapter = recordedAdapter();
    const lyrics = await adapter.getLyrics(CREDENTIAL, 'qq:rec0001');
    expect(lyrics.kind).toBe('lyrics');
    if (lyrics.kind === 'lyrics') {
      expect(lyrics.lrc.length).toBeGreaterThan(0);
    }
    await expect(adapter.getLyrics(CREDENTIAL, 'qq:rec0002')).resolves.toEqual({ kind: 'none' });
  });

  it('turns a malformed 200 body into a network failure', async () => {
    const adapter = createQqAdapter({
      transport: staticTransport({ status: 200, body: { nickname: 'missing id' } }),
      minIntervalMs: 0,
    });
    const failure = await failureOf(adapter.getProfile(CREDENTIAL));
    expect(failure).toEqual({ kind: 'network', message: 'QQ 侧车响应格式无效' });
  });

  it('rejects an auto quality in a stream response', async () => {
    const adapter = createQqAdapter({
      transport: staticTransport({
        status: 200,
        body: { url: 'https://fake.invalid/stream', expiresAt: 4102444800000, quality: 'auto' },
      }),
      minIntervalMs: 0,
    });
    const failure = await failureOf(adapter.getStreamUrl(CREDENTIAL, 'qq:rec0001', 'auto'));
    expect(failure).toEqual({ kind: 'network', message: 'QQ 侧车响应格式无效' });
  });

  it('maps a 429 sidecar error body to rateLimited with a numeric retryAfterMs', async () => {
    const adapter = createQqAdapter({
      transport: staticTransport({
        status: 429,
        body: { error: { kind: 'rateLimited', message: '请求过于频繁，请稍后重试', retryAfterMs: 1500 } },
      }),
      minIntervalMs: 0,
    });
    const failure = await failureOf(adapter.listPlaylists(CREDENTIAL));
    expect(failure).toEqual({ kind: 'rateLimited', retryAfterMs: 1500, message: '请求过于频繁，请稍后重试' });
    if (failure.kind === 'rateLimited') {
      expect(typeof failure.retryAfterMs).toBe('number');
    }
  });

  it('maps a 429 sidecar error body without retryAfterMs to null', async () => {
    const adapter = createQqAdapter({
      transport: staticTransport({
        status: 429,
        body: { error: { kind: 'rateLimited', message: '请求过于频繁，请稍后重试', retryAfterMs: null } },
      }),
      minIntervalMs: 0,
    });
    const failure = await failureOf(adapter.listPlaylists(CREDENTIAL));
    expect(failure).toEqual({ kind: 'rateLimited', retryAfterMs: null, message: '请求过于频繁，请稍后重试' });
  });

  it('maps a 401 sidecar error body to notLoggedIn', async () => {
    const adapter = createQqAdapter({
      transport: staticTransport({
        status: 401,
        body: { error: { kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' } },
      }),
      minIntervalMs: 0,
    });
    const failure = await failureOf(adapter.getProfile(parseCredential('stale-credential')));
    expect(failure).toEqual({ kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' });
  });

  it('rejects a credential the recorded sidecar does not recognise', async () => {
    const adapter = recordedAdapter();
    const failure = await failureOf(adapter.getProfile(parseCredential('other-credential')));
    expect(failure.kind).toBe('notLoggedIn');
  });

  it('maps a 502 network sidecar error body to network', async () => {
    const adapter = createQqAdapter({
      transport: staticTransport({
        status: 502,
        body: { error: { kind: 'network', message: '网络异常，请检查连接' } },
      }),
      minIntervalMs: 0,
    });
    const failure = await failureOf(adapter.getPlaylistTracks(CREDENTIAL, PLAYLIST_ID));
    expect(failure).toEqual({ kind: 'network', message: '网络异常，请检查连接' });
  });

  it('maps an unknown sidecar error body to network', async () => {
    const adapter = createQqAdapter({
      transport: staticTransport({ status: 500, body: { error: { kind: 'mystery', message: '?' } } }),
      minIntervalMs: 0,
    });
    const failure = await failureOf(adapter.getProfile(CREDENTIAL));
    expect(failure).toEqual({ kind: 'network', message: 'QQ 侧车返回异常响应' });
  });

  it('spaces sidecar requests by minIntervalMs', async () => {
    const recorded = createRecordedTransport(fixture);
    const startedAt: number[] = [];
    const transport: QqTransport = {
      async request(request: SidecarRequest): Promise<SidecarResponse> {
        startedAt.push(performance.now());
        return recorded.request(request);
      },
    };
    const adapter = createQqAdapter({ transport, minIntervalMs: 40 });
    const began = performance.now();
    await Promise.all([
      adapter.getProfile(CREDENTIAL),
      adapter.getProfile(CREDENTIAL),
      adapter.getProfile(CREDENTIAL),
    ]);
    const elapsed = performance.now() - began;
    expect(startedAt).toHaveLength(3);
    for (let index = 1; index < startedAt.length; index += 1) {
      expect(startedAt[index] - startedAt[index - 1]).toBeGreaterThanOrEqual(35);
    }
    expect(elapsed).toBeLessThan(1500);
  });

  it('rejects with the configured fault before calling the transport', async () => {
    let calls = 0;
    const transport: QqTransport = {
      async request() {
        calls += 1;
        return { status: 200, body: {} };
      },
    };
    const limited = createQqAdapter({ transport, fault: 'rateLimited', minIntervalMs: 0 });
    const limitedFailure = await failureOf(limited.getProfile(CREDENTIAL));
    expect(limitedFailure).toEqual({
      kind: 'rateLimited',
      retryAfterMs: 1000,
      message: 'QQ 音乐请求过于频繁，请稍后再试',
    });
    const offline = createQqAdapter({ transport, fault: 'network', minIntervalMs: 0 });
    const offlineFailure = await failureOf(offline.listPlaylists(CREDENTIAL));
    expect(offlineFailure).toEqual({ kind: 'network', message: '无法连接 QQ 音乐服务' });
    expect(calls).toBe(0);
  });

  it('turns an unexpected transport throw into a network failure', async () => {
    const transport: QqTransport = {
      async request() {
        throw new Error('boom');
      },
    };
    const adapter = createQqAdapter({ transport, minIntervalMs: 0 });
    const failure = await failureOf(adapter.getProfile(CREDENTIAL));
    expect(failure).toEqual({ kind: 'network', message: 'QQ 侧车请求失败' });
  });

  it('propagates a ProviderError thrown by the transport', async () => {
    const transport: QqTransport = {
      async request() {
        throw new ProviderError({ kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' });
      },
    };
    const adapter = createQqAdapter({ transport, minIntervalMs: 0 });
    const failure = await failureOf(adapter.getProfile(CREDENTIAL));
    expect(failure).toEqual({ kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' });
  });

  it('confirms the pre-authenticated credential and expires other keys', async () => {
    const credential = parseCredential('real-session-credential');
    let calls = 0;
    const transport: QqTransport = {
      async request() {
        calls += 1;
        return { status: 500, body: {} };
      },
    };
    const adapter = createQqAdapter({
      transport,
      minIntervalMs: 0,
      now: () => 5_000,
      preAuthenticatedCredential: credential,
    });
    const qr = await adapter.createLoginQr();
    expect(qr).toEqual({ key: 'pre-authenticated', qrImage: 'pre-authenticated', expiresAt: 65_000 });
    await expect(adapter.pollLoginQr('some-other-key')).resolves.toEqual({ status: 'expired' });
    await expect(adapter.pollLoginQr('pre-authenticated')).resolves.toEqual({
      status: 'confirmed',
      credential,
    });
    expect(calls).toBe(0);
  });

  it('records boundAt when a poll confirms and reuses it for the profile', async () => {
    let clock = 1_000;
    const adapter = createQqAdapter({
      transport: createRecordedTransport(fixture),
      minIntervalMs: 0,
      now: () => clock,
      preAuthenticatedCredential: CREDENTIAL,
    });
    await adapter.pollLoginQr('pre-authenticated');
    clock = 9_000;
    const account = await adapter.getProfile(CREDENTIAL);
    expect(account.boundAt).toBe(1_000);
    expect(account.id).toBe('qq:10001');
  });

  it('rejects a broken recorded fixture', () => {
    expect(() => createRecordedTransport({ credential: 'x' })).toThrow(Error);
  });
});

describe('qq http transport', () => {
  it('sends JSON with the sidecar token and parses the JSON response', async () => {
    const calls: { input: string | URL | Request; init: RequestInit | undefined }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ input, init });
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    };
    const transport = createHttpTransport({ baseUrl: 'http://127.0.0.1:9999', token: 'secret-token', fetchImpl });
    const response = await transport.request({ method: 'POST', path: '/profile', body: { credential: 'abc' } });
    expect(response).toEqual({ status: 200, body: { status: 'ok' } });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.input).toBe('http://127.0.0.1:9999/profile');
    expect(call.init?.method).toBe('POST');
    expect(call.init?.body).toBe(JSON.stringify({ credential: 'abc' }));
    const headers = new Headers(call.init?.headers);
    expect(headers.get('X-MFR-Token')).toBe('secret-token');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('maps a non-JSON sidecar response to a 502 network body', async () => {
    const fetchImpl: typeof fetch = async () => new Response('<html>bad gateway</html>', { status: 200 });
    const transport = createHttpTransport({ baseUrl: 'http://127.0.0.1:9999', token: 'secret-token', fetchImpl });
    await expect(transport.request({ method: 'GET', path: '/health' })).resolves.toEqual({
      status: 502,
      body: { error: { kind: 'network', message: 'QQ 侧车返回非 JSON 响应' } },
    });
  });

  it('turns a thrown fetch error into a network ProviderError', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    const transport = createHttpTransport({ baseUrl: 'http://127.0.0.1:9999', token: 'secret-token', fetchImpl });
    const failure = await failureOf(transport.request({ method: 'GET', path: '/health' }));
    expect(failure).toEqual({ kind: 'network', message: '无法连接 QQ 侧车' });
  });
});
