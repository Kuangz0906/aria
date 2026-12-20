import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type { Vault } from './auth/vault.ts';
import { createBrokenVault, isVaultError, openVault, resolveVaultDir } from './auth/vault.ts';
import { createAccountsRoute } from './http/accounts.ts';
import { health } from './http/health.ts';
import { providers } from './http/providers.ts';
import { defaultRegistry } from './providers/registry.ts';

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

const vault = await loadVault();

const app = new Hono();
app.route('/', health);
app.route('/', providers);
app.route(
  '/',
  createAccountsRoute({
    vault,
    registry: defaultRegistry,
    devFakeLogin: process.env.MFR_DEV_FAKE_LOGIN === '1',
  }),
);

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(`MusicFlxRid server listening on http://${HOST}:${info.port}`);
});
