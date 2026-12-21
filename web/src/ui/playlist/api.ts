import type { Playlist, Provider } from '../../../../shared/src/domain.ts';

export type ImportJobStatus = 'running' | 'done' | 'failed';

export interface ImportJobError {
  playlistId: string;
  message: string;
}

export interface ImportJob {
  jobId: string;
  status: ImportJobStatus;
  totalPlaylists: number;
  donePlaylists: number;
  importedTracks: number;
  errors: ImportJobError[];
  startedAt: number;
  finishedAt: number | null;
}

export type PlaylistsResult = { ok: true; playlists: Playlist[] } | { ok: false };

export type LibraryTotalResult = { ok: true; total: number } | { ok: false };

export type StartImportResult =
  | { ok: true; jobId: string }
  | { ok: false; reason: 'unauthorized' | 'network' | 'other' };

export type ImportJobResult = { ok: true; job: ImportJob } | { ok: false; reason: 'network' | 'other' };

const LIST_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isProvider(value: unknown): value is Provider {
  return value === 'qq' || value === 'netease';
}

function isJobStatus(value: unknown): value is ImportJobStatus {
  return value === 'running' || value === 'done' || value === 'failed';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parsePlaylist(value: unknown): Playlist | null {
  if (!isRecord(value)) return null;
  const { id, provider, accountId, remoteId, name, coverUrl, trackCount, enabled, lastSyncedAt } = value;
  if (typeof id !== 'string' || !isProvider(provider) || typeof accountId !== 'string') return null;
  if (typeof remoteId !== 'string' || typeof name !== 'string' || typeof coverUrl !== 'string') return null;
  if (!isFiniteNumber(trackCount) || typeof enabled !== 'boolean') return null;
  if (lastSyncedAt === undefined) {
    return { id, provider, accountId, remoteId, name, coverUrl, trackCount, enabled };
  }
  if (!isFiniteNumber(lastSyncedAt)) return null;
  return { id, provider, accountId, remoteId, name, coverUrl, trackCount, enabled, lastSyncedAt };
}

function parseJob(value: unknown): ImportJob | null {
  if (!isRecord(value)) return null;
  const { jobId, status, totalPlaylists, donePlaylists, importedTracks, errors, startedAt, finishedAt } = value;
  if (typeof jobId !== 'string' || !isJobStatus(status)) return null;
  if (!isFiniteNumber(totalPlaylists) || !isFiniteNumber(donePlaylists) || !isFiniteNumber(importedTracks)) {
    return null;
  }
  if (!isUnknownArray(errors) || !isFiniteNumber(startedAt)) return null;
  if (finishedAt !== null && !isFiniteNumber(finishedAt)) return null;
  const parsedErrors: ImportJobError[] = [];
  for (const item of errors) {
    if (!isRecord(item)) return null;
    const { playlistId, message } = item;
    if (typeof playlistId !== 'string' || typeof message !== 'string') return null;
    parsedErrors.push({ playlistId, message });
  }
  return {
    jobId,
    status,
    totalPlaylists,
    donePlaylists,
    importedTracks,
    errors: parsedErrors,
    startedAt,
    finishedAt,
  };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    const body: unknown = await res.json();
    return body;
  } catch {
    return null;
  }
}

export async function fetchPlaylists(): Promise<PlaylistsResult> {
  try {
    const res = await fetch('/api/playlists', { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
    if (!res.ok) return { ok: false };
    const body = await readJson(res);
    if (!isRecord(body)) return { ok: false };
    const rawPlaylists = body.playlists;
    if (!isUnknownArray(rawPlaylists)) return { ok: false };
    const playlists: Playlist[] = [];
    for (const item of rawPlaylists) {
      const playlist = parsePlaylist(item);
      if (playlist !== null) playlists.push(playlist);
    }
    return { ok: true, playlists };
  } catch {
    return { ok: false };
  }
}

export async function fetchLibraryTotal(): Promise<LibraryTotalResult> {
  try {
    const res = await fetch('/api/library', { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) return { ok: false };
    const body = await readJson(res);
    if (!isRecord(body)) return { ok: false };
    if (!isUnknownArray(body.tracks)) return { ok: false };
    return { ok: true, total: body.tracks.length };
  } catch {
    return { ok: false };
  }
}

export async function startImport(playlistIds: string[]): Promise<StartImportResult> {
  try {
    const res = await fetch('/api/library/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlistIds }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await readJson(res);
    if (res.status === 401) return { ok: false, reason: 'unauthorized' };
    if (res.status === 409) {
      if (isRecord(body) && isNonEmptyString(body.jobId)) return { ok: true, jobId: body.jobId };
      return { ok: false, reason: 'other' };
    }
    if (!res.ok) return { ok: false, reason: 'other' };
    if (!isRecord(body) || !isNonEmptyString(body.jobId)) return { ok: false, reason: 'other' };
    return { ok: true, jobId: body.jobId };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

export async function fetchImportJob(jobId: string): Promise<ImportJobResult> {
  try {
    const res = await fetch(`/api/library/import/${encodeURIComponent(jobId)}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: 'other' };
    const job = parseJob(await readJson(res));
    if (job === null) return { ok: false, reason: 'other' };
    return { ok: true, job };
  } catch {
    return { ok: false, reason: 'network' };
  }
}
