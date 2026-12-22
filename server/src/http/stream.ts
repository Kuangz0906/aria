import { Hono } from 'hono';
import type { Quality } from '../../../shared/src/index.ts';
import type { Vault } from '../auth/vault.ts';
import { isVaultError } from '../auth/vault.ts';
import type { LibrarySnapshot, LibraryStore } from '../library/store.ts';
import { isLibraryError } from '../library/store.ts';
import { createStreamUrlCache } from '../playback/url-cache.ts';
import type { StreamUrlCache } from '../playback/url-cache.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { Credential, ProviderFailure } from '../providers/types.ts';
import { isProviderError } from '../providers/types.ts';

export interface StreamRouteDeps {
  store: LibraryStore;
  vault: Vault;
  registry: ProviderRegistry;
  cache?: StreamUrlCache;
  now?: () => number;
}

type ProviderErrorStatus = 401 | 422 | 429 | 502;

interface ProviderErrorBody {
  error: { kind: ProviderFailure['kind']; message: string };
}

const QUALITY_FALLBACKS: Record<Quality, readonly Quality[]> = {
  auto: ['auto'],
  hires: ['hires', 'lossless', 'high', 'standard'],
  lossless: ['lossless', 'high', 'standard'],
  high: ['high', 'standard'],
  standard: ['standard'],
};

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

function isQuality(value: unknown): value is Quality {
  return (
    value === 'auto' ||
    value === 'standard' ||
    value === 'high' ||
    value === 'lossless' ||
    value === 'hires'
  );
}

function readQuality(text: string): Quality | null {
  if (text.trim().length === 0) return 'auto';
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  if (!('quality' in input) || input.quality === undefined) return 'auto';
  return isQuality(input.quality) ? input.quality : null;
}

function libraryUnavailableMessage(error: unknown): string {
  return isLibraryError(error) ? error.message : 'library unavailable';
}

function vaultUnavailableMessage(error: unknown): string {
  return isVaultError(error) ? error.message : 'vault unavailable';
}

function notLoggedInBody(): { error: { kind: 'notLoggedIn'; message: string } } {
  return { error: { kind: 'notLoggedIn', message: '请先绑定账号' } };
}

export function createStreamRoute(deps: StreamRouteDeps): Hono {
  const app = new Hono();
  const cache = deps.cache ?? createStreamUrlCache(deps.now === undefined ? {} : { now: deps.now });

  app.post('/api/tracks/:id/stream', async (c) => {
    const quality = readQuality(await c.req.text());
    if (quality === null) {
      return c.json({ error: 'invalidRequest' }, 400);
    }
    const trackId = c.req.param('id');

    let snapshot: LibrarySnapshot;
    try {
      snapshot = deps.store.snapshot();
    } catch (error) {
      return c.json({ error: 'libraryUnavailable', message: libraryUnavailableMessage(error) }, 500);
    }
    const track = snapshot.tracks.find((candidate) => candidate.id === trackId);
    if (track === undefined) {
      return c.json({ error: 'trackNotFound' }, 404);
    }
    if (!track.playable) {
      return c.json({ error: { kind: 'unplayable', message: '该歌曲不可播放' } }, 422);
    }

    let credential: Credential | undefined;
    try {
      const account = deps.vault
        .listAccounts()
        .find((candidate) => candidate.provider === track.provider && candidate.status === 'ok');
      if (account === undefined) {
        return c.json(notLoggedInBody(), 401);
      }
      credential = deps.vault.getCredential(account.id);
    } catch (error) {
      return c.json({ error: 'vaultUnavailable', message: vaultUnavailableMessage(error) }, 500);
    }
    if (credential === undefined) {
      return c.json(notLoggedInBody(), 401);
    }

    const adapter = deps.registry.get(track.provider);
    if (adapter === undefined) {
      return c.json({ error: 'providerUnavailable' }, 404);
    }

    const cached = cache.get(track.id, quality);
    if (cached !== null) {
      return c.json(cached, 200);
    }

    const candidates = QUALITY_FALLBACKS[quality];
    let error: unknown;
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      if (candidate === undefined) continue;
      try {
        const stream = await adapter.getStreamUrl(credential, track.id, candidate);
        cache.set(track.id, quality, stream);
        return c.json(stream, 200);
      } catch (caught) {
        error = caught;
        const canFallBack =
          index < candidates.length - 1 &&
          isProviderError(caught) &&
          caught.failure.kind === 'unplayable';
        if (!canFallBack) break;
      }
    }
    if (isProviderError(error)) {
      const mapped = mapProviderError(error.failure);
      return c.json(mapped.body, mapped.status);
    }
    return c.json({ error: { kind: 'network', message: '取流失败，请稍后重试' } }, 502);
  });

  return app;
}
