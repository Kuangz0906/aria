import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type { Vault } from './auth/vault.ts';
import { createBrokenVault, isVaultError, openVault, resolveVaultDir } from './auth/vault.ts';
import {
  openCoverCache,
  parseCoverCacheMaxBytes,
  resolveCoverCacheDir,
} from './cache/cover-cache.ts';
import type { CoverDiskCache } from './cache/cover-cache.ts';
import { createAccountsRoute } from './http/accounts.ts';
import { createCoverRoute } from './http/cover.ts';
import { health } from './http/health.ts';
import { createLibraryRoute } from './http/library.ts';
import { createLoginRoute } from './http/login.ts';
import { providers } from './http/providers.ts';
import { createStreamRoute } from './http/stream.ts';
import type { LibraryStore } from './library/store.ts';
import { createBrokenLibrary, isLibraryError, openLibrary, resolveLibraryDir } from './library/store.ts';
import { createStreamUrlCache } from './playback/url-cache.ts';
import { createFakeAdapter } from './providers/fake.ts';
import type { ProviderRegistry } from './providers/registry.ts';
import { createRegistry, defaultRegistry } from './providers/registry.ts';
import { warmQqSidecar } from './providers/qq/index.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.MFR_SERVER_PORT ?? 8787);
const dataDir = process.env.MFR_DATA_DIR ?? fileURLToPath(new URL('../../data', import.meta.url));

async function loadVault(): Promise<Vault> {
  const startedAt = performance.now();
  try {
    const vault = await openVault({ dir: resolveVaultDir(dataDir) });
    const elapsedMs = performance.now() - startedAt;
    console.log(`[vault] loaded in ${elapsedMs.toFixed(1)} ms (${vault.listAccounts().length} accounts)`);
    return vault;
  } catch (error) {
    const code = isVaultError(error) ? error.code : 'unknown';
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[vault] failed to load: ${code}: ${message}`);
    return createBrokenVault(error);
  }
}

async function loadLibrary(): Promise<LibraryStore> {
  const startedAt = performance.now();
  try {
    const store = await openLibrary({ dir: resolveLibraryDir(dataDir) });
    const snapshot = store.snapshot();
    const elapsedMs = performance.now() - startedAt;
    console.log(
      `[library] loaded in ${elapsedMs.toFixed(1)} ms (${snapshot.playlists.length} playlists, ${snapshot.tracks.length} tracks)`,
    );
    return store;
  } catch (error) {
    const code = isLibraryError(error) ? error.code : 'unknown';
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[library] failed to load: ${code}: ${message}`);
    return createBrokenLibrary(error);
  }
}

async function loadCoverCache(maxBytes: number): Promise<CoverDiskCache | undefined> {
  if (maxBytes === 0) return undefined;
  const startedAt = performance.now();
  try {
    const cache = await openCoverCache({ dir: resolveCoverCacheDir(dataDir), maxBytes });
    const stats = cache.stats();
    const elapsedMs = performance.now() - startedAt;
    const bytes = (stats.bytes / (1024 * 1024)).toFixed(1);
    const limit = (stats.maxBytes / (1024 * 1024)).toFixed(0);
    console.log(
      `[cover-cache] loaded in ${elapsedMs.toFixed(1)} ms (${stats.entries} entries, ${bytes}/${limit} MiB)`,
    );
    return cache;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[cover-cache] failed to load: ${message}`);
    return undefined;
  }
}

const vault = await loadVault();
const libraryStore = await loadLibrary();
const coverCache = await loadCoverCache(
  parseCoverCacheMaxBytes(process.env.MFR_COVER_CACHE_MAX_BYTES),
);
const devFakeLogin = process.env.MFR_DEV_FAKE_LOGIN === '1';
const allowLoopbackCovers =
  process.env.MFR_DEV_COVER_ALLOW_LOOPBACK === '1' && process.env.NODE_ENV !== 'production';
const registry = buildRegistry(devFakeLogin);

function buildRegistry(devMode: boolean): ProviderRegistry {
  if (!devMode) return defaultRegistry;
  const devRegistry = createRegistry();
  const fake = createFakeAdapter();
  devRegistry.register('fake', fake);
  devRegistry.register('qq', fake);
  return devRegistry;
}

const app = new Hono();
app.route('/', health);
app.route('/', createCoverRoute({ cache: coverCache, allowLoopback: allowLoopbackCovers }));
app.route('/', providers);
app.route('/', createLoginRoute({ vault, registry, devFakeLogin }));
app.route('/', createLibraryRoute({ store: libraryStore, vault, registry }));
app.route(
  '/',
  createStreamRoute({ store: libraryStore, vault, registry, cache: createStreamUrlCache() }),
);
app.route(
  '/',
  createAccountsRoute({
    vault,
    registry,
    devFakeLogin,
  }),
);

const WARM_TIMEOUT_MS = 8_000;

async function warmBeforeListen(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, WARM_TIMEOUT_MS);
    timer.unref();
  });
  try {
    await Promise.race([
      warmQqSidecar().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[qq] sidecar warm-up failed: ${message}`);
      }),
      timeout,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

if (!devFakeLogin) {
  await warmBeforeListen();
}

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(`Aria server listening on http://${HOST}:${info.port}`);
});
