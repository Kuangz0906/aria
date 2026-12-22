import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryTrack, Playlist } from '../../../shared/src/domain.ts';
import type { ImportJob } from '../ui/playlist/api.ts';
import { classifyPlaylist, defaultSelectedIds, importProgressPercent } from './library.ts';

function makePlaylist(id: string, name: string, remoteId: string): Playlist {
  return {
    id,
    provider: 'qq',
    accountId: 'qq:10001',
    remoteId,
    name,
    coverUrl: `https://fake.invalid/${encodeURIComponent(id)}.png`,
    trackCount: 21,
    enabled: true,
  };
}

function makeJob(overrides: Partial<ImportJob>): ImportJob {
  return {
    jobId: 'job-1',
    status: 'running',
    totalPlaylists: 4,
    donePlaylists: 0,
    importedTracks: 0,
    errors: [],
    startedAt: 1_000,
    finishedAt: null,
    ...overrides,
  };
}

describe('classifyPlaylist', () => {
  it('treats collected remote ids as collected playlists', () => {
    expect(classifyPlaylist(makePlaylist('qq:pl-1', '收藏', 'collected:42'))).toBe('collected');
  });

  it('treats created and other remote ids as created playlists', () => {
    expect(classifyPlaylist(makePlaylist('qq:pl-2', '创建', 'created:7'))).toBe('created');
    expect(classifyPlaylist(makePlaylist('qq:pl-3', '开发假数据', 'fake-pl-1'))).toBe('created');
    expect(classifyPlaylist(makePlaylist('qq:pl-4', '无前缀', 'collected'))).toBe('created');
  });
});

describe('defaultSelectedIds', () => {
  it('selects playlists whose name contains 我喜欢', () => {
    const playlists = [makePlaylist('qq:pl-1', '我喜欢', 'created:1'), makePlaylist('qq:pl-2', '通勤', 'created:2')];
    expect(defaultSelectedIds(playlists)).toEqual(['qq:pl-1']);
  });

  it('selects playlists whose name contains 红心', () => {
    const playlists = [makePlaylist('qq:pl-1', '我的红心歌单', 'collected:1'), makePlaylist('qq:pl-2', '跑步', 'collected:2')];
    expect(defaultSelectedIds(playlists)).toEqual(['qq:pl-1']);
  });

  it('selects nothing when no favorite playlist exists', () => {
    const playlists = [makePlaylist('qq:pl-1', '通勤', 'created:1'), makePlaylist('qq:pl-2', '跑步', 'collected:2')];
    expect(defaultSelectedIds(playlists)).toEqual([]);
    expect(defaultSelectedIds([])).toEqual([]);
  });

  it('selects both when both favorite playlists exist and keeps list order', () => {
    const playlists = [
      makePlaylist('qq:pl-1', '通勤', 'created:1'),
      makePlaylist('qq:pl-2', '红心', 'created:2'),
      makePlaylist('qq:pl-3', '我喜欢', 'created:3'),
    ];
    expect(defaultSelectedIds(playlists)).toEqual(['qq:pl-2', 'qq:pl-3']);
  });
});

describe('importProgressPercent', () => {
  it('returns 0 when there is no job or no playlists', () => {
    expect(importProgressPercent(null)).toBe(0);
    expect(importProgressPercent(makeJob({ totalPlaylists: 0, donePlaylists: 0 }))).toBe(0);
  });

  it('rounds done over total to an integer percent', () => {
    expect(importProgressPercent(makeJob({ totalPlaylists: 4, donePlaylists: 1 }))).toBe(25);
    expect(importProgressPercent(makeJob({ totalPlaylists: 3, donePlaylists: 1 }))).toBe(33);
    expect(importProgressPercent(makeJob({ totalPlaylists: 3, donePlaylists: 2 }))).toBe(67);
    expect(importProgressPercent(makeJob({ totalPlaylists: 4, donePlaylists: 4 }))).toBe(100);
  });

  it('clamps out of range progress', () => {
    expect(importProgressPercent(makeJob({ totalPlaylists: 2, donePlaylists: 3 }))).toBe(100);
    expect(importProgressPercent(makeJob({ totalPlaylists: 2, donePlaylists: -1 }))).toBe(0);
  });
});

interface PendingCall {
  method: string;
  path: string;
  body: unknown;
  respond: (payload: unknown, status?: number) => void;
  fail: () => void;
}

const calls: PendingCall[] = [];

function installFetchStub(): void {
  calls.length = 0;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://127.0.0.1');
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    return new Promise<Response>((resolve, reject) => {
      calls.push({
        method,
        path: url.pathname,
        body,
        respond: (payload, status = 200) =>
          resolve(
            new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } }),
          ),
        fail: () => reject(new TypeError('Failed to fetch')),
      });
    });
  });
}

async function flush(): Promise<void> {
  for (let index = 0; index < 16; index += 1) await Promise.resolve();
}

const PLAYLISTS: Playlist[] = [
  makePlaylist('qq:pl-1', '通勤', 'created:1'),
  makePlaylist('qq:pl-2', '我的红心歌单', 'collected:2'),
  makePlaylist('qq:pl-3', '跑步', 'collected:3'),
];

function makeTrack(index: number): LibraryTrack {
  return {
    id: `qq:track:${index}`,
    provider: 'qq',
    remoteId: String(index),
    name: `歌曲 ${index}`,
    artists: [`歌手 ${index}`],
    album: `专辑 ${index}`,
    coverUrl: `https://fake.invalid/${index}.jpg`,
    durationMs: 180_000,
    playable: true,
    playlistIds: ['qq:pl-1'],
    order: index,
    playlistOrders: { 'qq:pl-1': index },
  };
}

function libraryBody(trackCount: number) {
  return {
    playlists: [],
    tracks: Array.from({ length: trackCount }, (_, index) => makeTrack(index)),
    updatedAt: 1,
  };
}

function libraryWithTracks(tracks: LibraryTrack[]) {
  return { playlists: [], tracks, updatedAt: 1 };
}

type StoreModule = typeof import('./library.ts');
let storeModule: StoreModule;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  installFetchStub();
  storeModule = await import('./library.ts');
  storeModule.useLibraryStore.setState({
    drawerOpen: false,
    loading: false,
    playlists: [],
    loadError: null,
    selectedIds: [],
    job: null,
    importing: false,
    importError: null,
    libraryTotal: null,
    wallTracks: [],
    wallLoaded: false,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function store() {
  return storeModule.useLibraryStore.getState();
}

async function openWithPlaylists(playlists: Playlist[], total = 0): Promise<void> {
  const opening = store().openDrawer();
  expect(calls[0].method).toBe('GET');
  expect(calls[0].path).toBe('/api/playlists');
  expect(calls[1].method).toBe('GET');
  expect(calls[1].path).toBe('/api/library');
  calls[0].respond({ playlists });
  calls[1].respond(libraryBody(total));
  await opening;
}

async function openWithLibrary(playlists: Playlist[], tracks: LibraryTrack[]): Promise<void> {
  const opening = store().openDrawer();
  calls[0].respond({ playlists });
  calls[1].respond(libraryWithTracks(tracks));
  await opening;
}

describe('library store', () => {
  it('starts with defaults: all tracks, playlist grouping and hidden unplayable songs', () => {
    expect(store().libraryTracks).toEqual([]);
    expect(store().wallTracks).toEqual([]);
    expect(store().filter).toEqual({ kind: 'all' });
    expect(store().sort).toBe('playlist');
    expect(store().hideUnplayable).toBe(true);
  });

  it('opens the drawer, loads playlists and selects favorites by default', async () => {
    const opening = store().openDrawer();
    expect(store().drawerOpen).toBe(true);
    expect(store().loading).toBe(true);
    calls[0].respond({ playlists: PLAYLISTS });
    calls[1].respond(libraryBody(5));
    await opening;
    expect(store().loading).toBe(false);
    expect(store().loadError).toBeNull();
    expect(store().playlists).toHaveLength(3);
    expect(store().selectedIds).toEqual(['qq:pl-2']);
    expect(store().libraryTotal).toBe(5);
    expect(store().wallTracks).toHaveLength(5);
  });

  it('shows a load error and recovers on retry', async () => {
    const opening = store().openDrawer();
    calls[0].respond({ error: 'vaultUnavailable', message: 'vault unavailable' }, 500);
    calls[1].respond(libraryBody(0));
    await opening;
    expect(store().loading).toBe(false);
    expect(store().loadError).not.toBeNull();
    expect(store().playlists).toEqual([]);

    const retry = store().loadPlaylists();
    expect(store().loading).toBe(true);
    expect(store().loadError).toBeNull();
    calls[2].respond({ playlists: PLAYLISTS });
    calls[3].respond(libraryBody(2));
    await retry;
    expect(store().loading).toBe(false);
    expect(store().loadError).toBeNull();
    expect(store().playlists).toHaveLength(3);
    expect(store().selectedIds).toEqual(['qq:pl-2']);
    expect(store().libraryTotal).toBe(2);
  });

  it('toggles selection on and off', async () => {
    await openWithPlaylists(PLAYLISTS);
    expect(store().selectedIds).toEqual(['qq:pl-2']);
    store().togglePlaylist('qq:pl-1');
    expect(store().selectedIds).toEqual(['qq:pl-2', 'qq:pl-1']);
    store().togglePlaylist('qq:pl-2');
    expect(store().selectedIds).toEqual(['qq:pl-1']);
  });

  it('confirms an import, keeps polling after close, and refreshes the total when done', async () => {
    await openWithPlaylists(PLAYLISTS);
    const confirming = store().confirmImport();
    await flush();
    const post = calls.at(-1);
    expect(post?.method).toBe('POST');
    expect(post?.path).toBe('/api/library/import');
    expect(post?.body).toEqual({ playlistIds: ['qq:pl-2'] });
    expect(store().importing).toBe(true);
    expect(importProgressPercent(store().job)).toBe(0);
    post?.respond({ jobId: 'job-1' }, 202);
    await flush();

    const firstPoll = calls.at(-1);
    expect(firstPoll?.path).toBe('/api/library/import/job-1');
    firstPoll?.respond(
      makeJob({ jobId: 'job-1', status: 'running', totalPlaylists: 2, donePlaylists: 1, importedTracks: 21 }),
    );
    await confirming;
    expect(store().importing).toBe(true);
    expect(importProgressPercent(store().job)).toBe(50);

    store().closeDrawer();
    expect(store().drawerOpen).toBe(false);
    expect(store().importing).toBe(true);

    vi.advanceTimersByTime(500);
    await flush();
    const secondPoll = calls.at(-1);
    expect(secondPoll?.path).toBe('/api/library/import/job-1');
    secondPoll?.respond(
      makeJob({
        jobId: 'job-1',
        status: 'done',
        totalPlaylists: 2,
        donePlaylists: 2,
        importedTracks: 42,
        finishedAt: 2_000,
      }),
    );
    await flush();
    const totalCall = calls.at(-1);
    expect(totalCall?.path).toBe('/api/library');
    totalCall?.respond(libraryBody(42));
    await flush();

    expect(store().importing).toBe(false);
    expect(store().importError).toBeNull();
    expect(store().job?.status).toBe('done');
    expect(importProgressPercent(store().job)).toBe(100);
    expect(store().libraryTotal).toBe(42);
  });

  it('reports partial failure with the partial message and still refreshes the total', async () => {
    await openWithPlaylists(PLAYLISTS);
    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ jobId: 'job-2' }, 202);
    await flush();
    calls.at(-1)?.respond(
      makeJob({
        jobId: 'job-2',
        status: 'done',
        totalPlaylists: 2,
        donePlaylists: 2,
        importedTracks: 21,
        errors: [{ playlistId: 'qq:pl-3', message: '歌单不存在' }],
        finishedAt: 2_000,
      }),
    );
    await flush();
    expect(calls.at(-1)?.path).toBe('/api/library');
    calls.at(-1)?.respond(libraryBody(21));
    await confirming;

    expect(store().importing).toBe(false);
    expect(store().importError).toBe('部分歌单导入失败');
    expect(store().libraryTotal).toBe(21);
  });

  it('reports total failure and still refreshes the total', async () => {
    await openWithPlaylists(PLAYLISTS);
    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ jobId: 'job-3' }, 202);
    await flush();
    calls.at(-1)?.respond(
      makeJob({
        jobId: 'job-3',
        status: 'failed',
        totalPlaylists: 2,
        donePlaylists: 2,
        errors: [
          { playlistId: 'qq:pl-2', message: '未绑定该平台账号' },
          { playlistId: 'qq:pl-3', message: '未绑定该平台账号' },
        ],
        finishedAt: 2_000,
      }),
    );
    await flush();
    expect(calls.at(-1)?.path).toBe('/api/library');
    calls.at(-1)?.respond(libraryBody(0));
    await confirming;

    expect(store().importing).toBe(false);
    expect(store().importError).toBe('导入失败，请稍后重试');
    expect(store().libraryTotal).toBe(0);
  });

  it('maps confirm failures to user-facing messages and never keeps importing stuck', async () => {
    await openWithPlaylists(PLAYLISTS);

    const unauthorized = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ error: { kind: 'notLoggedIn', message: '未绑定该平台账号' } }, 401);
    await unauthorized;
    expect(store().importing).toBe(false);
    expect(store().importError).toBe('请先绑定账号后再导入');
    expect(store().job).toBeNull();

    const offline = store().confirmImport();
    await flush();
    calls.at(-1)?.fail();
    await offline;
    expect(store().importing).toBe(false);
    expect(store().importError).toBe('网络异常，请检查网络后重试');

    const broken = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ error: 'libraryUnavailable', message: 'library unavailable' }, 500);
    await broken;
    expect(store().importing).toBe(false);
    expect(store().importError).toBe('导入失败，请稍后重试');
  });

  it('ignores confirm when nothing is selected', async () => {
    await openWithPlaylists(PLAYLISTS);
    store().togglePlaylist('qq:pl-2');
    const before = calls.length;
    await store().confirmImport();
    expect(calls.length).toBe(before);
    expect(store().importing).toBe(false);
  });

  it('resumes an in-progress job returned by a 409 response', async () => {
    await openWithPlaylists(PLAYLISTS);
    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ error: 'importInProgress', jobId: 'job-9' }, 409);
    await flush();
    const poll = calls.at(-1);
    expect(poll?.path).toBe('/api/library/import/job-9');
    poll?.respond(makeJob({ jobId: 'job-9', status: 'done', totalPlaylists: 1, donePlaylists: 1, finishedAt: 2_000 }));
    await flush();
    expect(calls.at(-1)?.path).toBe('/api/library');
    calls.at(-1)?.respond(libraryBody(3));
    await confirming;
    expect(store().importing).toBe(false);
    expect(store().importError).toBeNull();
    expect(store().libraryTotal).toBe(3);
  });

  it('retries a transient poll failure and finishes the job', async () => {
    await openWithPlaylists(PLAYLISTS);
    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ jobId: 'job-5' }, 202);
    await flush();
    calls.at(-1)?.fail();
    await flush();
    expect(store().importing).toBe(true);
    expect(store().importError).toBe('网络异常，请检查网络后重试');

    vi.advanceTimersByTime(500);
    await flush();
    const retryPoll = calls.at(-1);
    expect(retryPoll?.path).toBe('/api/library/import/job-5');
    retryPoll?.respond(
      makeJob({ jobId: 'job-5', status: 'done', totalPlaylists: 1, donePlaylists: 1, importedTracks: 21, finishedAt: 2_000 }),
    );
    await flush();
    calls.at(-1)?.respond(libraryBody(21));
    await flush();
    await confirming;
    expect(store().importing).toBe(false);
    expect(store().importError).toBeNull();
    expect(store().libraryTotal).toBe(21);
  });

  it('retries a failed total refresh and reports it when it stays unavailable', async () => {
    await openWithPlaylists(PLAYLISTS);
    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ jobId: 'job-6' }, 202);
    await flush();
    calls.at(-1)?.respond(
      makeJob({ jobId: 'job-6', status: 'done', totalPlaylists: 1, donePlaylists: 1, importedTracks: 21, finishedAt: 2_000 }),
    );
    await flush();
    calls.at(-1)?.respond({ error: 'libraryUnavailable' }, 500);
    await flush();
    const retryRefresh = calls.at(-1);
    expect(retryRefresh?.path).toBe('/api/library');
    retryRefresh?.respond(libraryBody(21));
    await confirming;
    expect(store().importError).toBeNull();
    expect(store().libraryTotal).toBe(21);
  });

  it('keeps a fresh total when a slow reload started before the import finished', async () => {
    await openWithPlaylists(PLAYLISTS);
    const reloading = store().loadPlaylists();
    const reloadPlaylists = calls.at(-2);
    const reloadTotal = calls.at(-1);
    expect(reloadPlaylists?.path).toBe('/api/playlists');
    expect(reloadTotal?.path).toBe('/api/library');

    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ jobId: 'job-7' }, 202);
    await flush();
    calls.at(-1)?.respond(
      makeJob({ jobId: 'job-7', status: 'done', totalPlaylists: 1, donePlaylists: 1, importedTracks: 42, finishedAt: 2_000 }),
    );
    await flush();
    calls.at(-1)?.respond(libraryBody(42));
    await confirming;
    expect(store().libraryTotal).toBe(42);

    reloadPlaylists?.respond({ playlists: PLAYLISTS });
    reloadTotal?.respond(libraryBody(0));
    await reloading;
    expect(store().libraryTotal).toBe(42);
    expect(store().wallTracks).toHaveLength(42);
  });

  it('loads the wall snapshot and marks it loaded', async () => {
    const loading = store().loadWall();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe('/api/library');
    expect(store().wallLoaded).toBe(false);
    calls[0]?.respond(libraryBody(3));
    await loading;
    expect(store().wallLoaded).toBe(true);
    expect(store().wallTracks).toHaveLength(3);
    expect(store().wallTracks[0]?.title).toBe('歌曲 0');
    expect(store().libraryTotal).toBe(3);
  });

  it('keeps the previous wall tracks and marks loaded when loadWall fails', async () => {
    const loading = store().loadWall();
    calls[0]?.respond(libraryBody(2));
    await loading;
    const previous = store().wallTracks;

    const failing = store().loadWall();
    calls[1]?.fail();
    await failing;
    expect(store().wallLoaded).toBe(true);
    expect(store().wallTracks).toBe(previous);
    expect(store().libraryTotal).toBe(2);
  });

  it('updates the wall tracks when refreshTotal succeeds', async () => {
    const refreshing = store().refreshTotal();
    expect(calls[0]?.path).toBe('/api/library');
    calls[0]?.respond(libraryBody(4));
    expect(await refreshing).toBe(true);
    expect(store().wallTracks).toHaveLength(4);
    expect(store().libraryTotal).toBe(4);
  });

  it('refreshes the wall in the background while an import is running', async () => {
    await openWithPlaylists(PLAYLISTS, 0);
    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ jobId: 'job-grow' }, 202);
    await flush();
    const poll = calls.at(-1);
    expect(poll?.path).toBe('/api/library/import/job-grow');
    poll?.respond(
      makeJob({ jobId: 'job-grow', status: 'running', totalPlaylists: 2, donePlaylists: 1, importedTracks: 21 }),
    );
    await flush();
    await confirming;

    const background = calls.at(-1);
    expect(background?.path).toBe('/api/library');
    expect(store().importing).toBe(true);
    expect(store().importError).toBeNull();
    expect(store().job?.donePlaylists).toBe(1);

    background?.respond(libraryBody(21));
    await flush();
    expect(store().wallTracks).toHaveLength(21);
    expect(store().libraryTotal).toBe(21);
    expect(store().importing).toBe(true);
    expect(store().importError).toBeNull();
    expect(store().job?.status).toBe('running');

    vi.advanceTimersByTime(500);
    await flush();
    const nextPoll = calls.at(-1);
    expect(nextPoll?.path).toBe('/api/library/import/job-grow');
    const callCount = calls.length;
    nextPoll?.respond(
      makeJob({ jobId: 'job-grow', status: 'running', totalPlaylists: 2, donePlaylists: 1, importedTracks: 21 }),
    );
    await flush();
    expect(calls).toHaveLength(callCount);
    expect(store().job?.status).toBe('running');
  });

  it('ignores a failed background wall refresh during import', async () => {
    await openWithPlaylists(PLAYLISTS, 0);
    const confirming = store().confirmImport();
    await flush();
    calls.at(-1)?.respond({ jobId: 'job-bg-fail' }, 202);
    await flush();
    calls.at(-1)?.respond(
      makeJob({ jobId: 'job-bg-fail', status: 'running', totalPlaylists: 1, donePlaylists: 0, importedTracks: 0 }),
    );
    await flush();
    await confirming;

    vi.advanceTimersByTime(500);
    await flush();
    calls.at(-1)?.respond(
      makeJob({ jobId: 'job-bg-fail', status: 'running', totalPlaylists: 2, donePlaylists: 1, importedTracks: 21 }),
    );
    await flush();
    const background = calls.at(-1);
    expect(background?.path).toBe('/api/library');
    background?.fail();
    await flush();

    expect(store().importError).toBeNull();
    expect(store().importing).toBe(true);
    expect(store().job?.status).toBe('running');

    vi.advanceTimersByTime(500);
    await flush();
    expect(calls.at(-1)?.path).toBe('/api/library/import/job-bg-fail');
  });

  it('keeps the newest wall snapshot when an older request resolves later', async () => {
    const slow = store().loadWall();
    const fast = store().loadWall();
    expect(calls).toHaveLength(2);
    calls[1]?.respond(libraryBody(3));
    await fast;
    expect(store().wallLoaded).toBe(true);
    expect(store().wallTracks).toHaveLength(3);
    expect(store().libraryTotal).toBe(3);

    calls[0]?.respond(libraryBody(1));
    await slow;
    expect(store().wallLoaded).toBe(true);
    expect(store().wallTracks).toHaveLength(3);
    expect(store().libraryTotal).toBe(3);
  });

  it('derives wall tracks synchronously when filter, sort or unplayable visibility changes', async () => {
    const playlists = [
      makePlaylist('qq:pl-1', '通勤', 'created:1'),
      { ...makePlaylist('netease:pl-2', '夜跑', 'collected:2'), provider: 'netease' as const },
    ];
    const tracks: LibraryTrack[] = [
      { ...makeTrack(0), name: 'Gamma' },
      { ...makeTrack(1), name: 'Alpha', playlistOrders: { 'qq:pl-1': 1 } },
      { ...makeTrack(2), name: 'Zeta', playlistOrders: { 'qq:pl-1': 2 } },
      {
        ...makeTrack(3),
        id: 'netease:track:3',
        provider: 'netease',
        name: 'Beta',
        playlistIds: ['netease:pl-2'],
        playlistOrders: { 'netease:pl-2': 0 },
      },
      {
        ...makeTrack(4),
        id: 'qq:track:4',
        name: 'Aaa',
        playable: false,
        playlistIds: ['qq:pl-1'],
        playlistOrders: { 'qq:pl-1': 0 },
      },
    ];
    await openWithLibrary(playlists, tracks);

    expect(store().wallTracks.map((track) => track.id)).toEqual([
      'qq:track:0',
      'qq:track:1',
      'qq:track:2',
      'netease:track:3',
    ]);
    expect(store().libraryTotal).toBe(5);

    store().setSort('title');
    expect(store().wallTracks.map((track) => track.title)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Zeta',
    ]);

    store().setFilter({ kind: 'playlist', playlistId: 'qq:pl-1' });
    expect(store().wallTracks.map((track) => track.id)).toEqual([
      'qq:track:1',
      'qq:track:0',
      'qq:track:2',
    ]);

    store().setFilter({ kind: 'platform', platform: 'netease' });
    expect(store().wallTracks.map((track) => track.id)).toEqual(['netease:track:3']);

    store().setFilter({ kind: 'all' });
    store().setSort('playlist');
    store().setHideUnplayable(false);
    expect(store().wallTracks.map((track) => track.id)).toEqual([
      'qq:track:0',
      'qq:track:4',
      'qq:track:1',
      'qq:track:2',
      'netease:track:3',
    ]);
    expect(store().wallTracks[1]?.playable).toBe(false);
    expect(store().libraryTotal).toBe(5);

    store().setHideUnplayable(true);
    expect(store().wallTracks.map((track) => track.id)).toEqual([
      'qq:track:0',
      'qq:track:1',
      'qq:track:2',
      'netease:track:3',
    ]);
  });

  it('loads playlist options without fetching or changing the wall snapshot', async () => {
    const loading = store().loadWall();
    calls[0].respond(libraryBody(3));
    await loading;
    const before = store().libraryTracks;

    const options = store().loadPlaylistOptions();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.method).toBe('GET');
    expect(calls[1]?.path).toBe('/api/playlists');
    calls[1]?.respond({ playlists: PLAYLISTS });
    await options;

    expect(calls).toHaveLength(2);
    expect(store().libraryTracks).toBe(before);
    expect(store().libraryTotal).toBe(3);
    expect(store().playlists).toHaveLength(3);
    expect(store().wallTracks).toHaveLength(3);
    expect(store().filter).toEqual({ kind: 'all' });
    expect(store().sort).toBe('playlist');
    expect(store().hideUnplayable).toBe(true);
  });

  it('preserves active controls when wall snapshots refresh', async () => {
    const playlists = [
      makePlaylist('qq:pl-1', '通勤', 'created:1'),
      { ...makePlaylist('netease:pl-2', '夜跑', 'collected:2'), provider: 'netease' as const },
    ];
    const firstTracks: LibraryTrack[] = [
      { ...makeTrack(0), name: 'Zeta' },
      { ...makeTrack(1), name: 'Alpha' },
      {
        ...makeTrack(2),
        id: 'netease:track:2',
        provider: 'netease',
        name: 'Beta',
        playlistIds: ['netease:pl-2'],
        playlistOrders: { 'netease:pl-2': 0 },
      },
    ];
    await openWithLibrary(playlists, firstTracks);
    store().setFilter({ kind: 'platform', platform: 'qq' });
    store().setSort('title');
    store().setHideUnplayable(false);

    const reloading = store().loadWall();
    calls.at(-1)?.respond(
      libraryWithTracks([
        { ...makeTrack(0), name: 'Zeta' },
        { ...makeTrack(1), name: 'Alpha' },
        { ...makeTrack(2), name: 'Aardvark', playable: false },
      ]),
    );
    await reloading;
    expect(store().filter).toEqual({ kind: 'platform', platform: 'qq' });
    expect(store().sort).toBe('title');
    expect(store().hideUnplayable).toBe(false);
    expect(store().wallTracks.map((track) => track.title)).toEqual(['Aardvark', 'Alpha', 'Zeta']);

    const refreshing = store().refreshTotal();
    calls.at(-1)?.respond(
      libraryWithTracks([
        { ...makeTrack(0), name: 'Zeta' },
        { ...makeTrack(1), name: 'Alpha' },
        { ...makeTrack(2), name: 'Aardvark', playable: false },
        {
          ...makeTrack(3),
          id: 'netease:track:3',
          provider: 'netease',
          name: 'Beta',
          playlistIds: ['netease:pl-2'],
          playlistOrders: { 'netease:pl-2': 0 },
        },
      ]),
    );
    await refreshing;
    expect(store().filter).toEqual({ kind: 'platform', platform: 'qq' });
    expect(store().sort).toBe('title');
    expect(store().hideUnplayable).toBe(false);
    expect(store().libraryTotal).toBe(4);
    expect(store().wallTracks.map((track) => track.title)).toEqual(['Aardvark', 'Alpha', 'Zeta']);
  });
});
