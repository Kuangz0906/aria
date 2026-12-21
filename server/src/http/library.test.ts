import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Account, Playlist, Provider, Track } from '../../../shared/src/index.ts';
import type { Vault } from '../auth/vault.ts';
import { createBrokenVault, openVault, resolveVaultDir } from '../auth/vault.ts';
import { createLibraryImporter } from '../library/importer.ts';
import type { LibraryImporter } from '../library/importer.ts';
import type { LibraryStore } from '../library/store.ts';
import { createBrokenLibrary, LibraryError, openLibrary, resolveLibraryDir } from '../library/store.ts';
import { createFakeAdapter } from '../providers/fake.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { createRegistry } from '../providers/registry.ts';
import type { Credential, ProviderAdapter, ProviderFailure } from '../providers/types.ts';
import { parseCredential, ProviderError } from '../providers/types.ts';
import { createLibraryRoute } from './library.ts';

let tempRoot = '';
let vault: Vault;
let store: LibraryStore;
let registry: ProviderRegistry;
let fakeAdapter: ProviderAdapter;

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'mfr-library-http-'));
  vault = await openVault({ dir: resolveVaultDir(tempRoot) });
  store = await openLibrary({ dir: resolveLibraryDir(tempRoot) });
  fakeAdapter = createFakeAdapter();
  registry = createRegistry();
  registry.register('qq', fakeAdapter);
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readField(input: unknown, field: string): unknown {
  if (!isRecord(input) || !(field in input)) {
    throw new Error(`missing field: ${field}`);
  }
  return input[field];
}

function readStringField(input: unknown, field: string): string {
  const value = readField(input, field);
  if (typeof value !== 'string') {
    throw new Error(`expected string field: ${field}`);
  }
  return value;
}

function readArrayField(input: unknown, field: string): unknown[] {
  const value = readField(input, field);
  if (!Array.isArray(value)) {
    throw new Error(`expected array field: ${field}`);
  }
  return value;
}

async function readJson(res: Response): Promise<unknown> {
  return JSON.parse(await res.text());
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

interface TestRouteOptions {
  store?: LibraryStore;
  vault?: Vault;
  registry?: ProviderRegistry;
  importer?: LibraryImporter;
}

function createRoute(options: TestRouteOptions = {}): { route: Hono; importer: LibraryImporter } {
  const targetStore = options.store ?? store;
  const targetVault = options.vault ?? vault;
  const targetRegistry = options.registry ?? registry;
  const importer =
    options.importer ?? createLibraryImporter({ vault: targetVault, registry: targetRegistry, store: targetStore });
  const route = createLibraryRoute({
    store: targetStore,
    vault: targetVault,
    registry: targetRegistry,
    importer,
  });
  return { route, importer };
}

async function bindFakeAccount(targetVault: Vault, adapter: ProviderAdapter): Promise<void> {
  const qr = await adapter.createLoginQr();
  let credential: Credential | null = null;
  for (let attempt = 0; attempt < 5 && credential === null; attempt += 1) {
    const polled = await adapter.pollLoginQr(qr.key);
    if (polled.status === 'confirmed') credential = polled.credential;
  }
  if (credential === null) throw new Error('fake login did not confirm');
  const account = await adapter.getProfile(credential);
  await targetVault.save({ account, credential });
}

async function postRaw(route: Hono, path: string, body: string): Promise<Response> {
  return route.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
}

function postImport(route: Hono, payload: unknown): Promise<Response> {
  return postRaw(route, '/api/library/import', JSON.stringify(payload));
}

async function getJob(route: Hono, jobId: string): Promise<Response> {
  return route.request(`/api/library/import/${encodeURIComponent(jobId)}`);
}

async function deletePlaylist(route: Hono, playlistId: string): Promise<Response> {
  return route.request(`/api/library/playlists/${encodeURIComponent(playlistId)}`, { method: 'DELETE' });
}

async function startImport(route: Hono, importer: LibraryImporter, playlistIds: string[]): Promise<string> {
  const res = await postImport(route, { playlistIds });
  expect(res.status).toBe(202);
  const jobId = readStringField(await readJson(res), 'jobId');
  await importer.whenIdle();
  return jobId;
}

function playlistIdsOf(body: unknown): string[] {
  return readArrayField(body, 'playlists').map((item) => readStringField(item, 'id'));
}

function trackIdsOf(body: unknown): string[] {
  return readArrayField(body, 'tracks').map((item) => readStringField(item, 'id'));
}

describe('GET /api/library', () => {
  it('returns an empty library for a fresh store', async () => {
    const { route } = createRoute();

    const res = await route.request('/api/library');

    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({ playlists: [], tracks: [], updatedAt: 0 });
  });

  it('answers 500 libraryUnavailable for a broken store', async () => {
    const corrupt = createRoute({ store: createBrokenLibrary(new LibraryError('corrupt')) });
    const corruptRes = await corrupt.route.request('/api/library');
    expect(corruptRes.status).toBe(500);
    expect(await readJson(corruptRes)).toEqual({ error: 'libraryUnavailable', message: 'library data is corrupt' });

    const unknown = createRoute({ store: createBrokenLibrary(new Error('boom secret detail')) });
    const unknownRes = await unknown.route.request('/api/library');
    expect(unknownRes.status).toBe(500);
    const text = await unknownRes.text();
    expect(text).not.toContain('boom');
    expect(JSON.parse(text)).toEqual({ error: 'libraryUnavailable', message: 'library storage unavailable' });
  });

  it('answers 500 libraryUnavailable without overwriting a corrupt library file', async () => {
    const dir = resolveLibraryDir(tempRoot);
    await mkdir(dir, { recursive: true });
    const filePath = join(dir, 'library.json');
    const garbage = '{not valid json';
    await writeFile(filePath, garbage, 'utf8');

    const opened = openLibrary({ dir });
    await expect(opened).rejects.toThrow(LibraryError);
    const broken = await opened.catch((error: unknown) => createBrokenLibrary(error));
    const { route } = createRoute({ store: broken });

    const res = await route.request('/api/library');

    expect(res.status).toBe(500);
    expect(await readJson(res)).toEqual({ error: 'libraryUnavailable', message: 'library data is corrupt' });
    expect(await readFile(filePath, 'utf8')).toBe(garbage);
  });
});

describe('POST /api/library/import', () => {
  it('rejects invalid bodies with 400 invalidRequest', async () => {
    const { route } = createRoute();
    const bodies = [
      '',
      'not json',
      '{}',
      '[]',
      'null',
      '{"playlistIds":"qq:pl-commute"}',
      '{"playlistIds":[]}',
      '{"playlistIds":[1]}',
      '{"playlistIds":["qq:pl-commute",null]}',
      '{"playlistIds":["nocolon"]}',
      '{"playlistIds":["qq:"]}',
      '{"playlistIds":[":pl-1"]}',
    ];

    for (const body of bodies) {
      const res = await postRaw(route, '/api/library/import', body);
      expect(res.status).toBe(400);
      expect(await readJson(res)).toEqual({ error: 'invalidRequest' });
    }
  });

  it('answers 401 notLoggedIn when the provider account is not bound', async () => {
    const { route } = createRoute();

    const res = await postImport(route, { playlistIds: ['qq:pl-commute'] });

    expect(res.status).toBe(401);
    expect(await readJson(res)).toEqual({ error: { kind: 'notLoggedIn', message: '未绑定该平台账号' } });
    expect(store.snapshot()).toEqual({ playlists: [], tracks: [], updatedAt: 0 });
  });

  it('answers 401 notLoggedIn when the bound account requires relogin', async () => {
    await vault.save({
      account: makeAccount('qq', { status: 'reloginRequired' }),
      credential: parseCredential('fake-cred:stale'),
    });
    const { route } = createRoute();

    const res = await postImport(route, { playlistIds: ['qq:pl-commute'] });

    expect(res.status).toBe(401);
    expect(await readJson(res)).toEqual({ error: { kind: 'notLoggedIn', message: '未绑定该平台账号' } });
  });

  it('imports one playlist, reports progress and exposes the library', async () => {
    await bindFakeAccount(vault, fakeAdapter);
    const { route, importer } = createRoute();

    const started = await postImport(route, { playlistIds: ['qq:pl-commute'] });
    expect(started.status).toBe(202);
    const startedText = await started.text();
    expect(startedText).not.toContain('fake-cred');
    const jobId = readStringField(JSON.parse(startedText), 'jobId');
    await importer.whenIdle();

    const jobRes = await getJob(route, jobId);
    expect(jobRes.status).toBe(200);
    const jobText = await jobRes.text();
    expect(jobText).not.toContain('fake-cred');
    expect(JSON.parse(jobText)).toMatchObject({
      jobId,
      status: 'done',
      totalPlaylists: 1,
      donePlaylists: 1,
      importedTracks: 3,
      errors: [],
      finishedAt: expect.any(Number),
    });

    const libraryRes = await route.request('/api/library');
    expect(libraryRes.status).toBe(200);
    const library = await readJson(libraryRes);
    expect(playlistIdsOf(library)).toEqual(['qq:pl-commute']);
    expect(trackIdsOf(library)).toEqual(['qq:tr-1', 'qq:tr-2', 'qq:tr-3']);
    const tracks = readArrayField(library, 'tracks');
    expect(tracks[2]).toMatchObject({
      id: 'qq:tr-3',
      playable: false,
      playlistIds: ['qq:pl-commute'],
      order: 2,
      playlistOrders: { 'qq:pl-commute': 2 },
    });
    expect(readField(library, 'updatedAt')).toEqual(expect.any(Number));
    const reopened = await openLibrary({ dir: resolveLibraryDir(tempRoot) });
    expect(library).toEqual(reopened.snapshot());
  });

  it('imports both playlists and keeps unplayable tracks flagged', async () => {
    await bindFakeAccount(vault, fakeAdapter);
    const { route, importer } = createRoute();

    const jobId = await startImport(route, importer, ['qq:pl-commute', 'qq:pl-focus']);

    const job = await readJson(await getJob(route, jobId));
    expect(job).toMatchObject({ status: 'done', totalPlaylists: 2, donePlaylists: 2, importedTracks: 5, errors: [] });
    const library = await readJson(await route.request('/api/library'));
    expect(playlistIdsOf(library)).toEqual(['qq:pl-commute', 'qq:pl-focus']);
    expect(trackIdsOf(library)).toEqual(['qq:tr-1', 'qq:tr-2', 'qq:tr-3', 'qq:tr-4', 'qq:tr-5']);
    expect(readArrayField(library, 'tracks').filter((track) => readField(track, 'playable') === false)).toEqual([
      expect.objectContaining({ id: 'qq:tr-3' }),
    ]);
  });

  it('answers 409 importInProgress with the running job id', async () => {
    let releaseGate: (tracks: Track[]) => void = () => undefined;
    const gate = new Promise<Track[]>((resolve) => {
      releaseGate = resolve;
    });
    const playlist = makePlaylist({ id: 'qq:pl-gate', remoteId: 'pl-gate', trackCount: 1 });
    const stub = createStubAdapter({
      listPlaylists: async () => [playlist],
      getPlaylistTracks: () => gate,
    });
    const stubRegistry = createRegistry();
    stubRegistry.register('qq', stub);
    await vault.save({ account: makeAccount('qq'), credential: parseCredential('fake-cred:gate') });
    const { route, importer } = createRoute({ registry: stubRegistry });

    const first = await postImport(route, { playlistIds: ['qq:pl-gate'] });
    expect(first.status).toBe(202);
    const jobId = readStringField(await readJson(first), 'jobId');

    const running = await getJob(route, jobId);
    expect(running.status).toBe(200);
    expect(await readJson(running)).toMatchObject({
      jobId,
      status: 'running',
      totalPlaylists: 1,
      donePlaylists: 0,
      importedTracks: 0,
      errors: [],
      finishedAt: null,
    });

    const conflict = await postImport(route, { playlistIds: ['qq:pl-gate'] });
    expect(conflict.status).toBe(409);
    expect(await readJson(conflict)).toEqual({ error: 'importInProgress', jobId });

    releaseGate([makeTrack({ id: 'qq:tr-gate', remoteId: 'tr-gate', playlistIds: ['qq:pl-gate'] })]);
    await importer.whenIdle();

    const finished = await getJob(route, jobId);
    expect(await readJson(finished)).toMatchObject({ status: 'done', donePlaylists: 1, importedTracks: 1 });
    expect(trackIdsOf(await readJson(await route.request('/api/library')))).toEqual(['qq:tr-gate']);
  });

  it('records provider failures raised while listing playlists in the job', async () => {
    const faulty = createFakeAdapter({ fault: 'network' });
    const faultyRegistry = createRegistry();
    faultyRegistry.register('qq', faulty);
    await vault.save({ account: makeAccount('qq'), credential: parseCredential('fake-cred:any') });
    const { route, importer } = createRoute({ registry: faultyRegistry });

    const started = await postImport(route, { playlistIds: ['qq:pl-commute', 'qq:pl-focus'] });
    expect(started.status).toBe(202);
    const jobId = readStringField(await readJson(started), 'jobId');
    await importer.whenIdle();

    expect(await readJson(await getJob(route, jobId))).toMatchObject({
      status: 'failed',
      totalPlaylists: 2,
      donePlaylists: 2,
      importedTracks: 0,
      errors: [
        { playlistId: 'qq:pl-commute', message: '网络异常，请检查连接' },
        { playlistId: 'qq:pl-focus', message: '网络异常，请检查连接' },
      ],
    });
  });

  it('maps provider errors thrown by the importer like the login route', async () => {
    const cases: { failure: ProviderFailure; status: number }[] = [
      { failure: { kind: 'notLoggedIn', message: '未登录' }, status: 401 },
      { failure: { kind: 'unplayable', trackId: 'qq:tr-1', message: '不可播放' }, status: 422 },
      { failure: { kind: 'rateLimited', retryAfterMs: 1000, message: '请求过于频繁' }, status: 429 },
      { failure: { kind: 'network', message: '网络异常' }, status: 502 },
    ];

    for (const entry of cases) {
      const throwingImporter: LibraryImporter = {
        start: () => {
          throw new ProviderError(entry.failure);
        },
        getJob: () => null,
        whenIdle: () => Promise.resolve(),
      };
      const { route } = createRoute({ importer: throwingImporter });

      const res = await postImport(route, { playlistIds: ['qq:pl-commute'] });

      expect(res.status).toBe(entry.status);
      expect(await readJson(res)).toEqual({ error: { kind: entry.failure.kind, message: entry.failure.message } });
    }
  });

  it('answers 500 libraryUnavailable when the store is broken', async () => {
    await bindFakeAccount(vault, fakeAdapter);
    const broken = createBrokenLibrary(new LibraryError('corrupt'));
    const { route } = createRoute({ store: broken });

    const res = await postImport(route, { playlistIds: ['qq:pl-commute'] });

    expect(res.status).toBe(500);
    expect(await readJson(res)).toEqual({ error: 'libraryUnavailable', message: 'library data is corrupt' });
  });

  it('answers 500 vaultUnavailable when the vault is broken', async () => {
    const { route } = createRoute({ vault: createBrokenVault(new Error('boom')) });

    const res = await postImport(route, { playlistIds: ['qq:pl-commute'] });

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('boom');
    expect(JSON.parse(text)).toEqual({ error: 'vaultUnavailable', message: 'vault unavailable' });
  });
});

describe('GET /api/library/import/:jobId', () => {
  it('answers 404 jobNotFound for an unknown job', async () => {
    const { route } = createRoute();

    const res = await getJob(route, 'missing-job');

    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: 'jobNotFound' });
  });
});

describe('DELETE /api/library/playlists/:playlistId', () => {
  it('removes exclusive tracks, deletes the playlist and returns the new library', async () => {
    await bindFakeAccount(vault, fakeAdapter);
    const { route, importer } = createRoute();
    await startImport(route, importer, ['qq:pl-commute', 'qq:pl-focus']);

    const res = await deletePlaylist(route, 'qq:pl-commute');

    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body).toMatchObject({ removedTracks: ['qq:tr-1', 'qq:tr-2', 'qq:tr-3'] });
    const library = readField(body, 'library');
    expect(playlistIdsOf(library)).toEqual(['qq:pl-focus']);
    expect(trackIdsOf(library)).toEqual(['qq:tr-4', 'qq:tr-5']);
    expect(library).toEqual(await readJson(await route.request('/api/library')));

    const second = await deletePlaylist(route, 'qq:pl-focus');
    expect(second.status).toBe(200);
    expect(await readJson(second)).toEqual({
      removedTracks: ['qq:tr-4', 'qq:tr-5'],
      library: { playlists: [], tracks: [], updatedAt: expect.any(Number) },
    });
  });

  it('keeps tracks shared with another playlist', async () => {
    const first = makePlaylist({ id: 'qq:pl-first', remoteId: 'pl-first', name: '歌单甲', trackCount: 2 });
    const second = makePlaylist({ id: 'qq:pl-second', remoteId: 'pl-second', name: '歌单乙', trackCount: 2 });
    const stub = createStubAdapter({
      listPlaylists: async () => [first, second],
      getPlaylistTracks: async (_credential, playlistId) => {
        if (playlistId === 'qq:pl-first') {
          return [
            makeTrack({ id: 'qq:tr-shared', remoteId: 'tr-shared', name: '共享曲', playlistIds: ['qq:pl-first'], order: 2 }),
            makeTrack({ id: 'qq:tr-only', remoteId: 'tr-only', name: '独占曲', playlistIds: ['qq:pl-first'], order: 0 }),
          ];
        }
        return [
          makeTrack({ id: 'qq:tr-shared', remoteId: 'tr-shared', name: '共享曲', playlistIds: ['qq:pl-second'], order: 1 }),
        ];
      },
    });
    const stubRegistry = createRegistry();
    stubRegistry.register('qq', stub);
    await vault.save({ account: makeAccount('qq'), credential: parseCredential('fake-cred:shared') });
    const { route, importer } = createRoute({ registry: stubRegistry });
    await startImport(route, importer, ['qq:pl-first', 'qq:pl-second']);

    const res = await deletePlaylist(route, 'qq:pl-first');

    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body).toMatchObject({ removedTracks: ['qq:tr-only'] });
    const library = readField(body, 'library');
    expect(playlistIdsOf(library)).toEqual(['qq:pl-second']);
    expect(trackIdsOf(library)).toEqual(['qq:tr-shared']);
    expect(readArrayField(library, 'tracks')[0]).toMatchObject({
      id: 'qq:tr-shared',
      playlistIds: ['qq:pl-second'],
      order: 1,
      playlistOrders: { 'qq:pl-second': 1 },
    });
  });

  it('answers 404 playlistNotFound for an unknown playlist', async () => {
    const { route } = createRoute();

    const res = await deletePlaylist(route, 'qq:pl-missing');

    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: 'playlistNotFound' });
  });

  it('answers 500 libraryUnavailable when the store is broken', async () => {
    const { route } = createRoute({ store: createBrokenLibrary(new LibraryError('corrupt')) });

    const res = await deletePlaylist(route, 'qq:pl-commute');

    expect(res.status).toBe(500);
    expect(await readJson(res)).toEqual({ error: 'libraryUnavailable', message: 'library data is corrupt' });
  });
});

describe('GET /api/playlists', () => {
  it('returns an empty list when no account is bound', async () => {
    const { route } = createRoute();

    const res = await route.request('/api/playlists');

    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({ playlists: [] });
  });

  it('lists playlists from every usable bound account', async () => {
    await bindFakeAccount(vault, fakeAdapter);
    const stale = makeAccount('qq', { id: 'qq:20002', nickname: '过期账号', status: 'reloginRequired' });
    await vault.save({ account: stale, credential: parseCredential('fake-cred:stale') });
    const { route } = createRoute();

    const res = await route.request('/api/playlists');

    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body).toEqual({ playlists: await readPlaylistsFrom(fakeAdapter, vault) });
    expect(playlistIdsOf(body)).toEqual(['qq:pl-commute', 'qq:pl-focus']);
  });

  it('maps provider errors like the login route', async () => {
    await vault.save({ account: makeAccount('qq'), credential: parseCredential('fake-cred:any') });
    const cases: { registry: ProviderRegistry; status: number; kind: string; message: string }[] = [];

    const rateRegistry = createRegistry();
    rateRegistry.register('qq', createFakeAdapter({ fault: 'rateLimited' }));
    cases.push({
      registry: rateRegistry,
      status: 429,
      kind: 'rateLimited',
      message: '请求过于频繁，请稍后重试',
    });

    const netRegistry = createRegistry();
    netRegistry.register('qq', createFakeAdapter({ fault: 'network' }));
    cases.push({
      registry: netRegistry,
      status: 502,
      kind: 'network',
      message: '网络异常，请检查连接',
    });

    const unplayableRegistry = createRegistry();
    unplayableRegistry.register(
      'qq',
      createStubAdapter({
        listPlaylists: async () => {
          throw new ProviderError({ kind: 'unplayable', trackId: 'qq:tr-1', message: '歌单不可播放' });
        },
      }),
    );
    cases.push({ registry: unplayableRegistry, status: 422, kind: 'unplayable', message: '歌单不可播放' });

    for (const entry of cases) {
      const { route } = createRoute({ registry: entry.registry });
      const res = await route.request('/api/playlists');
      expect(res.status).toBe(entry.status);
      expect(await readJson(res)).toEqual({ error: { kind: entry.kind, message: entry.message } });
    }

    const unissuedVault = await openVault({ dir: join(tempRoot, 'vault-unissued') });
    await unissuedVault.save({
      account: makeAccount('qq'),
      credential: parseCredential('fake-cred:never-issued'),
    });
    const { route: unissuedRoute } = createRoute({ vault: unissuedVault });
    const unissuedRes = await unissuedRoute.request('/api/playlists');
    expect(unissuedRes.status).toBe(401);
    expect(await readJson(unissuedRes)).toEqual({
      error: { kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' },
    });
  });

  it('answers 500 vaultUnavailable when the vault is broken', async () => {
    const { route } = createRoute({ vault: createBrokenVault(new Error('boom')) });

    const res = await route.request('/api/playlists');

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('boom');
    expect(JSON.parse(text)).toEqual({ error: 'vaultUnavailable', message: 'vault unavailable' });
  });
});

async function readPlaylistsFrom(adapter: ProviderAdapter, source: Vault): Promise<unknown> {
  const playlists: Playlist[] = [];
  for (const account of source.listAccounts()) {
    if (account.status !== 'ok') continue;
    const credential = source.getCredential(account.id);
    if (credential === undefined) continue;
    playlists.push(...(await adapter.listPlaylists(credential)));
  }
  return playlists;
}
