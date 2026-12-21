import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Playlist, Provider, Track } from '../../../shared/src/index.ts';
import type { Vault, VaultEntry } from '../auth/vault.ts';
import { createFakeAdapter } from '../providers/fake.ts';
import { createRegistry } from '../providers/registry.ts';
import type { Credential, ProviderAdapter } from '../providers/types.ts';
import { parseCredential, ProviderError } from '../providers/types.ts';
import { createLibraryImporter } from './importer.ts';
import type { LibraryImporter } from './importer.ts';
import type { LibraryStore } from './store.ts';
import { openLibrary, resolveLibraryDir } from './store.ts';

let tempRoot = '';
let store: LibraryStore;

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'mfr-library-import-'));
  store = await openLibrary({ dir: resolveLibraryDir(tempRoot) });
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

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

function makePlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return {
    id: 'qq:pl-commute',
    provider: 'qq',
    accountId: 'qq:10001',
    remoteId: 'pl-commute',
    name: '晨间通勤',
    coverUrl: 'https://fake.invalid/cover/pl-commute.png',
    trackCount: 3,
    enabled: true,
    ...overrides,
  };
}

function makeTrack(overrides: Partial<Track> = {}): Track {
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
    ...overrides,
  };
}

function createMemoryVault(entries: VaultEntry[] = []): Vault {
  const stored = new Map<string, VaultEntry>();
  for (const entry of entries) {
    stored.set(entry.account.id, entry);
  }
  return {
    listAccounts: () => [...stored.values()].map((entry) => ({ ...entry.account })),
    getCredential: (accountId) => stored.get(accountId)?.credential,
    save: async (entry) => {
      stored.set(entry.account.id, entry);
    },
    remove: async (accountId) => {
      stored.delete(accountId);
    },
  };
}

function createStubAdapter(parts: Partial<ProviderAdapter>): ProviderAdapter {
  const notImplemented = (): Promise<never> => Promise.reject(new Error('not implemented'));
  return {
    createLoginQr: notImplemented,
    pollLoginQr: notImplemented,
    getProfile: notImplemented,
    listPlaylists: notImplemented,
    getPlaylistTracks: notImplemented,
    getStreamUrl: notImplemented,
    getLyrics: notImplemented,
    ...parts,
  };
}

function createDeferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function bindFake(vault: Vault, adapter: ProviderAdapter): Promise<void> {
  const qr = await adapter.createLoginQr();
  let credential: Credential | null = null;
  for (let attempt = 0; attempt < 5 && credential === null; attempt += 1) {
    const polled = await adapter.pollLoginQr(qr.key);
    if (polled.status === 'confirmed') credential = polled.credential;
  }
  if (credential === null) throw new Error('fake login did not confirm');
  const account = await adapter.getProfile(credential);
  await vault.save({ account, credential });
}

async function createBoundFakeImporter(generateId: () => string): Promise<LibraryImporter> {
  const adapter = createFakeAdapter();
  const vault = createMemoryVault();
  await bindFake(vault, adapter);
  const registry = createRegistry();
  registry.register('qq', adapter);
  return createLibraryImporter({ vault, registry, store, generateId });
}

describe('createLibraryImporter', () => {
  it('imports one playlist through the fake adapter and keeps the job free of credentials', async () => {
    const adapter = createFakeAdapter();
    const vault = createMemoryVault();
    await bindFake(vault, adapter);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-1' });

    const result = importer.start(['qq:pl-commute']);

    expect(result.status).toBe('started');
    if (result.status !== 'started') throw new Error('expected started import');
    expect(result.job).toEqual({
      jobId: 'job-1',
      status: 'running',
      totalPlaylists: 1,
      donePlaylists: 0,
      importedTracks: 0,
      errors: [],
      startedAt: expect.any(Number),
      finishedAt: null,
    });

    await importer.whenIdle();

    const job = importer.getJob('job-1');
    expect(job).toMatchObject({
      jobId: 'job-1',
      status: 'done',
      totalPlaylists: 1,
      donePlaylists: 1,
      importedTracks: 3,
      errors: [],
    });
    expect(job?.startedAt).toEqual(expect.any(Number));
    expect(job?.finishedAt).toEqual(expect.any(Number));
    expect(JSON.stringify(job)).not.toContain('fake-cred');

    const snapshot = store.snapshot();
    expect(snapshot.playlists.map((playlist) => playlist.id)).toEqual(['qq:pl-commute']);
    expect(snapshot.playlists[0]?.name).toBe('晨间通勤');
    expect(snapshot.playlists[0]?.lastSyncedAt).toEqual(expect.any(Number));
    expect(snapshot.tracks.map((track) => track.id)).toEqual(['qq:tr-1', 'qq:tr-2', 'qq:tr-3']);
    expect(snapshot.tracks[2]).toMatchObject({
      id: 'qq:tr-3',
      playable: false,
      playlistIds: ['qq:pl-commute'],
      order: 2,
      playlistOrders: { 'qq:pl-commute': 2 },
    });
  });

  it('imports both fake playlists', async () => {
    const adapter = createFakeAdapter();
    const vault = createMemoryVault();
    await bindFake(vault, adapter);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-both' });

    const result = importer.start(['qq:pl-commute', 'qq:pl-focus']);
    expect(result.status).toBe('started');
    await importer.whenIdle();

    expect(importer.getJob('job-both')).toMatchObject({
      status: 'done',
      totalPlaylists: 2,
      donePlaylists: 2,
      importedTracks: 5,
      errors: [],
    });
    const snapshot = store.snapshot();
    expect(snapshot.playlists.map((playlist) => playlist.id)).toEqual(['qq:pl-commute', 'qq:pl-focus']);
    expect(snapshot.tracks.map((track) => track.id)).toEqual(['qq:tr-1', 'qq:tr-2', 'qq:tr-3', 'qq:tr-4', 'qq:tr-5']);
    expect(snapshot.tracks[3]).toMatchObject({ playlistIds: ['qq:pl-focus'], order: 0, playlistOrders: { 'qq:pl-focus': 0 } });
    expect(snapshot.tracks[4]).toMatchObject({ playlistIds: ['qq:pl-focus'], order: 1, playlistOrders: { 'qq:pl-focus': 1 } });
  });

  it('continues after a playlist fails and records the error', async () => {
    const okPlaylist = makePlaylist({ id: 'qq:pl-ok', remoteId: 'pl-ok', name: '正常歌单', trackCount: 1 });
    const badPlaylist = makePlaylist({ id: 'qq:pl-bad', remoteId: 'pl-bad', name: '失败歌单', trackCount: 1 });
    const adapter = createStubAdapter({
      listPlaylists: async () => [okPlaylist, badPlaylist],
      getPlaylistTracks: async (_credential, playlistId) => {
        if (playlistId === 'qq:pl-bad') {
          throw new ProviderError({ kind: 'network', message: '网络异常，请检查连接' });
        }
        return [makeTrack({ id: 'qq:tr-ok', remoteId: 'tr-ok', playlistIds: ['qq:pl-ok'] })];
      },
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('fake-cred:secret-token-42') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-partial' });

    expect(importer.start(['qq:pl-ok', 'qq:pl-bad']).status).toBe('started');
    await importer.whenIdle();

    expect(importer.getJob('job-partial')).toMatchObject({
      status: 'done',
      totalPlaylists: 2,
      donePlaylists: 2,
      importedTracks: 1,
      errors: [{ playlistId: 'qq:pl-bad', message: '网络异常，请检查连接' }],
    });
    const snapshot = store.snapshot();
    expect(snapshot.playlists.map((playlist) => playlist.id)).toEqual(['qq:pl-ok']);
    expect(snapshot.tracks.map((track) => track.id)).toEqual(['qq:tr-ok']);
  });

  it('marks the job failed when every playlist fails', async () => {
    const first = makePlaylist({ id: 'qq:pl-a', remoteId: 'pl-a' });
    const second = makePlaylist({ id: 'qq:pl-b', remoteId: 'pl-b' });
    const adapter = createStubAdapter({
      listPlaylists: async () => [first, second],
      getPlaylistTracks: async () => {
        throw new ProviderError({ kind: 'rateLimited', retryAfterMs: 2000, message: '请求过于频繁，请稍后重试' });
      },
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-all-failed' });

    expect(importer.start(['qq:pl-a', 'qq:pl-b']).status).toBe('started');
    await importer.whenIdle();

    expect(importer.getJob('job-all-failed')).toMatchObject({
      status: 'failed',
      totalPlaylists: 2,
      donePlaylists: 2,
      importedTracks: 0,
      errors: [
        { playlistId: 'qq:pl-a', message: '请求过于频繁，请稍后重试' },
        { playlistId: 'qq:pl-b', message: '请求过于频繁，请稍后重试' },
      ],
    });
    expect(store.snapshot()).toEqual({ playlists: [], tracks: [], updatedAt: 0 });
  });

  it('records every requested playlist as failed when listing the provider playlists fails', async () => {
    const adapter = createStubAdapter({
      listPlaylists: async () => {
        throw new ProviderError({ kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' });
      },
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-list-failed' });

    expect(importer.start(['qq:pl-a', 'qq:pl-b']).status).toBe('started');
    await importer.whenIdle();

    expect(importer.getJob('job-list-failed')).toMatchObject({
      status: 'failed',
      totalPlaylists: 2,
      donePlaylists: 2,
      importedTracks: 0,
      errors: [
        { playlistId: 'qq:pl-a', message: '登录态无效或已过期，需要重新登录' },
        { playlistId: 'qq:pl-b', message: '登录态无效或已过期，需要重新登录' },
      ],
    });
    expect(store.snapshot().tracks).toEqual([]);
  });

  it('dedupes tracks shared across playlists and keeps per-playlist orders', async () => {
    const first = makePlaylist({ id: 'qq:pl-first', remoteId: 'pl-first', name: '歌单甲' });
    const second = makePlaylist({ id: 'qq:pl-second', remoteId: 'pl-second', name: '歌单乙' });
    const adapter = createStubAdapter({
      listPlaylists: async () => [first, second],
      getPlaylistTracks: async (_credential, playlistId) => {
        if (playlistId === 'qq:pl-first') {
          return [
            makeTrack({ id: 'qq:tr-shared', remoteId: 'tr-shared', name: '共享曲', playlistIds: ['qq:pl-first'], order: 0 }),
            makeTrack({ id: 'qq:tr-only-a', remoteId: 'tr-only-a', name: '独占甲', playlistIds: ['qq:pl-first'], order: 1 }),
          ];
        }
        return [
          makeTrack({ id: 'qq:tr-only-b', remoteId: 'tr-only-b', name: '独占乙', playlistIds: ['qq:pl-second'], order: 0 }),
          makeTrack({ id: 'qq:tr-shared', remoteId: 'tr-shared', name: '共享曲', playlistIds: ['qq:pl-second'], order: 1 }),
        ];
      },
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-dedupe' });

    expect(importer.start(['qq:pl-first', 'qq:pl-second']).status).toBe('started');
    await importer.whenIdle();

    const snapshot = store.snapshot();
    expect(snapshot.tracks.map((track) => track.id)).toEqual(['qq:tr-shared', 'qq:tr-only-a', 'qq:tr-only-b']);
    expect(snapshot.tracks[0]).toMatchObject({
      playlistIds: ['qq:pl-first', 'qq:pl-second'],
      order: 0,
      playlistOrders: { 'qq:pl-first': 0, 'qq:pl-second': 1 },
    });
  });

  it('keeps same-name tracks from different providers distinct', async () => {
    const qqAdapter = createStubAdapter({
      listPlaylists: async () => [makePlaylist({ id: 'qq:pl-1', remoteId: 'pl-1' })],
      getPlaylistTracks: async () => [
        makeTrack({ id: 'qq:tr-1', name: '同名曲', playlistIds: ['qq:pl-1'] }),
      ],
    });
    const neteasePlaylist = makePlaylist({
      id: 'netease:pl-1',
      provider: 'netease',
      accountId: 'netease:10001',
      remoteId: 'pl-1',
      name: '云村歌单',
      trackCount: 1,
    });
    const neteaseAdapter = createStubAdapter({
      listPlaylists: async () => [neteasePlaylist],
      getPlaylistTracks: async () => [
        makeTrack({ id: 'netease:tr-1', provider: 'netease', name: '同名曲', playlistIds: ['netease:pl-1'] }),
      ],
    });
    const vault = createMemoryVault([
      { account: makeAccount('qq'), credential: parseCredential('cred-qq') },
      { account: makeAccount('netease'), credential: parseCredential('cred-netease') },
    ]);
    const registry = createRegistry();
    registry.register('qq', qqAdapter);
    registry.register('netease', neteaseAdapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-providers' });

    expect(importer.start(['qq:pl-1', 'netease:pl-1']).status).toBe('started');
    await importer.whenIdle();

    expect(importer.getJob('job-providers')).toMatchObject({
      status: 'done',
      totalPlaylists: 2,
      donePlaylists: 2,
      importedTracks: 2,
      errors: [],
    });
    const snapshot = store.snapshot();
    expect(snapshot.tracks.map((track) => ({ id: track.id, provider: track.provider, name: track.name }))).toEqual([
      { id: 'qq:tr-1', provider: 'qq', name: '同名曲' },
      { id: 'netease:tr-1', provider: 'netease', name: '同名曲' },
    ]);
  });

  it('lists each provider once and processes requested playlists sequentially', async () => {
    const calls: string[] = [];
    let listCalls = 0;
    let inFlight = 0;
    let overlapped = false;
    const first = makePlaylist({ id: 'qq:pl-a', remoteId: 'pl-a' });
    const second = makePlaylist({ id: 'qq:pl-b', remoteId: 'pl-b' });
    const adapter = createStubAdapter({
      listPlaylists: async () => {
        listCalls += 1;
        calls.push('list');
        return [first, second];
      },
      getPlaylistTracks: async (_credential, playlistId) => {
        inFlight += 1;
        if (inFlight > 1) overlapped = true;
        calls.push(`tracks:${playlistId}`);
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 5);
        });
        inFlight -= 1;
        return [
          makeTrack({
            id: `qq:${playlistId.slice(3)}-track`,
            remoteId: `${playlistId.slice(3)}-track`,
            playlistIds: [playlistId],
          }),
        ];
      },
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-seq' });

    expect(importer.start(['qq:pl-a', 'qq:pl-b']).status).toBe('started');
    await importer.whenIdle();

    expect(listCalls).toBe(1);
    expect(calls).toEqual(['list', 'tracks:qq:pl-a', 'tracks:qq:pl-b']);
    expect(overlapped).toBe(false);
  });

  it('records a playlist missing from the provider listing as an error', async () => {
    const listed = makePlaylist({ id: 'qq:pl-listed', remoteId: 'pl-listed' });
    const adapter = createStubAdapter({
      listPlaylists: async () => [listed],
      getPlaylistTracks: async () => [makeTrack()],
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-ghost' });

    expect(importer.start(['qq:pl-ghost']).status).toBe('started');
    await importer.whenIdle();

    expect(importer.getJob('job-ghost')).toMatchObject({
      status: 'failed',
      totalPlaylists: 1,
      donePlaylists: 1,
      importedTracks: 0,
      errors: [{ playlistId: 'qq:pl-ghost', message: '歌单不存在' }],
    });
    expect(store.snapshot().playlists).toEqual([]);
  });

  it('rejects a second start while a job is running', async () => {
    const gate = createDeferred<Track[]>();
    const playlist = makePlaylist({ id: 'qq:pl-gate', remoteId: 'pl-gate', trackCount: 1 });
    const adapter = createStubAdapter({
      listPlaylists: async () => [playlist],
      getPlaylistTracks: () => gate.promise,
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    let sequence = 0;
    const importer = createLibraryImporter({
      vault,
      registry,
      store,
      generateId: () => {
        sequence += 1;
        return `job-${sequence}`;
      },
    });

    const first = importer.start(['qq:pl-gate']);
    expect(first.status).toBe('started');
    expect(importer.start(['qq:pl-gate'])).toEqual({ status: 'inProgress', jobId: 'job-1' });
    expect(importer.start(['invalid'])).toEqual({ status: 'inProgress', jobId: 'job-1' });
    expect(importer.getJob('job-1')).toMatchObject({ status: 'running', donePlaylists: 0, finishedAt: null });

    gate.resolve([makeTrack({ id: 'qq:tr-gate', remoteId: 'tr-gate', playlistIds: ['qq:pl-gate'] })]);
    await importer.whenIdle();

    expect(importer.getJob('job-1')).toMatchObject({ status: 'done', donePlaylists: 1, importedTracks: 1 });
    const next = importer.start(['qq:pl-gate']);
    expect(next.status).toBe('started');
    await importer.whenIdle();
    expect(importer.getJob('job-2')).toMatchObject({ status: 'done', donePlaylists: 1, importedTracks: 1 });
  });

  it('rejects unbound providers without starting a job', () => {
    const adapter = createStubAdapter({ listPlaylists: async () => [] });
    const registry = createRegistry();
    registry.register('qq', adapter);
    const emptyImporter = createLibraryImporter({ vault: createMemoryVault(), registry, store, generateId: () => 'job-unbound' });
    expect(emptyImporter.start(['qq:pl-commute'])).toEqual({ status: 'notLoggedIn', message: '未绑定该平台账号' });
    expect(emptyImporter.getJob('job-unbound')).toBeNull();

    const reloginVault = createMemoryVault([
      { account: makeAccount('qq', { status: 'reloginRequired' }), credential: parseCredential('cred-qq') },
    ]);
    const reloginImporter = createLibraryImporter({ vault: reloginVault, registry, store });
    expect(reloginImporter.start(['qq:pl-commute'])).toEqual({ status: 'notLoggedIn', message: '未绑定该平台账号' });

    const noCredentialVault: Vault = {
      listAccounts: () => [makeAccount('qq')],
      getCredential: () => undefined,
      save: async () => undefined,
      remove: async () => undefined,
    };
    const noCredentialImporter = createLibraryImporter({ vault: noCredentialVault, registry, store });
    expect(noCredentialImporter.start(['qq:pl-commute'])).toEqual({ status: 'notLoggedIn', message: '未绑定该平台账号' });

    const boundVault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const noAdapterImporter = createLibraryImporter({ vault: boundVault, registry: createRegistry(), store });
    expect(noAdapterImporter.start(['qq:pl-commute'])).toEqual({ status: 'providerUnavailable' });
  });

  it('rejects malformed playlist ids', () => {
    const importer = createLibraryImporter({ vault: createMemoryVault(), registry: createRegistry(), store });
    const invalidLists: string[][] = [[], [''], ['qq'], ['qq:'], [':pl-1'], ['qq:pl-1', 'bad'], ['qq:pl-1', 'qq:pl-2', '']];

    for (const ids of invalidLists) {
      expect(importer.start(ids)).toEqual({ status: 'invalidRequest' });
    }
  });

  it('never puts credentials in job fields or error messages', async () => {
    const playlist = makePlaylist({ id: 'qq:pl-leak', remoteId: 'pl-leak', trackCount: 1 });
    const adapter = createStubAdapter({
      listPlaylists: async () => [playlist],
      getPlaylistTracks: async (credential) => {
        throw new Error(`adapter exploded with ${credential}`);
      },
    });
    const secret = 'fake-cred:top-secret-token-123';
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential(secret) }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-leak' });

    expect(importer.start(['qq:pl-leak']).status).toBe('started');
    await importer.whenIdle();

    const job = importer.getJob('job-leak');
    expect(job).toMatchObject({
      status: 'failed',
      errors: [{ playlistId: 'qq:pl-leak', message: '导入失败，请稍后重试' }],
    });
    const serialized = JSON.stringify(job);
    expect(serialized).not.toContain('top-secret-token');
    expect(serialized).not.toContain('fake-cred');
    expect(serialized).not.toContain('adapter exploded');
    expect(serialized).not.toContain('credential');
  });

  it('returns job copies so callers cannot mutate stored jobs', async () => {
    const importer = await createBoundFakeImporter(() => 'job-copy');
    expect(importer.start(['qq:pl-commute']).status).toBe('started');
    await importer.whenIdle();

    const job = importer.getJob('job-copy');
    if (job === null) throw new Error('expected job');
    job.status = 'failed';
    job.errors.push({ playlistId: 'qq:tampered', message: '篡改' });

    expect(importer.getJob('job-copy')).toMatchObject({ status: 'done', errors: [] });
    expect(importer.getJob('missing')).toBeNull();
  });

  it('keeps at most 20 jobs and evicts the oldest finished one', async () => {
    let sequence = 0;
    const importer = await createBoundFakeImporter(() => {
      sequence += 1;
      return `job-${sequence}`;
    });

    for (let index = 0; index < 21; index += 1) {
      expect(importer.start(['qq:pl-commute']).status).toBe('started');
      await importer.whenIdle();
    }

    expect(importer.getJob('job-1')).toBeNull();
    expect(importer.getJob('job-2')).not.toBeNull();
    expect(importer.getJob('job-21')).not.toBeNull();
    expect(importer.start(['bad'])).toEqual({ status: 'invalidRequest' });
  });

  it('logs one timing line per playlist and a total line without credentials', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map((arg) => String(arg)).join(' '));
    });
    try {
      const adapter = createFakeAdapter();
      const vault = createMemoryVault();
      await bindFake(vault, adapter);
      const registry = createRegistry();
      registry.register('qq', adapter);
      const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-logs' });

      expect(importer.start(['qq:pl-commute', 'qq:pl-focus']).status).toBe('started');
      await importer.whenIdle();
    } finally {
      spy.mockRestore();
    }

    expect(lines).toHaveLength(3);
    expect(lines.some((line) => /^\[library\] playlist qq:pl-commute 3 tracks in \d+ ms$/.test(line))).toBe(true);
    expect(lines.some((line) => /^\[library\] playlist qq:pl-focus 2 tracks in \d+ ms$/.test(line))).toBe(true);
    expect(lines.some((line) => /^\[library\] import job-logs done: 5 tracks in \d+ ms$/.test(line))).toBe(true);
    expect(lines.join('\n')).not.toContain('fake-cred');
  });

  it('imports 1000 tracks well under 30 seconds', async () => {
    const total = 1000;
    const playlist = makePlaylist({ id: 'qq:pl-big', remoteId: 'pl-big', name: '大歌单', trackCount: total });
    const bigTracks: Track[] = [];
    for (let index = 0; index < total; index += 1) {
      bigTracks.push(
        makeTrack({
          id: `qq:tr-${index}`,
          remoteId: `tr-${index}`,
          name: `曲目 ${index}`,
          artists: [`歌手 ${index % 17}`],
          album: `专辑 ${index % 31}`,
          durationMs: 180_000 + index,
          order: index,
          playlistIds: ['qq:pl-big'],
        }),
      );
    }
    const adapter = createStubAdapter({
      listPlaylists: async () => [playlist],
      getPlaylistTracks: async () =>
        bigTracks.map((track) => ({ ...track, artists: [...track.artists], playlistIds: [...track.playlistIds] })),
    });
    const vault = createMemoryVault([{ account: makeAccount('qq'), credential: parseCredential('cred-qq') }]);
    const registry = createRegistry();
    registry.register('qq', adapter);
    const importer = createLibraryImporter({ vault, registry, store, generateId: () => 'job-1000' });

    const startedAt = performance.now();
    expect(importer.start(['qq:pl-big']).status).toBe('started');
    await importer.whenIdle();
    const elapsedMs = performance.now() - startedAt;
    console.log(`[test] 1000-track import elapsed: ${elapsedMs.toFixed(1)} ms`);

    expect(importer.getJob('job-1000')).toMatchObject({
      status: 'done',
      totalPlaylists: 1,
      donePlaylists: 1,
      importedTracks: total,
      errors: [],
    });
    const snapshot = store.snapshot();
    expect(snapshot.tracks).toHaveLength(total);
    expect(snapshot.tracks[999]).toMatchObject({
      id: 'qq:tr-999',
      order: 999,
      playlistIds: ['qq:pl-big'],
      playlistOrders: { 'qq:pl-big': 999 },
    });
    const reopened = await openLibrary({ dir: resolveLibraryDir(tempRoot) });
    expect(reopened.snapshot()).toEqual(snapshot);
    expect(elapsedMs).toBeLessThan(30_000);
  });
});
