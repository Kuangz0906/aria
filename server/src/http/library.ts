import { Hono } from 'hono';
import type { Playlist } from '../../../shared/src/index.ts';
import type { Vault } from '../auth/vault.ts';
import { isVaultError } from '../auth/vault.ts';
import { createLibraryImporter } from '../library/importer.ts';
import type { LibraryImporter } from '../library/importer.ts';
import type { LibraryStore } from '../library/store.ts';
import { isLibraryError } from '../library/store.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { ProviderFailure } from '../providers/types.ts';
import { isProviderError } from '../providers/types.ts';

export interface LibraryRouteDeps {
  store: LibraryStore;
  vault: Vault;
  registry: ProviderRegistry;
  importer?: LibraryImporter;
}

type ProviderErrorStatus = 401 | 422 | 429 | 502;

interface ProviderErrorBody {
  error: { kind: ProviderFailure['kind']; message: string };
}

function mapProviderError(failure: ProviderFailure): { status: ProviderErrorStatus; body: ProviderErrorBody } {
  switch (failure.kind) {
    case 'notLoggedIn':
      return { status: 401, body: { error: { kind: 'notLoggedIn', message: failure.message } } };
    case 'unplayable':
      return { status: 422, body: { error: { kind: 'unplayable', message: failure.message } } };
    case 'rateLimited':
      return { status: 429, body: { error: { kind: 'rateLimited', message: failure.message } } };
    case 'network':
      return { status: 502, body: { error: { kind: 'network', message: failure.message } } };
    default: {
      const exhaustive: never = failure;
      return exhaustive;
    }
  }
}

function readPlaylistIds(input: unknown): string[] | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  if (!('playlistIds' in input)) return null;
  const value = input.playlistIds;
  if (!Array.isArray(value) || value.length === 0) return null;
  const playlistIds: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    playlistIds.push(item);
  }
  return playlistIds;
}

async function listBoundPlaylists(vault: Vault, registry: ProviderRegistry): Promise<Playlist[]> {
  const playlists: Playlist[] = [];
  for (const account of vault.listAccounts()) {
    if (account.status !== 'ok') continue;
    const credential = vault.getCredential(account.id);
    if (credential === undefined) continue;
    const adapter = registry.get(account.provider);
    if (adapter === undefined) continue;
    const listed = await adapter.listPlaylists(credential);
    for (const playlist of listed) {
      playlists.push(playlist);
    }
  }
  return playlists;
}

function libraryUnavailableMessage(error: unknown): string {
  return isLibraryError(error) ? error.message : 'library unavailable';
}

function vaultUnavailableMessage(error: unknown): string {
  return isVaultError(error) ? error.message : 'vault unavailable';
}

export function createLibraryRoute(deps: LibraryRouteDeps): Hono {
  const app = new Hono();
  const importer =
    deps.importer ?? createLibraryImporter({ vault: deps.vault, registry: deps.registry, store: deps.store });

  app.get('/api/library', (c) => {
    try {
      const { playlists, tracks, updatedAt } = deps.store.snapshot();
      return c.json({ playlists, tracks, updatedAt }, 200);
    } catch (error) {
      return c.json({ error: 'libraryUnavailable', message: libraryUnavailableMessage(error) }, 500);
    }
  });

  app.post('/api/library/import', async (c) => {
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return c.json({ error: 'invalidRequest' }, 400);
    }
    const playlistIds = readPlaylistIds(input);
    if (playlistIds === null) {
      return c.json({ error: 'invalidRequest' }, 400);
    }
    try {
      deps.store.snapshot();
    } catch (error) {
      return c.json({ error: 'libraryUnavailable', message: libraryUnavailableMessage(error) }, 500);
    }
    try {
      const result = importer.start(playlistIds);
      switch (result.status) {
        case 'started':
          return c.json({ jobId: result.job.jobId }, 202);
        case 'inProgress':
          return c.json({ error: 'importInProgress', jobId: result.jobId }, 409);
        case 'invalidRequest':
          return c.json({ error: 'invalidRequest' }, 400);
        case 'notLoggedIn':
          return c.json({ error: { kind: 'notLoggedIn', message: result.message } }, 401);
        case 'providerUnavailable':
          return c.json({ error: 'providerUnavailable' }, 404);
        default: {
          const exhaustive: never = result;
          return exhaustive;
        }
      }
    } catch (error) {
      if (isProviderError(error)) {
        const mapped = mapProviderError(error.failure);
        return c.json(mapped.body, mapped.status);
      }
      if (isLibraryError(error)) {
        return c.json({ error: 'libraryUnavailable', message: error.message }, 500);
      }
      return c.json({ error: 'vaultUnavailable', message: vaultUnavailableMessage(error) }, 500);
    }
  });

  app.get('/api/library/import/:jobId', (c) => {
    const job = importer.getJob(c.req.param('jobId'));
    if (job === null) {
      return c.json({ error: 'jobNotFound' }, 404);
    }
    return c.json(job, 200);
  });

  app.delete('/api/library/playlists/:playlistId', async (c) => {
    try {
      const result = await deps.store.removePlaylist(c.req.param('playlistId'));
      switch (result.status) {
        case 'removed':
          return c.json({ removedTracks: result.removedTracks, library: result.library }, 200);
        case 'notFound':
          return c.json({ error: 'playlistNotFound' }, 404);
        default: {
          const exhaustive: never = result;
          return exhaustive;
        }
      }
    } catch (error) {
      return c.json({ error: 'libraryUnavailable', message: libraryUnavailableMessage(error) }, 500);
    }
  });

  app.get('/api/playlists', async (c) => {
    try {
      const playlists = await listBoundPlaylists(deps.vault, deps.registry);
      return c.json({ playlists }, 200);
    } catch (error) {
      if (isProviderError(error)) {
        const mapped = mapProviderError(error.failure);
        return c.json(mapped.body, mapped.status);
      }
      return c.json({ error: 'vaultUnavailable', message: vaultUnavailableMessage(error) }, 500);
    }
  });

  return app;
}
