import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LibraryTrack, Playlist, Provider, Track } from '../../../shared/src/index.ts';

export type LibraryErrorCode = 'corrupt' | 'io';

const LIBRARY_ERROR_MESSAGES: Record<LibraryErrorCode, string> = {
  corrupt: 'library data is corrupt',
  io: 'library storage unavailable',
};

export class LibraryError extends Error {
  readonly code: LibraryErrorCode;

  constructor(code: LibraryErrorCode) {
    super(LIBRARY_ERROR_MESSAGES[code]);
    this.name = 'LibraryError';
    this.code = code;
  }
}

export function isLibraryError(error: unknown): error is LibraryError {
  return error instanceof LibraryError;
}

export interface LibrarySnapshot {
  playlists: Playlist[];
  tracks: LibraryTrack[];
  updatedAt: number;
}

export type RemovePlaylistResult =
  | { status: 'removed'; removedTracks: string[]; library: LibrarySnapshot }
  | { status: 'notFound' };

export interface LibraryStore {
  snapshot(): LibrarySnapshot;
  mergePlaylist(playlist: Playlist, tracks: Track[]): Promise<void>;
  removePlaylist(playlistId: string): Promise<RemovePlaylistResult>;
}

interface LibraryFile {
  version: 1;
  updatedAt: number;
  playlists: Playlist[];
  tracks: LibraryTrack[];
}

type LibraryWrite = (filePath: string, content: string) => Promise<void>;

export interface CreateLibraryStoreOptions {
  filePath: string;
  initial?: LibrarySnapshot;
  now?: () => number;
  write?: LibraryWrite;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProvider(value: unknown): value is Provider {
  return value === 'qq' || value === 'netease';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function parsePlaylist(value: unknown): Playlist | null {
  if (!isRecord(value)) return null;
  const { id, provider, accountId, remoteId, name, coverUrl, trackCount, enabled, lastSyncedAt } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (!isProvider(provider)) return null;
  if (typeof accountId !== 'string') return null;
  if (typeof remoteId !== 'string') return null;
  if (typeof name !== 'string') return null;
  if (typeof coverUrl !== 'string') return null;
  if (!isFiniteNumber(trackCount)) return null;
  if (typeof enabled !== 'boolean') return null;
  const playlist: Playlist = { id, provider, accountId, remoteId, name, coverUrl, trackCount, enabled };
  if (lastSyncedAt !== undefined) {
    if (!isFiniteNumber(lastSyncedAt)) return null;
    playlist.lastSyncedAt = lastSyncedAt;
  }
  return playlist;
}

function parsePlaylistOrders(value: unknown): Record<string, number> | null {
  if (!isRecord(value)) return null;
  const orders: Record<string, number> = {};
  for (const [key, order] of Object.entries(value)) {
    if (!isFiniteNumber(order)) return null;
    orders[key] = order;
  }
  return orders;
}

function hasConsistentMembership(playlistIds: string[], order: number, playlistOrders: Record<string, number>): boolean {
  if (playlistIds.length === 0) return false;
  const unique = new Set(playlistIds);
  if (unique.size !== playlistIds.length) return false;
  if (Object.keys(playlistOrders).length !== unique.size) return false;
  for (const playlistId of playlistIds) {
    if (!Object.hasOwn(playlistOrders, playlistId)) return false;
  }
  return playlistOrders[playlistIds[0]] === order;
}

function parseLibraryTrack(value: unknown): LibraryTrack | null {
  if (!isRecord(value)) return null;
  const { id, provider, remoteId, name, artists, album, coverUrl, durationMs, playable, playlistIds, order, playlistOrders } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (!isProvider(provider)) return null;
  if (typeof remoteId !== 'string') return null;
  if (typeof name !== 'string') return null;
  if (!isStringArray(artists)) return null;
  if (typeof album !== 'string') return null;
  if (typeof coverUrl !== 'string') return null;
  if (!isFiniteNumber(durationMs)) return null;
  if (typeof playable !== 'boolean') return null;
  if (!isStringArray(playlistIds)) return null;
  if (!isFiniteNumber(order)) return null;
  const orders = parsePlaylistOrders(playlistOrders);
  if (orders === null) return null;
  if (!hasConsistentMembership(playlistIds, order, orders)) return null;
  return {
    id,
    provider,
    remoteId,
    name,
    artists: [...artists],
    album,
    coverUrl,
    durationMs,
    playable,
    playlistIds: [...playlistIds],
    order,
    playlistOrders: orders,
  };
}

function parseLibrarySnapshot(input: unknown): LibrarySnapshot {
  if (!isRecord(input)) throw new LibraryError('corrupt');
  const { version, updatedAt, playlists, tracks } = input;
  if (version !== 1) throw new LibraryError('corrupt');
  if (!isFiniteNumber(updatedAt)) throw new LibraryError('corrupt');
  if (!Array.isArray(playlists) || !Array.isArray(tracks)) throw new LibraryError('corrupt');
  const parsedPlaylists: Playlist[] = [];
  for (const item of playlists) {
    const playlist = parsePlaylist(item);
    if (playlist === null) throw new LibraryError('corrupt');
    parsedPlaylists.push(playlist);
  }
  const parsedTracks: LibraryTrack[] = [];
  for (const item of tracks) {
    const track = parseLibraryTrack(item);
    if (track === null) throw new LibraryError('corrupt');
    parsedTracks.push(track);
  }
  return { playlists: parsedPlaylists, tracks: parsedTracks, updatedAt };
}

function copyPlaylist(playlist: Playlist): Playlist {
  return { ...playlist };
}

function copyLibraryTrack(track: LibraryTrack): LibraryTrack {
  return {
    ...track,
    artists: [...track.artists],
    playlistIds: [...track.playlistIds],
    playlistOrders: { ...track.playlistOrders },
  };
}

function copySnapshot(file: LibraryFile): LibrarySnapshot {
  return {
    playlists: file.playlists.map(copyPlaylist),
    tracks: file.tracks.map(copyLibraryTrack),
    updatedAt: file.updatedAt,
  };
}

function toFile(snapshot: LibrarySnapshot | undefined): LibraryFile {
  if (snapshot === undefined) {
    return { version: 1, updatedAt: 0, playlists: [], tracks: [] };
  }
  return {
    version: 1,
    updatedAt: snapshot.updatedAt,
    playlists: snapshot.playlists.map(copyPlaylist),
    tracks: snapshot.tracks.map(copyLibraryTrack),
  };
}

function mergeInto(state: LibraryFile, playlist: Playlist, tracks: Track[], syncedAt: number): LibraryFile {
  const storedPlaylist: Playlist = { ...playlist, lastSyncedAt: syncedAt };
  const hasPlaylist = state.playlists.some((existing) => existing.id === playlist.id);
  const playlists = hasPlaylist
    ? state.playlists.map((existing) => (existing.id === playlist.id ? storedPlaylist : existing))
    : [...state.playlists, storedPlaylist];
  const tracksById = new Map<string, LibraryTrack>();
  for (const existing of state.tracks) {
    tracksById.set(existing.id, existing);
  }
  for (const incoming of tracks) {
    const existing = tracksById.get(incoming.id);
    if (existing === undefined) {
      tracksById.set(incoming.id, {
        id: incoming.id,
        provider: incoming.provider,
        remoteId: incoming.remoteId,
        name: incoming.name,
        artists: [...incoming.artists],
        album: incoming.album,
        coverUrl: incoming.coverUrl,
        durationMs: incoming.durationMs,
        playable: incoming.playable,
        playlistIds: [playlist.id],
        order: incoming.order,
        playlistOrders: { [playlist.id]: incoming.order },
      });
      continue;
    }
    const playlistIds = existing.playlistIds.includes(playlist.id)
      ? [...existing.playlistIds]
      : [...existing.playlistIds, playlist.id];
    const playlistOrders: Record<string, number> = { ...existing.playlistOrders, [playlist.id]: incoming.order };
    tracksById.set(existing.id, {
      id: existing.id,
      provider: incoming.provider,
      remoteId: incoming.remoteId,
      name: incoming.name,
      artists: [...incoming.artists],
      album: incoming.album,
      coverUrl: incoming.coverUrl,
      durationMs: incoming.durationMs,
      playable: incoming.playable,
      playlistIds,
      order: playlistOrders[playlistIds[0]],
      playlistOrders,
    });
  }
  return { version: 1, updatedAt: state.updatedAt, playlists, tracks: [...tracksById.values()] };
}

interface RemoveOutcome {
  next: LibraryFile;
  removedTracks: string[];
}

function removeFrom(state: LibraryFile, playlistId: string): RemoveOutcome | null {
  if (!state.playlists.some((playlist) => playlist.id === playlistId)) return null;
  const playlists = state.playlists.filter((playlist) => playlist.id !== playlistId);
  const tracks: LibraryTrack[] = [];
  const removedTracks: string[] = [];
  for (const track of state.tracks) {
    if (!track.playlistIds.includes(playlistId)) {
      tracks.push(track);
      continue;
    }
    const remainingIds = track.playlistIds.filter((id) => id !== playlistId);
    if (remainingIds.length === 0) {
      removedTracks.push(track.id);
      continue;
    }
    const remainingOrders: Record<string, number> = {};
    for (const id of remainingIds) {
      if (Object.hasOwn(track.playlistOrders, id)) {
        remainingOrders[id] = track.playlistOrders[id];
      }
    }
    tracks.push({
      ...copyLibraryTrack(track),
      playlistIds: remainingIds,
      order: remainingOrders[remainingIds[0]],
      playlistOrders: remainingOrders,
    });
  }
  return { next: { version: 1, updatedAt: state.updatedAt, playlists, tracks }, removedTracks };
}

async function writeAtomic(filePath: string, content: string): Promise<void> {
  const tmpPath = `${filePath}.tmp`;
  try {
    await writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    await rename(tmpPath, filePath);
  } catch {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw new LibraryError('io');
  }
}

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export function createLibraryStore(options: CreateLibraryStoreOptions): LibraryStore {
  const { filePath } = options;
  const now = options.now ?? Date.now;
  const write = options.write ?? writeAtomic;
  let state: LibraryFile = toFile(options.initial);
  let writeChain: Promise<void> = Promise.resolve();

  interface CommitPlan<T> {
    next: LibraryFile;
    value: (committed: LibraryFile) => T;
  }

  function commit<T>(build: (current: LibraryFile) => CommitPlan<T> | null, noneValue: T): Promise<T> {
    const task = writeChain.then(async () => {
      const planned = build(state);
      if (planned === null) return noneValue;
      const next: LibraryFile = { ...planned.next, version: 1, updatedAt: now() };
      try {
        await write(filePath, JSON.stringify(next));
      } catch (error) {
        throw isLibraryError(error) ? error : new LibraryError('io');
      }
      state = next;
      return planned.value(next);
    });
    writeChain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  return {
    snapshot() {
      return copySnapshot(state);
    },
    async mergePlaylist(playlist, tracks) {
      await commit<void>(
        (current) => ({
          next: mergeInto(current, playlist, tracks, now()),
          value: () => undefined,
        }),
        undefined,
      );
    },
    removePlaylist(playlistId) {
      return commit<RemovePlaylistResult>((current) => {
        const outcome = removeFrom(current, playlistId);
        if (outcome === null) return null;
        return {
          next: outcome.next,
          value: (committed) => ({
            status: 'removed',
            removedTracks: outcome.removedTracks,
            library: copySnapshot(committed),
          }),
        };
      }, { status: 'notFound' });
    },
  };
}

export async function openLibrary(options: { dir: string }): Promise<LibraryStore> {
  const { dir } = options;
  try {
    await mkdir(dir, { recursive: true });
  } catch {
    throw new LibraryError('io');
  }
  const filePath = join(dir, 'library.json');
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isMissingFileError(error)) {
      return createLibraryStore({ filePath, initial: { playlists: [], tracks: [], updatedAt: 0 } });
    }
    throw new LibraryError('io');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new LibraryError('corrupt');
  }
  return createLibraryStore({ filePath, initial: parseLibrarySnapshot(parsed) });
}

export function createBrokenLibrary(error: unknown): LibraryStore {
  const failure = isLibraryError(error) ? error : new LibraryError('io');
  return {
    snapshot() {
      throw failure;
    },
    mergePlaylist() {
      return Promise.reject(failure);
    },
    removePlaylist() {
      return Promise.reject(failure);
    },
  };
}

export function resolveLibraryDir(dataDir: string): string {
  return join(dataDir, 'library');
}
