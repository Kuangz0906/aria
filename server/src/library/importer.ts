import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Account, Playlist } from '../../../shared/src/index.ts';
import type { Vault } from '../auth/vault.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { Credential, ProviderAdapter } from '../providers/types.ts';
import { isProviderError } from '../providers/types.ts';
import type { LibraryStore } from './store.ts';
import { isLibraryError } from './store.ts';

export interface ImportJobError {
  playlistId: string;
  message: string;
}

export type ImportJobStatus = 'running' | 'done' | 'failed';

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

export type StartImportResult =
  | { status: 'started'; job: ImportJob }
  | { status: 'inProgress'; jobId: string }
  | { status: 'invalidRequest' }
  | { status: 'notLoggedIn'; message: string }
  | { status: 'providerUnavailable' };

export interface LibraryImporter {
  start(playlistIds: string[]): StartImportResult;
  getJob(jobId: string): ImportJob | null;
  whenIdle(): Promise<void>;
}

export interface LibraryImporterOptions {
  vault: Vault;
  registry: ProviderRegistry;
  store: LibraryStore;
  now?: () => number;
  generateId?: () => string;
}

const NOT_LOGGED_IN_MESSAGE = '未绑定该平台账号';
const PLAYLIST_MISSING_MESSAGE = '歌单不存在';
const FALLBACK_ERROR_MESSAGE = '导入失败，请稍后重试';
const MAX_JOBS = 20;

function parsePlaylistIds(playlistIds: string[]): { provider: string; playlistId: string }[] | null {
  if (playlistIds.length === 0) return null;
  const seen = new Set<string>();
  const parsed: { provider: string; playlistId: string }[] = [];
  for (const playlistId of playlistIds) {
    const separator = playlistId.indexOf(':');
    if (separator <= 0 || separator === playlistId.length - 1) return null;
    if (seen.has(playlistId)) continue;
    seen.add(playlistId);
    parsed.push({ provider: playlistId.slice(0, separator), playlistId });
  }
  return parsed;
}

interface RequestedGroup {
  provider: string;
  playlistIds: string[];
}

function groupByProvider(items: { provider: string; playlistId: string }[]): RequestedGroup[] {
  const groups = new Map<string, string[]>();
  for (const item of items) {
    const existing = groups.get(item.provider);
    if (existing === undefined) {
      groups.set(item.provider, [item.playlistId]);
      continue;
    }
    existing.push(item.playlistId);
  }
  return [...groups.entries()].map(([provider, playlistIds]) => ({ provider, playlistIds }));
}

interface ProviderBinding {
  adapter: ProviderAdapter;
  credential: Credential;
}

type BindingResult =
  | { status: 'ok'; binding: ProviderBinding }
  | { status: 'notLoggedIn' }
  | { status: 'providerUnavailable' };

function resolveBinding(provider: string, accounts: Account[], vault: Vault, registry: ProviderRegistry): BindingResult {
  const account = accounts.find((candidate) => candidate.provider === provider && candidate.status === 'ok');
  if (account === undefined) return { status: 'notLoggedIn' };
  const credential = vault.getCredential(account.id);
  if (credential === undefined) return { status: 'notLoggedIn' };
  const adapter = registry.get(provider);
  if (adapter === undefined) return { status: 'providerUnavailable' };
  return { status: 'ok', binding: { adapter, credential } };
}

interface ResolvedGroup {
  playlistIds: string[];
  binding: ProviderBinding;
}

function safeErrorMessage(error: unknown): string {
  if (isProviderError(error) && error.failure.message.length > 0) return error.failure.message;
  if (isLibraryError(error)) return error.message;
  return FALLBACK_ERROR_MESSAGE;
}

function elapsedMsSince(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}

function copyJob(job: ImportJob): ImportJob {
  return { ...job, errors: job.errors.map((entry) => ({ ...entry })) };
}

async function fetchPlaylistMetadata(adapter: ProviderAdapter, credential: Credential): Promise<Map<string, Playlist>> {
  const listed = await adapter.listPlaylists(credential);
  const metadata = new Map<string, Playlist>();
  for (const playlist of listed) {
    metadata.set(playlist.id, playlist);
  }
  return metadata;
}

interface PlaylistContext {
  job: ImportJob;
  metadata: Map<string, Playlist>;
  adapter: ProviderAdapter;
  credential: Credential;
  store: LibraryStore;
}

async function processPlaylist(context: PlaylistContext, playlistId: string): Promise<void> {
  const { job, metadata, adapter, credential, store } = context;
  const playlist = metadata.get(playlistId);
  if (playlist === undefined) {
    job.errors.push({ playlistId, message: PLAYLIST_MISSING_MESSAGE });
    job.donePlaylists += 1;
    return;
  }
  const startedAt = performance.now();
  try {
    const tracks = await adapter.getPlaylistTracks(credential, playlistId);
    await store.mergePlaylist(playlist, tracks);
    job.importedTracks += tracks.length;
    job.donePlaylists += 1;
    console.log(`[library] playlist ${playlistId} ${tracks.length} tracks in ${elapsedMsSince(startedAt)} ms`);
  } catch (error) {
    const message = safeErrorMessage(error);
    job.errors.push({ playlistId, message });
    job.donePlaylists += 1;
    console.log(`[library] playlist ${playlistId} failed in ${elapsedMsSince(startedAt)} ms: ${message}`);
  }
}

async function processGroup(job: ImportJob, group: ResolvedGroup, store: LibraryStore): Promise<void> {
  const { adapter, credential } = group.binding;
  let metadata: Map<string, Playlist>;
  try {
    metadata = await fetchPlaylistMetadata(adapter, credential);
  } catch (error) {
    const message = safeErrorMessage(error);
    for (const playlistId of group.playlistIds) {
      job.errors.push({ playlistId, message });
      job.donePlaylists += 1;
    }
    return;
  }
  const context: PlaylistContext = { job, metadata, adapter, credential, store };
  for (const playlistId of group.playlistIds) {
    await processPlaylist(context, playlistId);
  }
}

function finalizeJob(job: ImportJob, startedAt: number, now: () => number): void {
  job.status = job.errors.length === job.totalPlaylists ? 'failed' : 'done';
  job.finishedAt = now();
  console.log(`[library] import ${job.jobId} ${job.status}: ${job.importedTracks} tracks in ${elapsedMsSince(startedAt)} ms`);
}

async function runJob(job: ImportJob, groups: ResolvedGroup[], store: LibraryStore, now: () => number): Promise<void> {
  const startedAt = performance.now();
  try {
    for (const group of groups) {
      await processGroup(job, group, store);
    }
  } finally {
    finalizeJob(job, startedAt, now);
  }
}

export function createLibraryImporter(options: LibraryImporterOptions): LibraryImporter {
  const { vault, registry, store } = options;
  const now = options.now ?? Date.now;
  const generateId = options.generateId ?? randomUUID;
  const jobs = new Map<string, ImportJob>();
  let active: { jobId: string; completion: Promise<void> } | null = null;

  function pruneJobs(): void {
    while (jobs.size >= MAX_JOBS) {
      let removed = false;
      for (const [jobId, job] of jobs) {
        if (job.status !== 'running') {
          jobs.delete(jobId);
          removed = true;
          break;
        }
      }
      if (!removed) break;
    }
  }

  function start(playlistIds: string[]): StartImportResult {
    if (active !== null) {
      return { status: 'inProgress', jobId: active.jobId };
    }
    const parsed = parsePlaylistIds(playlistIds);
    if (parsed === null) return { status: 'invalidRequest' };
    const accounts = vault.listAccounts();
    const resolved: ResolvedGroup[] = [];
    for (const group of groupByProvider(parsed)) {
      const binding = resolveBinding(group.provider, accounts, vault, registry);
      switch (binding.status) {
        case 'ok':
          resolved.push({ playlistIds: group.playlistIds, binding: binding.binding });
          break;
        case 'notLoggedIn':
          return { status: 'notLoggedIn', message: NOT_LOGGED_IN_MESSAGE };
        case 'providerUnavailable':
          return { status: 'providerUnavailable' };
        default: {
          const exhaustive: never = binding;
          return exhaustive;
        }
      }
    }
    pruneJobs();
    const job: ImportJob = {
      jobId: generateId(),
      status: 'running',
      totalPlaylists: parsed.length,
      donePlaylists: 0,
      importedTracks: 0,
      errors: [],
      startedAt: now(),
      finishedAt: null,
    };
    jobs.set(job.jobId, job);
    const run = async (): Promise<void> => {
      try {
        await runJob(job, resolved, store, now);
      } finally {
        active = null;
      }
    };
    const completion = Promise.resolve()
      .then(run)
      .then(
        () => undefined,
        () => undefined,
      );
    active = { jobId: job.jobId, completion };
    return { status: 'started', job: copyJob(job) };
  }

  return {
    start,
    getJob(jobId) {
      const job = jobs.get(jobId);
      return job === undefined ? null : copyJob(job);
    },
    async whenIdle() {
      while (active !== null) {
        await active.completion;
      }
    },
  };
}
