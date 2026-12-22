import type { LibraryTrack, Provider } from '../../../shared/src/domain.ts';
import type { WallTrack } from './layout.ts';

const LIBRARY_TIMEOUT_MS = 10_000;
const UNKNOWN_TITLE = '未知歌曲';
const UNKNOWN_ARTIST = '未知歌手';

export type WallLibraryResult =
  | { ok: true; tracks: WallTrack[]; total: number }
  | { ok: false; reason: 'network' | 'other' };

interface WallTrackFields {
  id: string;
  name: string;
  artists: string[];
  provider: Provider;
  coverUrl: string;
  playable: boolean;
  playlistIds: readonly string[];
  playlistOrders: Readonly<Record<string, number>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProvider(value: unknown): value is Provider {
  return value === 'qq' || value === 'netease';
}

function mapTrackFields(track: WallTrackFields): WallTrack {
  const title = track.name.trim();
  const artist = track.artists
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
    .join(' / ');
  return {
    id: track.id,
    title: title.length > 0 ? title : UNKNOWN_TITLE,
    artist: artist.length > 0 ? artist : UNKNOWN_ARTIST,
    platform: track.provider,
    coverUrl: track.coverUrl,
    playable: track.playable,
    playlistIds: [...track.playlistIds],
    playlistOrders: { ...track.playlistOrders },
  };
}

export function toWallTrack(track: LibraryTrack): WallTrack {
  return mapTrackFields(track);
}

export function toWallTracks(tracks: readonly LibraryTrack[]): WallTrack[] {
  return tracks.map(toWallTrack);
}

function parseTrack(value: unknown): WallTrack | null {
  if (!isRecord(value)) return null;
  const { id, name, artists, provider, coverUrl, playable, playlistIds, playlistOrders } = value;
  if (typeof id !== 'string' || typeof name !== 'string') return null;
  if (!Array.isArray(artists) || !artists.every((artist) => typeof artist === 'string')) return null;
  if (!isProvider(provider)) return null;
  if (typeof coverUrl !== 'string') return null;
  if (typeof playable !== 'boolean') return null;
  if (!Array.isArray(playlistIds) || !playlistIds.every((playlistId) => typeof playlistId === 'string')) {
    return null;
  }
  if (!isRecord(playlistOrders)) return null;
  const orders: Record<string, number> = {};
  for (const [playlistId, order] of Object.entries(playlistOrders)) {
    if (typeof order !== 'number' || !Number.isFinite(order)) return null;
    orders[playlistId] = order;
  }
  return mapTrackFields({
    id,
    name,
    artists,
    provider,
    coverUrl,
    playable,
    playlistIds,
    playlistOrders: orders,
  });
}

export function parseWallLibrary(body: unknown): WallTrack[] | null {
  if (!isRecord(body) || !Array.isArray(body.tracks)) return null;
  const tracks: WallTrack[] = [];
  for (const item of body.tracks) {
    const track = parseTrack(item);
    if (track !== null) tracks.push(track);
  }
  return tracks;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

export async function fetchWallLibrary(signal?: AbortSignal): Promise<WallLibraryResult> {
  const timeout = AbortSignal.timeout(LIBRARY_TIMEOUT_MS);
  const requestSignal = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
  try {
    const res = await fetch('/api/library', { signal: requestSignal });
    if (!res.ok) return { ok: false, reason: 'other' };
    let body: unknown;
    try {
      body = await res.json();
    } catch (error) {
      return { ok: false, reason: isAbortError(error) ? 'network' : 'other' };
    }
    const tracks = parseWallLibrary(body);
    if (tracks === null) return { ok: false, reason: 'other' };
    return { ok: true, tracks, total: tracks.length };
  } catch {
    return { ok: false, reason: 'network' };
  }
}
