import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Account } from '../../shared/src/index.ts';
import type { VaultErrorCode } from '../src/auth/vault.ts';
import { createBrokenVault, isVaultError, openVault, resolveVaultDir, VaultError } from '../src/auth/vault.ts';
import { createAccountsRoute } from '../src/http/accounts.ts';
import { defaultRegistry } from '../src/providers/registry.ts';
import { parseCredential } from '../src/providers/types.ts';

const fixtureAccount: Account = {
  id: 'qq:10001',
  provider: 'qq',
  nickname: '秘密昵称甲乙丙',
  avatarUrl: 'https://fake.invalid/avatar/10001.png',
  vip: true,
  status: 'ok',
  boundAt: 1766220000000,
};

const fixtureCredential = parseCredential('fake-cred:secret-token-9f3a7c1e');

let tempRoot = '';

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'mfr-vault-'));
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

async function expectVaultError(promise: Promise<unknown>, code: VaultErrorCode): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(isVaultError(error)).toBe(true);
    expect(error).toBeInstanceOf(VaultError);
    if (isVaultError(error)) {
      expect(error.code).toBe(code);
      expect(error.name).toBe('VaultError');
      expect(error.message.length).toBeGreaterThan(0);
    }
    return;
  }
  throw new Error(`expected VaultError ${code}`);
}

function containsWindow(haystack: Buffer, secret: string, windowSize: number): boolean {
  for (let index = 0; index + windowSize <= secret.length; index += 1) {
    const window = Buffer.from(secret.slice(index, index + windowSize), 'utf8');
    if (haystack.includes(window)) return true;
  }
  return false;
}

function sealPayload(key: Buffer, plaintext: string): Buffer {
  const header = Buffer.concat([Buffer.from('MFRV', 'ascii'), Buffer.from([0x01])]);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([header, iv, cipher.getAuthTag(), ciphertext]);
}

async function saveFixture(): Promise<{ dir: string; binPath: string; keyPath: string; bin: Buffer; key: Buffer }> {
  const dir = resolveVaultDir(tempRoot);
  const vault = await openVault({ dir });
  await vault.save({ account: fixtureAccount, credential: fixtureCredential });
  const binPath = join(dir, 'vault.bin');
  const keyPath = join(dir, 'vault.key');
  const bin = await readFile(binPath);
  const key = await readFile(keyPath);
  return { dir, binPath, keyPath, bin, key };
}

describe('openVault', () => {
  it('creates a fresh vault with a 32-byte key and no data file', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });

    expect(vault.listAccounts()).toEqual([]);
    expect(vault.getCredential(fixtureAccount.id)).toBeUndefined();
    const key = await readFile(join(dir, 'vault.key'));
    expect(key.length).toBe(32);
    await expect(readFile(join(dir, 'vault.bin'))).rejects.toThrow();
  });

  it('persists an account and credential across reopen and keeps the key', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    await vault.save({ account: fixtureAccount, credential: fixtureCredential });
    const keyBefore = await readFile(join(dir, 'vault.key'));

    const reopened = await openVault({ dir });
    const keyAfter = await readFile(join(dir, 'vault.key'));
    expect(keyAfter.equals(keyBefore)).toBe(true);
    expect(reopened.listAccounts()).toEqual([fixtureAccount]);
    expect(reopened.getCredential(fixtureAccount.id)).toBe(fixtureCredential);

    const listed = reopened.listAccounts();
    listed[0].nickname = 'mutated';
    expect(reopened.listAccounts()[0].nickname).toBe(fixtureAccount.nickname);
  });

  it('updates an existing account in place when the same id is saved again', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    await vault.save({ account: fixtureAccount, credential: fixtureCredential });
    const updatedAccount: Account = { ...fixtureAccount, nickname: '更新后的昵称' };
    const updatedCredential = parseCredential('fake-cred:another-token-42');
    await vault.save({ account: updatedAccount, credential: updatedCredential });

    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toEqual([updatedAccount]);
    expect(reopened.getCredential(fixtureAccount.id)).toBe(updatedCredential);
  });

  it('removes an account and its credential across reopen', async () => {
    const dir = resolveVaultDir(tempRoot);
    const secondAccount: Account = {
      ...fixtureAccount,
      id: 'netease:20002',
      provider: 'netease',
      nickname: '第二个账号',
    };
    const secondCredential = parseCredential('fake-cred:second-token');
    const vault = await openVault({ dir });
    await vault.save({ account: fixtureAccount, credential: fixtureCredential });
    await vault.save({ account: secondAccount, credential: secondCredential });

    await vault.remove(fixtureAccount.id);

    expect(vault.listAccounts()).toEqual([secondAccount]);
    expect(vault.getCredential(fixtureAccount.id)).toBeUndefined();
    expect(vault.getCredential(secondAccount.id)).toBe(secondCredential);

    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toEqual([secondAccount]);
    expect(reopened.getCredential(fixtureAccount.id)).toBeUndefined();
    expect(reopened.getCredential(secondAccount.id)).toBe(secondCredential);
  });

  it('resolves remove for an unknown id and leaves the others intact', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    await vault.save({ account: fixtureAccount, credential: fixtureCredential });

    await expect(vault.remove('qq:missing')).resolves.toBeUndefined();

    expect(vault.listAccounts()).toEqual([fixtureAccount]);
    expect(vault.getCredential(fixtureAccount.id)).toBe(fixtureCredential);
    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toEqual([fixtureAccount]);
    expect(reopened.getCredential(fixtureAccount.id)).toBe(fixtureCredential);
  });

  it('serializes concurrent saves without losing entries', async () => {
    const dir = resolveVaultDir(tempRoot);
    const secondAccount: Account = {
      ...fixtureAccount,
      id: 'netease:20002',
      provider: 'netease',
      nickname: '第二个账号',
    };
    const secondCredential = parseCredential('fake-cred:second-token');
    const vault = await openVault({ dir });
    await Promise.all([
      vault.save({ account: fixtureAccount, credential: fixtureCredential }),
      vault.save({ account: secondAccount, credential: secondCredential }),
    ]);

    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toHaveLength(2);
    expect(reopened.listAccounts()).toEqual(expect.arrayContaining([fixtureAccount, secondAccount]));
    expect(reopened.getCredential(secondAccount.id)).toBe(secondCredential);
    expect(reopened.getCredential(fixtureAccount.id)).toBe(fixtureCredential);
  });

  it('keeps memory unchanged when a disk write fails', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    const blocker = join(dir, 'vault.bin.tmp');
    await mkdir(blocker);
    await expect(vault.save({ account: fixtureAccount, credential: fixtureCredential })).rejects.toThrow();
    expect(vault.listAccounts()).toEqual([]);
    expect(vault.getCredential(fixtureAccount.id)).toBeUndefined();

    await rm(blocker, { recursive: true, force: true });
    await vault.save({ account: fixtureAccount, credential: fixtureCredential });
    await mkdir(blocker);
    const updatedAccount: Account = { ...fixtureAccount, nickname: '写入失败不应生效' };
    await expect(
      vault.save({ account: updatedAccount, credential: parseCredential('fake-cred:updated-token') }),
    ).rejects.toThrow();
    expect(vault.listAccounts()).toEqual([fixtureAccount]);
    expect(vault.getCredential(fixtureAccount.id)).toBe(fixtureCredential);

    await rm(blocker, { recursive: true, force: true });
    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toEqual([fixtureAccount]);
  });

  it('starts empty when vault.bin is absent but vault.key exists', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    await vault.save({ account: fixtureAccount, credential: fixtureCredential });
    await rm(join(dir, 'vault.bin'));

    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toEqual([]);
  });

  it('writes an MFRV encrypted envelope without plaintext fragments', async () => {
    const { bin, key } = await saveFixture();

    expect(bin.subarray(0, 4).toString('ascii')).toBe('MFRV');
    expect(() => JSON.parse(bin.toString('utf8'))).toThrow();
    expect(bin.includes(Buffer.from(fixtureCredential, 'utf8'))).toBe(false);
    expect(containsWindow(bin, fixtureCredential, 4)).toBe(false);
    expect(bin.includes(Buffer.from(fixtureAccount.nickname, 'utf8'))).toBe(false);
    expect(containsWindow(bin, fixtureAccount.nickname, 4)).toBe(false);
    expect(key.includes(Buffer.from(fixtureCredential, 'utf8'))).toBe(false);
    expect(containsWindow(key, fixtureCredential, 4)).toBe(false);
  });

  it('rejects a tampered auth tag as corrupt', async () => {
    const { dir, binPath, bin } = await saveFixture();
    const tampered = Buffer.from(bin);
    const offset = 5 + 12 + 5;
    tampered.writeUInt8(tampered.readUInt8(offset) ^ 0xff, offset);
    await writeFile(binPath, tampered);

    await expectVaultError(openVault({ dir }), 'corrupt');
  });

  it('rejects tampered ciphertext as corrupt', async () => {
    const { dir, binPath, bin } = await saveFixture();
    const tampered = Buffer.from(bin);
    const offset = tampered.length - 1;
    tampered.writeUInt8(tampered.readUInt8(offset) ^ 0xff, offset);
    await writeFile(binPath, tampered);

    await expectVaultError(openVault({ dir }), 'corrupt');
  });

  it('rejects a truncated data file as corrupt', async () => {
    const { dir, binPath } = await saveFixture();
    await writeFile(binPath, Buffer.from('MFRV', 'ascii'));

    await expectVaultError(openVault({ dir }), 'corrupt');
  });

  it('rejects a wrong magic or version byte as corrupt', async () => {
    const { dir, binPath, bin } = await saveFixture();
    const wrongMagic = Buffer.from(bin);
    wrongMagic.writeUInt8(0x58, 0);
    await writeFile(binPath, wrongMagic);
    await expectVaultError(openVault({ dir }), 'corrupt');

    const wrongVersion = Buffer.from(bin);
    wrongVersion.writeUInt8(0x02, 4);
    await writeFile(binPath, wrongVersion);
    await expectVaultError(openVault({ dir }), 'corrupt');
  });

  it('rejects a missing key beside existing data as keyMissing', async () => {
    const { dir, keyPath } = await saveFixture();
    await rm(keyPath);

    await expectVaultError(openVault({ dir }), 'keyMissing');
  });

  it('rejects a wrong-length key as keyCorrupt', async () => {
    const { dir, keyPath } = await saveFixture();
    await writeFile(keyPath, Buffer.alloc(16, 0x07));

    await expectVaultError(openVault({ dir }), 'keyCorrupt');
  });

  it('rejects decrypted JSON that is not a valid entry array as corrupt', async () => {
    const dir = resolveVaultDir(tempRoot);
    await mkdir(dir, { recursive: true });
    const key = randomBytes(32);
    await writeFile(join(dir, 'vault.key'), key);
    const binPath = join(dir, 'vault.bin');
    const invalidAccount = { ...fixtureAccount, provider: 'spotify' };
    const payloads = [
      'not json',
      '{}',
      '[{"account":{},"credential":"x"}]',
      JSON.stringify([{ account: fixtureAccount, credential: '' }]),
      JSON.stringify([{ account: invalidAccount, credential: fixtureCredential }]),
      JSON.stringify([{ account: { ...fixtureAccount, status: 'paused' }, credential: fixtureCredential }]),
      JSON.stringify([{ account: { ...fixtureAccount, boundAt: 'soon' }, credential: fixtureCredential }]),
      JSON.stringify([{ account: fixtureAccount }]),
      '["entry"]',
    ];
    for (const payload of payloads) {
      await writeFile(binPath, sealPayload(key, payload));
      await expectVaultError(openVault({ dir }), 'corrupt');
    }
    await writeFile(binPath, sealPayload(key, '[]'));
    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toEqual([]);
  });
});

describe('createBrokenVault', () => {
  it('throws the stored error from every method', async () => {
    const boom = new Error('vault offline');
    const broken = createBrokenVault(boom);

    expect(() => broken.listAccounts()).toThrow('vault offline');
    expect(() => broken.getCredential('qq:10001')).toThrow('vault offline');
    await expect(broken.save({ account: fixtureAccount, credential: fixtureCredential })).rejects.toBe(boom);
    await expect(broken.remove(fixtureAccount.id)).rejects.toBe(boom);
  });
});

describe('accounts route', () => {
  it('lists accounts without leaking credentials', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    await vault.save({ account: fixtureAccount, credential: fixtureCredential });
    const route = createAccountsRoute({ vault, registry: defaultRegistry, devFakeLogin: false });

    const res = await route.request('/api/accounts');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const text = await res.text();
    expect(text).not.toContain(fixtureCredential);
    expect(text).not.toContain('credential');
    const body: unknown = JSON.parse(text);
    expect(body).toEqual({ accounts: [fixtureAccount] });
  });

  it('returns 500 vaultUnavailable for a corrupt vault without throwing', async () => {
    const route = createAccountsRoute({
      vault: createBrokenVault(new VaultError('corrupt')),
      registry: defaultRegistry,
      devFakeLogin: false,
    });

    const res = await route.request('/api/accounts');
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain(fixtureCredential);
    const body: unknown = JSON.parse(text);
    expect(body).toEqual({ error: 'vaultUnavailable', message: 'vault data is corrupt' });
  });

  it('returns a generic message for a broken vault with a non-vault error', async () => {
    const route = createAccountsRoute({
      vault: createBrokenVault(new Error('secret detail from disk')),
      registry: defaultRegistry,
      devFakeLogin: false,
    });

    const res = await route.request('/api/accounts');
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret detail from disk');
    const body: unknown = JSON.parse(text);
    expect(body).toEqual({ error: 'vaultUnavailable', message: 'vault unavailable' });
  });

  it('runs the fake login and stores the account encrypted when enabled', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    const route = createAccountsRoute({ vault, registry: defaultRegistry, devFakeLogin: true });

    const login = await route.request('/api/dev/fake-login', { method: 'POST' });
    expect(login.status).toBe(200);
    const loginText = await login.text();
    expect(loginText).not.toContain('fake-cred');
    expect(loginText).not.toContain('fake-qr-1');
    const loginBody: unknown = JSON.parse(loginText);
    expect(loginBody).toMatchObject({ account: { id: 'qq:10001', provider: 'qq', nickname: '契约测试账号' } });

    const storedCredential = vault.getCredential('qq:10001');
    expect(storedCredential).toBe('fake-cred:fake-qr-1');

    const list = await route.request('/api/accounts');
    expect(list.status).toBe(200);
    const listText = await list.text();
    expect(listText).toContain('qq:10001');
    expect(listText).toContain('契约测试账号');
    expect(listText).not.toContain('fake-cred');
    const listBody: unknown = JSON.parse(listText);
    expect(listBody).toEqual({ accounts: vault.listAccounts() });

    const bin = await readFile(join(dir, 'vault.bin'));
    expect(bin.subarray(0, 4).toString('ascii')).toBe('MFRV');
    expect(bin.includes(Buffer.from('fake-cred', 'utf8'))).toBe(false);
    expect(bin.includes(Buffer.from('fake-qr-1', 'utf8'))).toBe(false);
    expect(bin.includes(Buffer.from('契约测试账号', 'utf8'))).toBe(false);
    if (storedCredential !== undefined) {
      expect(containsWindow(bin, storedCredential, 4)).toBe(false);
    }

    const reopened = await openVault({ dir });
    expect(reopened.listAccounts()).toEqual(vault.listAccounts());
    expect(reopened.getCredential('qq:10001')).toBe('fake-cred:fake-qr-1');
  });

  it('does not expose the dev fake login route when disabled', async () => {
    const dir = resolveVaultDir(tempRoot);
    const vault = await openVault({ dir });
    const route = createAccountsRoute({ vault, registry: defaultRegistry, devFakeLogin: false });

    const res = await route.request('/api/dev/fake-login', { method: 'POST' });
    expect(res.status).toBe(404);
  });
});
