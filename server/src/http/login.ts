import { Hono } from 'hono';
import type { Vault } from '../auth/vault.ts';
import { VaultError } from '../auth/vault.ts';
import { FAKE_PROVIDER_ID } from '../providers/fake.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { ProviderError } from '../providers/types.ts';

export interface LoginRouteDeps {
  vault: Vault;
  registry: ProviderRegistry;
  devFakeLogin: boolean;
}

interface PendingLogin {
  provider: string;
  expiresAt: number;
}

const MAX_PENDING = 64;

type LoginErrorStatus = 401 | 422 | 429 | 500 | 502;

type LoginErrorBody = { error: { kind: string; message: string } };

function errorBody(error: unknown): { status: LoginErrorStatus; body: LoginErrorBody } {
  if (error instanceof ProviderError) {
    const failure = error.failure;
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
  return { status: 500, body: { error: { kind: 'network', message: '登录服务内部错误' } } };
}

function readProvider(input: unknown): string | null {
  if (typeof input !== 'object' || input === null || !('provider' in input)) {
    return null;
  }
  const provider = input.provider;
  if (typeof provider !== 'string' || provider.length === 0) {
    return null;
  }
  return provider;
}

export function createLoginRoute(deps: LoginRouteDeps): Hono {
  const app = new Hono();
  const pending = new Map<string, PendingLogin>();

  const prunePending = (now: number): void => {
    for (const [key, entry] of pending) {
      if (entry.expiresAt <= now) pending.delete(key);
    }
    while (pending.size >= MAX_PENDING) {
      const oldest = pending.keys().next().value;
      if (oldest === undefined) break;
      pending.delete(oldest);
    }
  };

  app.post('/api/login/qr', async (c) => {
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return c.json({ error: 'invalidRequest' }, 400);
    }
    const provider = readProvider(input);
    if (provider === null) {
      return c.json({ error: 'invalidRequest' }, 400);
    }
    if (provider === FAKE_PROVIDER_ID && !deps.devFakeLogin) {
      return c.json({ error: 'providerUnavailable' }, 404);
    }
    try {
      const adapter = deps.registry.get(provider);
      if (adapter === undefined) {
        return c.json({ error: 'providerUnavailable' }, 404);
      }
      const qr = await adapter.createLoginQr();
      prunePending(Date.now());
      pending.set(qr.key, { provider, expiresAt: qr.expiresAt });
      return c.json({ provider, key: qr.key, qrImage: qr.qrImage, expiresAt: qr.expiresAt }, 200);
    } catch (error) {
      const mapped = errorBody(error);
      return c.json(mapped.body, mapped.status);
    }
  });

  app.get('/api/login/qr/:key', async (c) => {
    const key = c.req.param('key');
    const entry = pending.get(key);
    if (entry === undefined) {
      return c.json({ status: 'expired' }, 200);
    }
    const provider = entry.provider;
    try {
      const adapter = deps.registry.get(provider);
      if (adapter === undefined) {
        pending.delete(key);
        return c.json({ error: 'providerUnavailable' }, 404);
      }
      const polled = await adapter.pollLoginQr(key);
      switch (polled.status) {
        case 'confirmed': {
          const account = await adapter.getProfile(polled.credential);
          try {
            await deps.vault.save({ account, credential: polled.credential });
            for (const existing of deps.vault.listAccounts()) {
              if (existing.provider === account.provider && existing.id !== account.id) {
                await deps.vault.remove(existing.id);
              }
            }
          } catch (error) {
            const message = error instanceof VaultError ? error.message : 'vault unavailable';
            return c.json({ error: 'vaultUnavailable', message }, 500);
          }
          pending.delete(key);
          return c.json({ status: 'confirmed', account }, 200);
        }
        case 'expired':
        case 'failed':
          pending.delete(key);
          return c.json({ status: polled.status }, 200);
        case 'waiting':
        case 'scanned':
          return c.json({ status: polled.status }, 200);
        default: {
          const exhaustive: never = polled;
          return exhaustive;
        }
      }
    } catch (error) {
      const mapped = errorBody(error);
      return c.json(mapped.body, mapped.status);
    }
  });

  return app;
}
