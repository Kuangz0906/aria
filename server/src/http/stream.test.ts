import type { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Account, LibraryTrack, Provider, ResolvedQuality } from '../../../shared/src/index.ts';
import type { Vault } from '../auth/vault.ts';
import { createBrokenVault, VaultError } from '../auth/vault.ts';
import type { LibraryStore } from '../library/store.ts';
import { createBrokenLibrary, LibraryError } from '../library/store.ts';
import { createStreamUrlCache } from '../playback/url-cache.ts';
import type { StreamUrlCache } from '../playback/url-cache.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { createRegistry } from '../providers/registry.ts';
import type { Credential, ProviderAdapter } from '../providers/types.ts';
import { parseCredential, ProviderError } from '../providers/types.ts';
import { createStreamRoute } from './stream.ts';

const CREDENTIAL = parseCredential('test-secret-credential');

function makeTrack(overrides: Partial<LibraryTrack> = {}): LibraryTrack {
  return {
    id: 'qq:tr-1',
    provider: 'qq',
    remoteId: 'tr-1',
    name: '晨间微风',
    artists: ['契约歌手'],
    album: '契约专辑',
    coverUrl: 'https://fake.invalid/cover/tr-1.png',
    durationMs: 182_000,
    playable: true,
    playlistIds: ['qq:pl-commute'],
    order: 0,
    playlistOrders: { 'qq:pl-commute': 0 },
    ...overrides,
  };
}

function makeAccount(provider: Provider, overrides: Partial<Account> = {}): Account {
  return {
    id: `${provider}:10001`,
    provider,
    nickname: '测试账号',
    avatarUrl: 'https://fake.invalid/avatar/10001.png',
    vip: false,
    status: 'ok',
    boundAt: 1766220000000,
    ...overrides,
  };
}

function createStubStore(tracks: LibraryTrack[]): LibraryStore {
  return {
    snapshot() {
      return { playlists: [], tracks, updatedAt: 1 };
    },
    async mergePlaylist() {
      throw new Error('not implemented');
    },
    async removePlaylist() {
      throw new Error('not implemented');
    },
  };
}

function createStubVault(entries: { account: Account; credential?: Credential }[]): Vault {
  return {
    listAccounts() {
      return entries.map((entry) => ({ ...entry.account }));
    },
    getCredential(accountId) {
      const entry = entries.find((candidate) => candidate.account.id === accountId);
      return entry?.credential;
    },
    async save() {
      throw new Error('not implemented');
    },
    async remove() {
      throw new Error('not implemented');
    },
  };
}

interface StreamCall {
  credential: Credential;
  trackId: string;
  quality: string;
}

function createStubAdapter(
  options: {
    fail?: ProviderError;
    unexpected?: Error;
    now?: () => number;
    supportedQualities?: readonly ResolvedQuality[];
  } = {},
): { adapter: ProviderAdapter; calls: StreamCall[] } {
  const calls: StreamCall[] = [];
  const now = options.now ?? Date.now;
  const notImplemented = (): Promise<never> => Promise.reject(new Error('not implemented'));
  const adapter: ProviderAdapter = {
    createLoginQr: notImplemented,
    pollLoginQr: notImplemented,
    getProfile: notImplemented,
    listPlaylists: notImplemented,
    getPlaylistTracks: notImplemented,
    getLyrics: notImplemented,
    async getStreamUrl(credential, trackId, quality) {
      calls.push({ credential, trackId, quality });
      if (options.unexpected !== undefined) throw options.unexpected;
      if (options.fail !== undefined) throw options.fail;
      if (
        quality !== 'auto' &&
        options.supportedQualities !== undefined &&
        !options.supportedQualities.includes(quality)
      ) {
        throw new ProviderError({ kind: 'unplayable', trackId, message: '该音质不可用' });
      }
      const resolved: ResolvedQuality =
        quality === 'auto'
          ? (['standard', 'high', 'lossless', 'hires'] as const)
              .filter((candidate) => options.supportedQualities?.includes(candidate) ?? candidate === 'high')
              .at(-1) ?? 'standard'
          : quality;
      return {
        url: `https://cdn.example.com/${encodeURIComponent(trackId)}?quality=${resolved}&n=${calls.length}`,
        expiresAt: now() + 300_000,
        quality: resolved,
      };
    },
  };
  return { adapter, calls };
}

interface TestRouteOptions {
  tracks?: LibraryTrack[];
  store?: LibraryStore;
  vault?: Vault;
  registry?: ProviderRegistry;
  adapter?: ProviderAdapter;
  cache?: StreamUrlCache;
  now?: () => number;
}

function createRoute(options: TestRouteOptions = {}): { route: Hono; adapter: ProviderAdapter; calls: StreamCall[] } {
  const stub = createStubAdapter({ now: options.now });
  const adapter = options.adapter ?? stub.adapter;
  const calls = options.adapter === undefined ? stub.calls : [];
  let registry = options.registry;
  if (registry === undefined) {
    const next = createRegistry();
    next.register('qq', adapter);
    registry = next;
  }
  const store = options.store ?? createStubStore(options.tracks ?? [makeTrack()]);
  const vault = options.vault ?? createStubVault([{ account: makeAccount('qq'), credential: CREDENTIAL }]);
  const route = createStreamRoute({
    store,
    vault,
    registry,
    cache: options.cache ?? createStreamUrlCache(options.now === undefined ? {} : { now: options.now }),
    now: options.now,
  });
  return { route, adapter, calls };
}

async function postRaw(route: Hono, path: string, body?: string): Promise<Response> {
  return route.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body }),
  });
}

async function readJson(res: Response): Promise<unknown> {
  return JSON.parse(await res.text());
}

describe('POST /api/tracks/:id/stream', () => {
  it('returns a stream url with default auto quality and caches it until expiry', async () => {
    let now = 1_000_000;
    const { route, calls } = createRoute({ now: () => now });

    const first = await postRaw(route, '/api/tracks/qq:tr-1/stream', '');
    expect(first.status).toBe(200);
    const firstBody = await readJson(first);
    expect(firstBody).toEqual({
      url: 'https://cdn.example.com/qq%3Atr-1?quality=high&n=1',
      expiresAt: 1_300_000,
      quality: 'high',
    });
    expect(calls).toEqual([{ credential: CREDENTIAL, trackId: 'qq:tr-1', quality: 'auto' }]);

    now = 1_299_999;
    const second = await postRaw(route, '/api/tracks/qq:tr-1/stream');
    expect(second.status).toBe(200);
    expect(await readJson(second)).toEqual(firstBody);
    expect(calls).toHaveLength(1);

    now = 1_300_000;
    const third = await postRaw(route, '/api/tracks/qq:tr-1/stream', '{}');
    expect(third.status).toBe(200);
    const thirdBody = await readJson(third);
    expect(thirdBody).toEqual({
      url: 'https://cdn.example.com/qq%3Atr-1?quality=high&n=2',
      expiresAt: 1_600_000,
      quality: 'high',
    });
    expect(calls).toHaveLength(2);
  });

  it('accepts a percent-encoded track id and a requested quality', async () => {
    const { route, calls } = createRoute();

    const res = await postRaw(route, '/api/tracks/qq%3Atr-1/stream', JSON.stringify({ quality: 'lossless' }));

    expect(res.status).toBe(200);
    expect(await readJson(res)).toMatchObject({ quality: 'lossless' });
    expect(calls[0]?.trackId).toBe('qq:tr-1');
    expect(calls[0]?.quality).toBe('lossless');

    const high = await postRaw(route, '/api/tracks/qq:tr-1/stream', JSON.stringify({ quality: 'high' }));
    expect(high.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.quality).toBe('high');
  });

  it('keeps secrets out of the response body', async () => {
    const { route } = createRoute();

    const res = await postRaw(route, '/api/tracks/qq:tr-1/stream');

    const text = await res.text();
    expect(text).not.toContain(CREDENTIAL);
  });

  it('rejects malformed bodies with 400 invalidRequest without calling the adapter', async () => {
    const { route, calls } = createRoute();
    const bodies = ['not json', '[]', 'null', '"x"', '{"quality":"ultra"}', '{"quality":1}', '{"quality":null}'];

    for (const body of bodies) {
      const res = await postRaw(route, '/api/tracks/qq:tr-1/stream', body);
      expect(res.status).toBe(400);
      expect(await readJson(res)).toEqual({ error: 'invalidRequest' });
    }
    expect(calls).toHaveLength(0);
  });

  it('accepts an empty body, empty object and explicit auto quality', async () => {
    const { route } = createRoute();

    for (const body of ['', '   ', '{}', '{"quality":"auto"}', '{"other":1}']) {
      const res = await postRaw(route, '/api/tracks/qq:tr-1/stream', body);
      expect(res.status).toBe(200);
      expect(await readJson(res)).toMatchObject({ quality: 'high' });
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    }
  });

  it('rejects an unplayable track with 422 before touching the vault or adapter', async () => {
    const adapterStub = createStubAdapter();
    let vaultTouched = false;
    const vault: Vault = {
      listAccounts() {
        vaultTouched = true;
        return [];
      },
      getCredential() {
        vaultTouched = true;
        return undefined;
      },
      async save() {},
      async remove() {},
    };
    const { route } = createRoute({
      tracks: [makeTrack({ id: 'qq:tr-3', playable: false })],
      vault,
      adapter: adapterStub.adapter,
    });

    const res = await postRaw(route, '/api/tracks/qq:tr-3/stream');

    expect(res.status).toBe(422);
    expect(await readJson(res)).toEqual({ error: { kind: 'unplayable', message: '该歌曲不可播放' } });
    expect(adapterStub.calls).toHaveLength(0);
    expect(vaultTouched).toBe(false);
  });

  it('answers 404 trackNotFound for unknown ids', async () => {
    const { route, calls } = createRoute();

    const res = await postRaw(route, '/api/tracks/qq:missing/stream');

    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: 'trackNotFound' });
    expect(calls).toHaveLength(0);
  });

  it('answers 401 notLoggedIn when no usable account is bound for the track platform', async () => {
    const neteaseTrack = makeTrack({ id: 'netease:tr-9', provider: 'netease' });
    const qqOnly = createRoute({
      tracks: [makeTrack(), neteaseTrack],
      vault: createStubVault([{ account: makeAccount('qq'), credential: CREDENTIAL }]),
    });

    const res = await postRaw(qqOnly.route, '/api/tracks/netease:tr-9/stream');
    expect(res.status).toBe(401);
    expect(await readJson(res)).toEqual({ error: { kind: 'notLoggedIn', message: '请先绑定账号' } });
    expect(qqOnly.calls).toHaveLength(0);

    const relogin = createRoute({
      vault: createStubVault([{ account: makeAccount('qq', { status: 'reloginRequired' }), credential: CREDENTIAL }]),
    });
    const reloginRes = await postRaw(relogin.route, '/api/tracks/qq:tr-1/stream');
    expect(reloginRes.status).toBe(401);
    expect(await readJson(reloginRes)).toEqual({ error: { kind: 'notLoggedIn', message: '请先绑定账号' } });

    const missingCredential = createRoute({
      vault: createStubVault([{ account: makeAccount('qq') }]),
    });
    const missingRes = await postRaw(missingCredential.route, '/api/tracks/qq:tr-1/stream');
    expect(missingRes.status).toBe(401);
    expect(await readJson(missingRes)).toEqual({ error: { kind: 'notLoggedIn', message: '请先绑定账号' } });
  });

  it('answers 500 vaultUnavailable when the vault is corrupt', async () => {
    const { route, calls } = createRoute({ vault: createBrokenVault(new VaultError('corrupt')) });

    const res = await postRaw(route, '/api/tracks/qq:tr-1/stream');

    expect(res.status).toBe(500);
    expect(await readJson(res)).toEqual({ error: 'vaultUnavailable', message: 'vault data is corrupt' });

    const unknown = createRoute({ vault: createBrokenVault(new Error('boom secret detail')) });
    const unknownRes = await postRaw(unknown.route, '/api/tracks/qq:tr-1/stream');
    expect(unknownRes.status).toBe(500);
    const unknownText = await unknownRes.text();
    expect(unknownText).not.toContain('boom');
    expect(JSON.parse(unknownText)).toEqual({ error: 'vaultUnavailable', message: 'vault unavailable' });
    expect(calls).toHaveLength(0);
  });

  it('answers 500 libraryUnavailable when the library store is corrupt', async () => {
    const corrupt = createRoute({ store: createBrokenLibrary(new LibraryError('corrupt')) });
    const corruptRes = await postRaw(corrupt.route, '/api/tracks/qq:tr-1/stream');
    expect(corruptRes.status).toBe(500);
    expect(await readJson(corruptRes)).toEqual({ error: 'libraryUnavailable', message: 'library data is corrupt' });

    const unknown = createRoute({ store: createBrokenLibrary(new Error('boom secret detail')) });
    const unknownRes = await postRaw(unknown.route, '/api/tracks/qq:tr-1/stream');
    expect(unknownRes.status).toBe(500);
    const unknownText = await unknownRes.text();
    expect(unknownText).not.toContain('boom');
    expect(JSON.parse(unknownText)).toEqual({ error: 'libraryUnavailable', message: 'library storage unavailable' });
  });

  it('answers 404 providerUnavailable when the platform has no adapter', async () => {
    const { route } = createRoute({ registry: createRegistry() });

    const res = await postRaw(route, '/api/tracks/qq:tr-1/stream');

    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: 'providerUnavailable' });
  });

  it('maps provider failures to structured status codes', async () => {
    const cases: { failure: ProviderError; status: number; kind: string; message: string }[] = [
      {
        failure: new ProviderError({ kind: 'notLoggedIn', message: '登录态失效' }),
        status: 401,
        kind: 'notLoggedIn',
        message: '登录态失效',
      },
      {
        failure: new ProviderError({ kind: 'unplayable', trackId: 'qq:tr-1', message: '曲目不可播放：qq:tr-1' }),
        status: 422,
        kind: 'unplayable',
        message: '曲目不可播放：qq:tr-1',
      },
      {
        failure: new ProviderError({ kind: 'rateLimited', retryAfterMs: 1000, message: '请求过于频繁' }),
        status: 429,
        kind: 'rateLimited',
        message: '请求过于频繁',
      },
      {
        failure: new ProviderError({ kind: 'network', message: '网络异常' }),
        status: 502,
        kind: 'network',
        message: '网络异常',
      },
    ];

    for (const item of cases) {
      const stub = createStubAdapter({ fail: item.failure });
      const { route } = createRoute({ adapter: stub.adapter });
      const res = await postRaw(route, '/api/tracks/qq:tr-1/stream');
      expect(res.status).toBe(item.status);
      expect(await readJson(res)).toEqual({ error: { kind: item.kind, message: item.message } });
    }
  });

  it('maps unexpected adapter errors to a generic 502 without leaking details', async () => {
    const stub = createStubAdapter({ unexpected: new Error('boom secret detail') });
    const { route } = createRoute({ adapter: stub.adapter });

    const res = await postRaw(route, '/api/tracks/qq:tr-1/stream');

    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain('boom');
    expect(JSON.parse(text)).toEqual({ error: { kind: 'network', message: '取流失败，请稍后重试' } });
  });

  it('serves cached results per quality without calling the adapter again', async () => {
    let now = 5_000;
    const cache: StreamUrlCache = createStreamUrlCache({ now: () => now });
    const first = createRoute({ now: () => now, cache });
    const second = createRoute({ now: () => now, cache });

    const auto = await postRaw(first.route, '/api/tracks/qq:tr-1/stream');
    expect(auto.status).toBe(200);
    const autoBody = await readJson(auto);
    const autoAgain = await postRaw(second.route, '/api/tracks/qq:tr-1/stream');
    expect(autoAgain.status).toBe(200);
    expect(await readJson(autoAgain)).toEqual(autoBody);
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(0);

    const high = await postRaw(second.route, '/api/tracks/qq:tr-1/stream', '{"quality":"high"}');
    expect(high.status).toBe(200);
    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]?.quality).toBe('high');

    now = 5_000 + 300_000;
    const expired = await postRaw(second.route, '/api/tracks/qq:tr-1/stream');
    expect(expired.status).toBe(200);
    expect(second.calls).toHaveLength(2);
  });

  it('falls back to the highest available lower quality and caches that fallback', async () => {
    const adapter = createStubAdapter({ supportedQualities: ['standard', 'high'] });
    const { route } = createRoute({ adapter: adapter.adapter });

    const first = await postRaw(
      route,
      '/api/tracks/qq:tr-1/stream',
      JSON.stringify({ quality: 'lossless' }),
    );

    expect(first.status).toBe(200);
    expect(await readJson(first)).toMatchObject({ quality: 'high' });
    expect(adapter.calls.map((call) => call.quality)).toEqual(['lossless', 'high']);

    const second = await postRaw(
      route,
      '/api/tracks/qq:tr-1/stream',
      JSON.stringify({ quality: 'lossless' }),
    );
    expect(second.status).toBe(200);
    expect(await readJson(second)).toMatchObject({ quality: 'high' });
    expect(adapter.calls).toHaveLength(2);
  });
});
