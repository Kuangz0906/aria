import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Playlist, Track } from '../../../shared/src/index.ts';
import { createBrokenLibrary, createLibraryStore, isLibraryError, LibraryError, openLibrary, resolveLibraryDir } from './store.ts';
import type { LibraryErrorCode } from './store.ts';

let tempRoot = '';

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'mfr-library-store-'));
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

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

function makeFocusPlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return makePlaylist({
    id: 'qq:pl-focus',
    remoteId: 'pl-focus',
    name: '夜间专注',
    coverUrl: 'https://fake.invalid/cover/pl-focus.png',
    trackCount: 2,
    ...overrides,
  });
}

async function expectLibraryError(promise: Promise<unknown>, code: LibraryErrorCode): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(isLibraryError(error)).toBe(true);
    expect(error).toBeInstanceOf(LibraryError);
    if (isLibraryError(error)) {
      expect(error.code).toBe(code);
      expect(error.name).toBe('LibraryError');
      expect(error.message.length).toBeGreaterThan(0);
    }
    return;
  }
  throw new Error(`expected LibraryError ${code}`);
}

describe('openLibrary', () => {
  it('creates an empty library in a fresh directory without writing a file', async () => {
    const dir = resolveLibraryDir(tempRoot);

    const store = await openLibrary({ dir });

    expect(store.snapshot()).toEqual({ playlists: [], tracks: [], updatedAt: 0 });
    expect(await readdir(dir)).toEqual([]);
  });

  it('rejects a corrupt file without overwriting it', async () => {
    const dir = resolveLibraryDir(tempRoot);
    await mkdir(dir, { recursive: true });
    const filePath = join(dir, 'library.json');
    const playlist = JSON.stringify(makePlaylist());
    const track = {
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
    };
    const garbage = [
      '',
      'not json',
      '[]',
      '{"version":2,"updatedAt":0,"playlists":[],"tracks":[]}',
      '{"version":1,"updatedAt":"x","playlists":[],"tracks":[]}',
      '{"version":1,"updatedAt":0,"playlists":[{}],"tracks":[]}',
      '{"version":1,"updatedAt":0,"playlists":[{"id":"qq:pl-1","provider":"kugou","accountId":"qq:1","remoteId":"pl-1","name":"x","coverUrl":"","trackCount":0,"enabled":true}],"tracks":[]}',
      `{"version":1,"updatedAt":0,"playlists":[${playlist}],"tracks":[${JSON.stringify(track)}]}`,
      `{"version":1,"updatedAt":0,"playlists":[${playlist}],"tracks":[${JSON.stringify({ ...track, playlistIds: [], playlistOrders: {} })}]}`,
      `{"version":1,"updatedAt":0,"playlists":[${playlist}],"tracks":[${JSON.stringify({ ...track, order: 5, playlistOrders: { 'qq:pl-commute': 0 } })}]}`,
    ];

    for (const content of garbage) {
      await writeFile(filePath, content, 'utf8');
      await expectLibraryError(openLibrary({ dir }), 'corrupt');
      expect(await readFile(filePath, 'utf8')).toBe(content);
    }
  });

  it('rejects an unreadable store with io', async () => {
    const dir = resolveLibraryDir(tempRoot);
    await mkdir(join(dir, 'library.json'), { recursive: true });

    await expectLibraryError(openLibrary({ dir }), 'io');
  });

  it('reloads what another store instance persisted', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    await store.mergePlaylist(makePlaylist(), [makeTrack(), makeTrack({ id: 'qq:tr-2', remoteId: 'tr-2', order: 1, playable: false })]);

    const reopened = await openLibrary({ dir });

    expect(reopened.snapshot()).toEqual(store.snapshot());
    expect(reopened.snapshot().tracks.map((track) => track.playable)).toEqual([true, false]);
  });
});

describe('createLibraryStore', () => {
  it('merges playlist metadata and tracks with membership orders', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    const playlist = makePlaylist();

    await store.mergePlaylist(playlist, [
      makeTrack({ id: 'qq:tr-2', remoteId: 'tr-2', name: '通勤节拍', order: 1 }),
      makeTrack({ id: 'qq:tr-3', remoteId: 'tr-3', name: '失声旧曲', order: 2, playable: false }),
    ]);

    const snapshot = store.snapshot();
    expect(snapshot.updatedAt).toBeGreaterThan(0);
    expect(snapshot.playlists).toEqual([{ ...playlist, lastSyncedAt: snapshot.playlists[0]?.lastSyncedAt }]);
    expect(snapshot.playlists[0]?.lastSyncedAt).toEqual(expect.any(Number));
    expect(snapshot.tracks).toEqual([
      {
        id: 'qq:tr-2',
        provider: 'qq',
        remoteId: 'tr-2',
        name: '通勤节拍',
        artists: ['契约歌手'],
        album: '契约专辑',
        coverUrl: 'https://fake.invalid/cover/tr-1.png',
        durationMs: 182_000,
        playable: true,
        playlistIds: ['qq:pl-commute'],
        order: 1,
        playlistOrders: { 'qq:pl-commute': 1 },
      },
      {
        id: 'qq:tr-3',
        provider: 'qq',
        remoteId: 'tr-3',
        name: '失声旧曲',
        artists: ['契约歌手'],
        album: '契约专辑',
        coverUrl: 'https://fake.invalid/cover/tr-1.png',
        durationMs: 182_000,
        playable: false,
        playlistIds: ['qq:pl-commute'],
        order: 2,
        playlistOrders: { 'qq:pl-commute': 2 },
      },
    ]);
  });

  it('dedupes by track id across playlists and keeps per-playlist orders', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });

    await store.mergePlaylist(makePlaylist(), [
      makeTrack({ id: 'qq:tr-2', remoteId: 'tr-2', name: '通勤节拍', order: 0 }),
      makeTrack({ id: 'qq:tr-1', order: 1 }),
    ]);
    await store.mergePlaylist(makeFocusPlaylist(), [
      makeTrack({ id: 'qq:tr-9', remoteId: 'tr-9', name: '夜间星光', order: 0 }),
      makeTrack({ id: 'qq:tr-1', order: 3, name: '晨间微风（新版）' }),
    ]);

    const snapshot = store.snapshot();
    expect(snapshot.playlists.map((playlist) => playlist.id)).toEqual(['qq:pl-commute', 'qq:pl-focus']);
    expect(snapshot.tracks.map((track) => track.id)).toEqual(['qq:tr-2', 'qq:tr-1', 'qq:tr-9']);
    expect(snapshot.tracks[1]).toEqual({
      id: 'qq:tr-1',
      provider: 'qq',
      remoteId: 'tr-1',
      name: '晨间微风（新版）',
      artists: ['契约歌手'],
      album: '契约专辑',
      coverUrl: 'https://fake.invalid/cover/tr-1.png',
      durationMs: 182_000,
      playable: true,
      playlistIds: ['qq:pl-commute', 'qq:pl-focus'],
      order: 1,
      playlistOrders: { 'qq:pl-commute': 1, 'qq:pl-focus': 3 },
    });
  });

  it('keeps same-name tracks from different providers distinct', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    const neteasePlaylist = makePlaylist({
      id: 'netease:pl-1',
      provider: 'netease',
      accountId: 'netease:10001',
      remoteId: 'pl-1',
      name: '云村歌单',
    });

    await store.mergePlaylist(makePlaylist(), [makeTrack({ id: 'qq:tr-1', name: '同名曲' })]);
    await store.mergePlaylist(neteasePlaylist, [
      makeTrack({ id: 'netease:tr-1', provider: 'netease', name: '同名曲', playlistIds: ['netease:pl-1'] }),
    ]);

    const snapshot = store.snapshot();
    expect(snapshot.tracks.map((track) => ({ id: track.id, provider: track.provider, name: track.name }))).toEqual([
      { id: 'qq:tr-1', provider: 'qq', name: '同名曲' },
      { id: 'netease:tr-1', provider: 'netease', name: '同名曲' },
    ]);
    expect(snapshot.tracks[1]?.playlistIds).toEqual(['netease:pl-1']);
    expect(snapshot.tracks[1]?.playlistOrders).toEqual({ 'netease:pl-1': 0 });
  });

  it('refreshes metadata and order when a playlist is merged again', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    await store.mergePlaylist(makePlaylist(), [makeTrack({ order: 0 })]);
    await store.mergePlaylist(makeFocusPlaylist(), [makeTrack({ order: 2 })]);

    await store.mergePlaylist(makePlaylist({ name: '晨间通勤 2.0', trackCount: 1 }), [
      makeTrack({ order: 5, name: '晨间微风（重制）', playable: false }),
    ]);

    const snapshot = store.snapshot();
    expect(snapshot.tracks).toHaveLength(1);
    expect(snapshot.tracks[0]).toMatchObject({
      name: '晨间微风（重制）',
      playable: false,
      playlistIds: ['qq:pl-commute', 'qq:pl-focus'],
      order: 5,
      playlistOrders: { 'qq:pl-commute': 5, 'qq:pl-focus': 2 },
    });
    expect(snapshot.playlists.find((playlist) => playlist.id === 'qq:pl-commute')?.name).toBe('晨间通勤 2.0');
    expect(snapshot.playlists.find((playlist) => playlist.id === 'qq:pl-focus')).toBeDefined();
  });

  it('serializes concurrent merges so every write lands', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    const playlist = makePlaylist({ trackCount: 5 });
    const tracks = [0, 1, 2, 3, 4].map((index) => makeTrack({ id: `qq:tr-${index}`, remoteId: `tr-${index}`, order: index }));

    await Promise.all(tracks.map((track) => store.mergePlaylist(playlist, [track])));

    expect(store.snapshot().tracks.map((track) => track.id)).toEqual(['qq:tr-0', 'qq:tr-1', 'qq:tr-2', 'qq:tr-3', 'qq:tr-4']);
    const reopened = await openLibrary({ dir });
    expect(reopened.snapshot()).toEqual(store.snapshot());
  });

  it('removes a playlist, deletes its exclusive tracks and keeps shared ones', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    await store.mergePlaylist(makePlaylist(), [
      makeTrack({ id: 'qq:tr-1', order: 0 }),
      makeTrack({ id: 'qq:tr-2', remoteId: 'tr-2', order: 1 }),
      makeTrack({ id: 'qq:tr-3', remoteId: 'tr-3', order: 2, playable: false }),
    ]);
    await store.mergePlaylist(makeFocusPlaylist(), [
      makeTrack({ id: 'qq:tr-2', remoteId: 'tr-2', order: 4 }),
      makeTrack({ id: 'qq:tr-4', remoteId: 'tr-4', order: 0 }),
    ]);

    const result = await store.removePlaylist('qq:pl-commute');

    expect(result.status).toBe('removed');
    if (result.status !== 'removed') throw new Error('expected removed playlist');
    expect(result.removedTracks).toEqual(['qq:tr-1', 'qq:tr-3']);
    expect(result.library.playlists.map((playlist) => playlist.id)).toEqual(['qq:pl-focus']);
    expect(result.library.tracks).toEqual([
      expect.objectContaining({
        id: 'qq:tr-2',
        playlistIds: ['qq:pl-focus'],
        order: 4,
        playlistOrders: { 'qq:pl-focus': 4 },
      }),
      expect.objectContaining({
        id: 'qq:tr-4',
        playlistIds: ['qq:pl-focus'],
        order: 0,
        playlistOrders: { 'qq:pl-focus': 0 },
      }),
    ]);
    expect(store.snapshot()).toEqual(result.library);

    const reopened = await openLibrary({ dir });
    expect(reopened.snapshot()).toEqual(result.library);
  });

  it('returns notFound when removing an unknown playlist', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    await store.mergePlaylist(makePlaylist(), [makeTrack()]);
    const before = store.snapshot();

    const result = await store.removePlaylist('qq:pl-missing');

    expect(result).toEqual({ status: 'notFound' });
    expect(store.snapshot()).toEqual(before);
  });

  it('leaves memory unchanged when persisting fails and recovers on the next write', async () => {
    const dir = resolveLibraryDir(tempRoot);
    await mkdir(dir, { recursive: true });
    const filePath = join(dir, 'library.json');
    let failNext = false;
    const store = createLibraryStore({
      filePath,
      write: async (path, content) => {
        if (failNext) throw new Error('disk full');
        await writeFile(path, content, 'utf8');
      },
    });
    await store.mergePlaylist(makePlaylist(), [makeTrack()]);
    const before = store.snapshot();
    const beforeFile = await readFile(filePath, 'utf8');

    failNext = true;
    await expectLibraryError(store.mergePlaylist(makeFocusPlaylist(), [makeTrack({ id: 'qq:tr-9', remoteId: 'tr-9' })]), 'io');
    expect(store.snapshot()).toEqual(before);
    await expectLibraryError(store.removePlaylist('qq:pl-commute'), 'io');
    expect(store.snapshot()).toEqual(before);
    expect(await readFile(filePath, 'utf8')).toBe(beforeFile);

    failNext = false;
    await store.mergePlaylist(makePlaylist(), [makeTrack({ id: 'qq:tr-2', remoteId: 'tr-2', order: 1 })]);
    expect(store.snapshot().tracks.map((track) => track.id)).toEqual(['qq:tr-1', 'qq:tr-2']);
    const reopened = await openLibrary({ dir });
    expect(reopened.snapshot()).toEqual(store.snapshot());
  });

  it('returns snapshots that callers cannot mutate into store state', async () => {
    const dir = resolveLibraryDir(tempRoot);
    const store = await openLibrary({ dir });
    await store.mergePlaylist(makePlaylist(), [makeTrack()]);

    const snapshot = store.snapshot();
    snapshot.tracks[0]?.artists.push('篡改歌手');
    snapshot.tracks[0]?.playlistIds.push('qq:pl-fake');
    if (snapshot.tracks[0] !== undefined) {
      snapshot.tracks[0].playlistOrders['qq:pl-fake'] = 9;
    }
    snapshot.playlists.push(makeFocusPlaylist());

    const fresh = store.snapshot();
    expect(fresh.tracks[0]?.artists).toEqual(['契约歌手']);
    expect(fresh.tracks[0]?.playlistIds).toEqual(['qq:pl-commute']);
    expect(fresh.tracks[0]?.playlistOrders).toEqual({ 'qq:pl-commute': 0 });
    expect(fresh.playlists).toHaveLength(1);
  });
});

describe('createBrokenLibrary', () => {
  it('fails every operation with a LibraryError', async () => {
    const corrupt = createBrokenLibrary(new LibraryError('corrupt'));
    expect(() => corrupt.snapshot()).toThrow(LibraryError);
    await expectLibraryError(corrupt.mergePlaylist(makePlaylist(), []), 'corrupt');
    await expectLibraryError(corrupt.removePlaylist('qq:pl-commute'), 'corrupt');

    const unknown = createBrokenLibrary(new Error('boom secret detail'));
    await expectLibraryError(Promise.resolve().then(() => unknown.snapshot()), 'io');
    try {
      unknown.snapshot();
    } catch (error) {
      expect(String(error)).not.toContain('boom');
      expect(String(error)).not.toContain('secret');
    }
  });
});
