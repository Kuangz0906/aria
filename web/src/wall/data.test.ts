import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryTrack } from '../../../shared/src/domain.ts';
import { fetchWallLibrary, parseWallLibrary, toWallTrack, toWallTracks } from './data.ts';

function makeLibraryTrack(overrides: Partial<LibraryTrack> = {}): LibraryTrack {
  return {
    id: 'qq:track:1',
    provider: 'qq',
    remoteId: '1',
    name: '山海之间',
    artists: ['第七日'],
    album: '远行',
    coverUrl: 'https://example.com/cover.jpg',
    durationMs: 240_000,
    playable: true,
    playlistIds: ['qq:created:201'],
    order: 0,
    playlistOrders: { 'qq:created:201': 0 },
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('toWallTrack', () => {
  it('maps Chinese track fields and keeps an empty cover url', () => {
    const track = makeLibraryTrack({
      id: 'netease:track:9',
      provider: 'netease',
      name: '  夜航  ',
      artists: ['林间风', '南岸'],
      coverUrl: '',
    });
    expect(toWallTrack(track)).toEqual({
      id: 'netease:track:9',
      title: '夜航',
      artist: '林间风 / 南岸',
      platform: 'netease',
      coverUrl: '',
      playable: true,
      playlistIds: ['qq:created:201'],
      playlistOrders: { 'qq:created:201': 0 },
    });
  });

  it('copies playlist membership and per-playlist order into fresh collections', () => {
    const source = makeLibraryTrack({
      playlistIds: ['qq:created:201', 'qq:collected:202'],
      playlistOrders: { 'qq:created:201': 4, 'qq:collected:202': 9 },
    });
    const mapped = toWallTrack(source);

    expect(mapped.playlistIds).toEqual(['qq:created:201', 'qq:collected:202']);
    expect(mapped.playlistOrders).toEqual({ 'qq:created:201': 4, 'qq:collected:202': 9 });
    expect(mapped.playlistIds).not.toBe(source.playlistIds);
    expect(mapped.playlistOrders).not.toBe(source.playlistOrders);
  });

  it('keeps the playable flag from the library track', () => {
    expect(toWallTrack(makeLibraryTrack({ playable: false })).playable).toBe(false);
    expect(toWallTrack(makeLibraryTrack({ playable: true })).playable).toBe(true);
  });

  it('falls back to unknown labels for blank names and empty artists', () => {
    expect(toWallTrack(makeLibraryTrack({ name: '   ', artists: ['', '  '] }))).toMatchObject({
      title: '未知歌曲',
      artist: '未知歌手',
    });
    expect(toWallTrack(makeLibraryTrack({ name: '', artists: [] }))).toMatchObject({
      title: '未知歌曲',
      artist: '未知歌手',
    });
  });

  it('keeps order and filters empty artist entries across a list', () => {
    const mapped = toWallTracks([
      makeLibraryTrack({ id: 'qq:1', name: '一', artists: ['甲', '', '乙'] }),
      makeLibraryTrack({ id: 'netease:2', provider: 'netease', name: '二', artists: [] }),
    ]);
    expect(mapped.map((track) => track.id)).toEqual(['qq:1', 'netease:2']);
    expect(mapped[0]?.artist).toBe('甲 / 乙');
    expect(mapped[1]?.artist).toBe('未知歌手');
    expect(mapped[1]?.platform).toBe('netease');
  });
});

describe('parseWallLibrary', () => {
  it('rejects a malformed top level and skips malformed items', () => {
    expect(parseWallLibrary(null)).toBeNull();
    expect(parseWallLibrary({})).toBeNull();
    expect(parseWallLibrary({ tracks: 'nope' })).toBeNull();

    const valid = makeLibraryTrack();
    const withoutPlayable: Record<string, unknown> = { ...valid };
    delete withoutPlayable.playable;
    const parsed = parseWallLibrary({
      tracks: [
        valid,
        null,
        { ...valid, id: 1 },
        { ...valid, name: 2 },
        { ...valid, artists: '第七日' },
        { ...valid, artists: ['第七日', 3] },
        { ...valid, provider: 'fake' },
        { ...valid, coverUrl: null },
        { ...valid, playable: 'yes' },
        { ...valid, playlistIds: 'qq:created:201' },
        { ...valid, playlistIds: ['qq:created:201', 7] },
        { ...valid, playlistOrders: null },
        { ...valid, playlistOrders: { 'qq:created:201': '0' } },
        withoutPlayable,
        { ...valid, id: 'qq:track:2', playable: false },
      ],
    });
    expect(parsed).toHaveLength(2);
    expect(parsed?.[0]?.title).toBe('山海之间');
    expect(parsed?.[0]?.playable).toBe(true);
    expect(parsed?.[1]?.id).toBe('qq:track:2');
    expect(parsed?.[1]?.playable).toBe(false);
  });
});

describe('fetchWallLibrary', () => {
  it('fetches, parses and returns tracks with their count as total', async () => {
    const fetchStub = vi.fn(async () =>
      jsonResponse({
        playlists: [],
        tracks: [
          makeLibraryTrack({ id: 'qq:1', name: '山海之间' }),
          makeLibraryTrack({ id: 'netease:2', provider: 'netease', name: '夜航' }),
        ],
        updatedAt: 1,
      }),
    );
    vi.stubGlobal('fetch', fetchStub);

    const result = await fetchWallLibrary();

    expect(result).toEqual({
      ok: true,
      total: 2,
      tracks: [
        {
          id: 'qq:1',
          title: '山海之间',
          artist: '第七日',
          platform: 'qq',
          coverUrl: 'https://example.com/cover.jpg',
          playable: true,
          playlistIds: ['qq:created:201'],
          playlistOrders: { 'qq:created:201': 0 },
        },
        {
          id: 'netease:2',
          title: '夜航',
          artist: '第七日',
          platform: 'netease',
          coverUrl: 'https://example.com/cover.jpg',
          playable: true,
          playlistIds: ['qq:created:201'],
          playlistOrders: { 'qq:created:201': 0 },
        },
      ],
    });
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const calls = fetchStub.mock.calls as unknown[][];
    expect(String(calls[0]?.[0])).toBe('/api/library');
    const init = calls[0]?.[1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('skips malformed track items and counts only parsed tracks', async () => {
    vi.stubGlobal('fetch', async () =>
      jsonResponse({
        tracks: [makeLibraryTrack({ id: 'qq:1' }), { id: 'broken' }, makeLibraryTrack({ id: 'qq:2' })],
      }),
    );
    const result = await fetchWallLibrary();
    expect(result.ok).toBe(true);
    expect(result.ok && result.total).toBe(2);
    expect(result.ok && result.tracks.map((track) => track.id)).toEqual(['qq:1', 'qq:2']);
  });

  it('returns other for a malformed top level or invalid JSON', async () => {
    vi.stubGlobal('fetch', async () => jsonResponse({ tracks: null }));
    expect(await fetchWallLibrary()).toEqual({ ok: false, reason: 'other' });

    vi.stubGlobal('fetch', async () => new Response('not json', { status: 200 }));
    expect(await fetchWallLibrary()).toEqual({ ok: false, reason: 'other' });
  });

  it('returns other for a non-2xx response', async () => {
    vi.stubGlobal('fetch', async () => jsonResponse({ error: 'libraryUnavailable' }, 500));
    expect(await fetchWallLibrary()).toEqual({ ok: false, reason: 'other' });
  });

  it('returns network when fetch rejects, times out or is aborted', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await fetchWallLibrary()).toEqual({ ok: false, reason: 'network' });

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
    const pending = fetchWallLibrary(controller.signal);
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: 'network' });
  });
});
