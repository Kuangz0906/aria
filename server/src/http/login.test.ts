import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Account } from '../../../shared/src/index.ts';
import type { Vault } from '../auth/vault.ts';
import { createBrokenVault, openVault, resolveVaultDir } from '../auth/vault.ts';
import { createLoginRoute } from './login.ts';
import { createFakeAdapter } from '../providers/fake.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { createRegistry } from '../providers/registry.ts';
import { parseCredential } from '../providers/types.ts';

let tempRoot = '';
let vaultDir = '';
let registry: ProviderRegistry;

function createTestRegistry(): ProviderRegistry {
  const next = createRegistry();
  next.register('fake', createFakeAdapter());
  next.register('net-fault', createFakeAdapter({ fault: 'network' }));
  next.register('rate-fault', createFakeAdapter({ fault: 'rateLimited' }));
  return next;
}

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'mfr-login-'));
  vaultDir = resolveVaultDir(tempRoot);
  registry = createTestRegistry();
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readField(input: unknown, field: string): unknown {
  if (!isRecord(input) || !(field in input)) {
    throw new Error(`missing field: ${field}`);
  }
  return input[field];
}

function readStringField(input: unknown, field: string): string {
  const value = readField(input, field);
  if (typeof value !== 'string') {
    throw new Error(`expected string field: ${field}`);
  }
  return value;
}

function readNumberField(input: unknown, field: string): number {
  const value = readField(input, field);
  if (typeof value !== 'number') {
    throw new Error(`expected number field: ${field}`);
  }
  return value;
}

async function readJson(res: Response): Promise<unknown> {
  return JSON.parse(await res.text());
}

async function postRaw(route: Hono, path: string, body: string): Promise<Response> {
  return route.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
}

function postLoginQr(route: Hono, payload: unknown): Promise<Response> {
  return postRaw(route, '/api/login/qr', JSON.stringify(payload));
}

async function pollLogin(route: Hono, key: string): Promise<Response> {
  return route.request(`/api/login/qr/${encodeURIComponent(key)}`);
}

async function createQrKey(route: Hono, provider: string): Promise<string> {
  const res = await postLoginQr(route, { provider });
  expect(res.status).toBe(200);
  return readStringField(await readJson(res), 'key');
}

async function completeFakeLogin(route: Hono, key: string): Promise<unknown> {
  const waiting = await pollLogin(route, key);
  expect(waiting.status).toBe(200);
  expect(await readJson(waiting)).toEqual({ status: 'waiting' });
  const scanned = await pollLogin(route, key);
  expect(scanned.status).toBe(200);
  expect(await readJson(scanned)).toEqual({ status: 'scanned' });
  const confirmed = await pollLogin(route, key);
  expect(confirmed.status).toBe(200);
  return readJson(confirmed);
}

function createRoute(vault: Vault, devFakeLogin = true): Hono {
  return createLoginRoute({ vault, registry, devFakeLogin });
}

describe('POST /api/login/qr', () => {
  it('rejects an invalid body with 400 invalidRequest', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault);
    const bodies = ['', 'not json', '{}', '[]', '{"provider":""}', '{"provider":42}', '{"provider":null}'];

    for (const body of bodies) {
      const res = await postRaw(route, '/api/login/qr', body);
      expect(res.status).toBe(400);
      expect(await readJson(res)).toEqual({ error: 'invalidRequest' });
    }
  });

  it('returns 404 providerUnavailable for an unknown provider', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault);

    const res = await postLoginQr(route, { provider: 'missing' });
    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: 'providerUnavailable' });
  });

  it('rejects the fake provider when dev login is disabled', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault, false);

    const res = await postLoginQr(route, { provider: 'fake' });
    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: 'providerUnavailable' });
    expect(vault.listAccounts()).toEqual([]);
  });

  it('keeps the pending login map bounded', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault);
    const keys: string[] = [];
    for (let index = 0; index < 65; index += 1) {
      keys.push(await createQrKey(route, 'fake'));
    }

    const evicted = await pollLogin(route, keys[0]);
    expect(await readJson(evicted)).toEqual({ status: 'expired' });
    const kept = await pollLogin(route, keys[64]);
    expect(await readJson(kept)).toEqual({ status: 'waiting' });
  });

  it('creates a QR login for the fake provider', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault);
    const before = Date.now();

    const res = await postLoginQr(route, { provider: 'fake' });
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(body).toMatchObject({ provider: 'fake' });
    expect(readStringField(body, 'key').length).toBeGreaterThan(0);
    expect(readStringField(body, 'qrImage').length).toBeGreaterThan(0);
    expect(readNumberField(body, 'expiresAt')).toBeGreaterThan(before);
  });

  it('maps provider faults during QR creation', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault);

    const netRes = await postLoginQr(route, { provider: 'net-fault' });
    expect(netRes.status).toBe(502);
    const netBody = await readJson(netRes);
    expect(netBody).toMatchObject({ error: { kind: 'network' } });
    expect(readStringField(readField(netBody, 'error'), 'message').length).toBeGreaterThan(0);

    const rateRes = await postLoginQr(route, { provider: 'rate-fault' });
    expect(rateRes.status).toBe(429);
    const rateBody = await readJson(rateRes);
    expect(rateBody).toMatchObject({ error: { kind: 'rateLimited' } });
    expect(readStringField(readField(rateBody, 'error'), 'message').length).toBeGreaterThan(0);
  });
});

describe('GET /api/login/qr/:key', () => {
  it('walks waiting, scanned, confirmed and stores the account without leaking the credential', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault);
    const key = await createQrKey(route, 'fake');

    const waiting = await pollLogin(route, key);
    expect(waiting.status).toBe(200);
    expect(await readJson(waiting)).toEqual({ status: 'waiting' });

    const scanned = await pollLogin(route, key);
    expect(scanned.status).toBe(200);
    expect(await readJson(scanned)).toEqual({ status: 'scanned' });

    const confirmed = await pollLogin(route, key);
    expect(confirmed.status).toBe(200);
    const text = await confirmed.text();
    expect(text).not.toContain('fake-cred');
    const body: unknown = JSON.parse(text);
    expect(body).toMatchObject({
      status: 'confirmed',
      account: { id: 'qq:10001', provider: 'qq', nickname: '契约测试账号' },
    });

    const account = readField(body, 'account');
    expect(vault.listAccounts()).toEqual([account]);
    expect(vault.getCredential('qq:10001')).toBe(`fake-cred:${key}`);

    const reopened = await openVault({ dir: vaultDir });
    expect(reopened.listAccounts()).toEqual([account]);
    expect(reopened.getCredential('qq:10001')).toBe(`fake-cred:${key}`);

    const after = await pollLogin(route, key);
    expect(after.status).toBe(200);
    expect(await readJson(after)).toEqual({ status: 'expired' });
  });

  it('returns expired for an unknown key', async () => {
    const vault = await openVault({ dir: vaultDir });
    const route = createRoute(vault);

    const res = await pollLogin(route, 'missing-key');
    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({ status: 'expired' });
  });

  it('replaces an existing account of the same provider on confirmation', async () => {
    const vault = await openVault({ dir: vaultDir });
    const oldAccount: Account = {
      id: 'qq:old',
      provider: 'qq',
      nickname: '旧账号',
      avatarUrl: 'https://fake.invalid/avatar/old.png',
      vip: false,
      status: 'ok',
      boundAt: 1766220000000,
    };
    await vault.save({ account: oldAccount, credential: parseCredential('fake-cred:old') });
    const route = createRoute(vault);
    const key = await createQrKey(route, 'fake');

    const body = await completeFakeLogin(route, key);
    expect(body).toMatchObject({ status: 'confirmed', account: { id: 'qq:10001' } });

    const qqAccounts = vault.listAccounts().filter((account) => account.provider === 'qq');
    expect(qqAccounts).toHaveLength(1);
    expect(qqAccounts[0].id).toBe('qq:10001');
    expect(vault.getCredential('qq:old')).toBeUndefined();
    expect(vault.getCredential('qq:10001')).toBe(`fake-cred:${key}`);

    const reopened = await openVault({ dir: vaultDir });
    expect(reopened.listAccounts().map((account) => account.id)).toEqual(['qq:10001']);
    expect(reopened.getCredential('qq:old')).toBeUndefined();
  });

  it('keeps the existing account when saving the confirmed account fails', async () => {
    const oldAccount: Account = {
      id: 'qq:old',
      provider: 'qq',
      nickname: '旧账号',
      avatarUrl: 'https://fake.invalid/avatar/old.png',
      vip: false,
      status: 'ok',
      boundAt: 1766220000000,
    };
    const removed: string[] = [];
    const vault: Vault = {
      listAccounts: () => [oldAccount],
      getCredential: () => undefined,
      save: () => Promise.reject(new Error('disk full')),
      remove: (accountId) => {
        removed.push(accountId);
        return Promise.resolve();
      },
    };
    const route = createLoginRoute({ vault, registry, devFakeLogin: true });
    const key = await createQrKey(route, 'fake');

    const waiting = await pollLogin(route, key);
    expect(await readJson(waiting)).toEqual({ status: 'waiting' });
    const scanned = await pollLogin(route, key);
    expect(await readJson(scanned)).toEqual({ status: 'scanned' });

    const confirmed = await pollLogin(route, key);
    expect(confirmed.status).toBe(500);
    expect(await readJson(confirmed)).toEqual({ error: 'vaultUnavailable', message: 'vault unavailable' });
    expect(removed).toEqual([]);
  });

  it('returns 500 vaultUnavailable when the vault fails during confirmation', async () => {
    const route = createRoute(createBrokenVault(new Error('boom')));
    const key = await createQrKey(route, 'fake');

    const waiting = await pollLogin(route, key);
    expect(await readJson(waiting)).toEqual({ status: 'waiting' });
    const scanned = await pollLogin(route, key);
    expect(await readJson(scanned)).toEqual({ status: 'scanned' });

    const confirmed = await pollLogin(route, key);
    expect(confirmed.status).toBe(500);
    const text = await confirmed.text();
    expect(text).not.toContain('boom');
    expect(text).not.toContain('fake-cred');
    const body: unknown = JSON.parse(text);
    expect(body).toEqual({ error: 'vaultUnavailable', message: 'vault unavailable' });
  });
});
