import { create } from 'zustand';
import type { Playlist } from '../../../shared/src/domain.ts';
import { fetchWallLibrary } from '../wall/data.ts';
import { selectWallTracks } from '../wall/layout.ts';
import type { WallFilter, WallSort, WallTrack } from '../wall/layout.ts';
import { fetchImportJob, fetchPlaylists, startImport } from '../ui/playlist/api.ts';
import type { ImportJob } from '../ui/playlist/api.ts';

export type PlaylistCategory = 'created' | 'collected';

const COLLECTED_PREFIX = 'collected:';
const FAVORITE_KEYWORDS = ['我喜欢', '红心'];

export const IMPORT_POLL_INTERVAL_MS = 500;
const MAX_POLL_RETRIES = 2;
const MAX_TOTAL_RETRIES = 2;

const LOAD_FAILED_MESSAGE = '歌单加载失败，请稍后重试';
const NOT_LOGGED_IN_MESSAGE = '请先绑定账号后再导入';
const NETWORK_FAILED_MESSAGE = '网络异常，请检查网络后重试';
const IMPORT_FAILED_MESSAGE = '导入失败，请稍后重试';
const PARTIAL_FAILED_MESSAGE = '部分歌单导入失败';
const TOTAL_REFRESH_FAILED_MESSAGE = '曲库总数刷新失败，请稍后重试';

export function classifyPlaylist(playlist: Playlist): PlaylistCategory {
  return playlist.remoteId.startsWith(COLLECTED_PREFIX) ? 'collected' : 'created';
}

export function defaultSelectedIds(playlists: Playlist[]): string[] {
  return playlists
    .filter((playlist) => FAVORITE_KEYWORDS.some((keyword) => playlist.name.includes(keyword)))
    .map((playlist) => playlist.id);
}

export function importProgressPercent(job: ImportJob | null): number {
  if (job === null || job.totalPlaylists <= 0) return 0;
  const percent = Math.round((job.donePlaylists / job.totalPlaylists) * 100);
  return Math.min(100, Math.max(0, percent));
}

export interface LibraryStore {
  drawerOpen: boolean;
  loading: boolean;
  playlists: Playlist[];
  loadError: string | null;
  selectedIds: string[];
  job: ImportJob | null;
  importing: boolean;
  importError: string | null;
  libraryTotal: number | null;
  libraryTracks: WallTrack[];
  filter: WallFilter;
  sort: WallSort;
  hideUnplayable: boolean;
  wallTracks: WallTrack[];
  wallLoaded: boolean;
  openDrawer: () => Promise<void>;
  closeDrawer: () => void;
  togglePlaylist: (playlistId: string) => void;
  loadPlaylists: () => Promise<void>;
  loadPlaylistOptions: () => Promise<void>;
  loadWall: () => Promise<void>;
  confirmImport: () => Promise<void>;
  refreshTotal: () => Promise<boolean>;
  setFilter: (filter: WallFilter) => void;
  setSort: (sort: WallSort) => void;
  setHideUnplayable: (hide: boolean) => void;
}

let loadSeq = 0;
let importSeq = 0;
let wallSeq = 0;
let playlistOptionsSeq = 0;
let pollTimer: ReturnType<typeof setTimeout> | undefined;

function clearPollTimer(): void {
  if (pollTimer !== undefined) {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  }
}

function confirmErrorMessage(reason: 'unauthorized' | 'network' | 'other'): string {
  switch (reason) {
    case 'unauthorized':
      return NOT_LOGGED_IN_MESSAGE;
    case 'network':
      return NETWORK_FAILED_MESSAGE;
    case 'other':
      return IMPORT_FAILED_MESSAGE;
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

function jobFailureMessage(job: ImportJob): string | null {
  if (job.status === 'failed') return IMPORT_FAILED_MESSAGE;
  if (job.errors.length > 0) return PARTIAL_FAILED_MESSAGE;
  return null;
}

function importProgressIncreased(previous: ImportJob | null, next: ImportJob): boolean {
  return (
    next.donePlaylists > (previous?.donePlaylists ?? 0) ||
    next.importedTracks > (previous?.importedTracks ?? 0)
  );
}

export const useLibraryStore = create<LibraryStore>()((set, get) => {
  const applyLibraryState = (
    patch: Partial<
      Pick<
        LibraryStore,
        | 'loading'
        | 'loadError'
        | 'playlists'
        | 'selectedIds'
        | 'libraryTracks'
        | 'filter'
        | 'sort'
        | 'hideUnplayable'
        | 'libraryTotal'
        | 'wallLoaded'
      >
    >,
  ): void => {
    const state = get();
    const libraryTracks = patch.libraryTracks ?? state.libraryTracks;
    const filter = patch.filter ?? state.filter;
    const sort = patch.sort ?? state.sort;
    const hideUnplayable = patch.hideUnplayable ?? state.hideUnplayable;
    const playlists = patch.playlists ?? state.playlists;
    const wallTracks = selectWallTracks(libraryTracks, {
      filter,
      sort,
      hideUnplayable,
      playlistIds: playlists.map((playlist) => playlist.id),
    });
    set({ ...patch, wallTracks });
  };

  const refreshTotal = async (): Promise<boolean> => {
    const seq = ++wallSeq;
    for (let attempt = 0; attempt <= MAX_TOTAL_RETRIES; attempt += 1) {
      const result = await fetchWallLibrary();
      if (result.ok) {
        if (seq === wallSeq) {
          applyLibraryState({
            libraryTracks: result.tracks,
            libraryTotal: result.total,
            wallLoaded: true,
          });
        }
        return true;
      }
    }
    if (seq === wallSeq) set({ libraryTotal: null, wallLoaded: true });
    return false;
  };

  const refreshWallSilently = async (): Promise<void> => {
    const seq = ++wallSeq;
    const result = await fetchWallLibrary();
    if (seq !== wallSeq || !result.ok) return;
    applyLibraryState({
      libraryTracks: result.tracks,
      libraryTotal: result.total,
      wallLoaded: true,
    });
  };

  const pollJob = async (jobId: string, seq: number, retries = 0): Promise<void> => {
    if (seq !== importSeq) return;
    const result = await fetchImportJob(jobId);
    if (seq !== importSeq) return;
    if (!result.ok) {
      if (result.reason === 'network' && retries < MAX_POLL_RETRIES) {
        set({ importError: NETWORK_FAILED_MESSAGE });
        pollTimer = setTimeout(() => {
          pollTimer = undefined;
          void pollJob(jobId, seq, retries + 1);
        }, IMPORT_POLL_INTERVAL_MS);
        return;
      }
      set({ importing: false, importError: confirmErrorMessage(result.reason) });
      return;
    }
    const job = result.job;
    const previousJob = get().job;
    set({ job, importError: null });
    if (job.status === 'running') {
      if (importProgressIncreased(previousJob, job)) void refreshWallSilently();
      pollTimer = setTimeout(() => {
        pollTimer = undefined;
        void pollJob(jobId, seq);
      }, IMPORT_POLL_INTERVAL_MS);
      return;
    }
    const totalRefreshed = await refreshTotal();
    if (seq !== importSeq) return;
    set({ importing: false, importError: totalRefreshed ? jobFailureMessage(job) : TOTAL_REFRESH_FAILED_MESSAGE });
  };

  return {
    drawerOpen: false,
    loading: false,
    playlists: [],
    loadError: null,
    selectedIds: [],
    job: null,
    importing: false,
    importError: null,
    libraryTotal: null,
    libraryTracks: [],
    filter: { kind: 'all' },
    sort: 'playlist',
    hideUnplayable: true,
    wallTracks: [],
    wallLoaded: false,
    openDrawer: async () => {
      set({ drawerOpen: true });
      await get().loadPlaylists();
    },
    closeDrawer: () => {
      set({ drawerOpen: false });
    },
    togglePlaylist: (playlistId) => {
      set((state) => {
        const selected = state.selectedIds.includes(playlistId);
        return {
          selectedIds: selected
            ? state.selectedIds.filter((id) => id !== playlistId)
            : [...state.selectedIds, playlistId],
        };
      });
    },
    loadPlaylists: async () => {
      const seq = ++loadSeq;
      const importGeneration = importSeq;
      const wallSnapshotSeq = ++wallSeq;
      const playlistOptionsGeneration = ++playlistOptionsSeq;
      set({ loading: true, loadError: null });
      const [playlistsResult, wallResult] = await Promise.all([fetchPlaylists(), fetchWallLibrary()]);
      if (seq !== loadSeq) return;
      if (!playlistsResult.ok) {
        set({ loading: false, loadError: LOAD_FAILED_MESSAGE, wallLoaded: true });
        return;
      }
      const playlists =
        playlistOptionsGeneration === playlistOptionsSeq
          ? playlistsResult.playlists
          : get().playlists;
      if (importGeneration === importSeq && wallSnapshotSeq === wallSeq && wallResult.ok) {
        applyLibraryState({
          loading: false,
          playlists,
          selectedIds: defaultSelectedIds(playlistsResult.playlists),
          libraryTracks: wallResult.tracks,
          libraryTotal: wallResult.total,
          wallLoaded: true,
        });
        return;
      }
      applyLibraryState({
        loading: false,
        playlists,
        selectedIds: defaultSelectedIds(playlistsResult.playlists),
        wallLoaded: true,
      });
    },
    loadPlaylistOptions: async () => {
      const seq = ++playlistOptionsSeq;
      const result = await fetchPlaylists();
      if (seq !== playlistOptionsSeq || !result.ok) return;
      applyLibraryState({ playlists: result.playlists });
    },
    loadWall: async () => {
      const seq = ++wallSeq;
      const result = await fetchWallLibrary();
      if (seq !== wallSeq) return;
      if (result.ok) {
        applyLibraryState({
          libraryTracks: result.tracks,
          libraryTotal: result.total,
          wallLoaded: true,
        });
        return;
      }
      set({ wallLoaded: true });
    },
    confirmImport: async () => {
      const state = get();
      if (state.importing || state.selectedIds.length === 0) return;
      clearPollTimer();
      const seq = ++importSeq;
      const playlistIds = [...state.selectedIds];
      set({ importing: true, importError: null, job: null });
      const result = await startImport(playlistIds);
      if (seq !== importSeq) return;
      if (!result.ok) {
        set({ importing: false, importError: confirmErrorMessage(result.reason) });
        return;
      }
      set({
        job: {
          jobId: result.jobId,
          status: 'running',
          totalPlaylists: playlistIds.length,
          donePlaylists: 0,
          importedTracks: 0,
          errors: [],
          startedAt: Date.now(),
          finishedAt: null,
        },
      });
      await pollJob(result.jobId, seq);
    },
    refreshTotal: async () => await refreshTotal(),
    setFilter: (filter) => {
      applyLibraryState({ filter });
    },
    setSort: (sort) => {
      applyLibraryState({ sort });
    },
    setHideUnplayable: (hideUnplayable) => {
      applyLibraryState({ hideUnplayable });
    },
  };
});
