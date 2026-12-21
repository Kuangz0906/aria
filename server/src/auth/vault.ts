import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Account, Provider } from '../../../shared/src/index.ts';
import type { Credential } from '../providers/types.ts';
import { isCredential } from '../providers/types.ts';

export interface VaultEntry {
  account: Account;
  credential: Credential;
}

export type VaultErrorCode = 'corrupt' | 'keyMissing' | 'keyCorrupt';

const VAULT_ERROR_MESSAGES: Record<VaultErrorCode, string> = {
  corrupt: 'vault data is corrupt',
  keyMissing: 'vault key is missing',
  keyCorrupt: 'vault key is corrupt',
};

export class VaultError extends Error {
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode) {
    super(VAULT_ERROR_MESSAGES[code]);
    this.name = 'VaultError';
    this.code = code;
  }
}

export function isVaultError(error: unknown): error is VaultError {
  return error instanceof VaultError;
}

export interface Vault {
  listAccounts(): Account[];
  getCredential(accountId: string): Credential | undefined;
  save(entry: VaultEntry): Promise<void>;
  remove(accountId: string): Promise<void>;
}

const KEY_BYTES = 32;
const MAGIC_BYTES = Buffer.from('MFRV', 'ascii');
const VERSION = 0x01;
const HEADER_BYTES = MAGIC_BYTES.length + 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MIN_DATA_BYTES = HEADER_BYTES + IV_BYTES + TAG_BYTES;

type AccountStatus = Account['status'];

function isProvider(value: unknown): value is Provider {
  return value === 'qq' || value === 'netease';
}

function isAccountStatus(value: unknown): value is AccountStatus {
  return value === 'ok' || value === 'reloginRequired';
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null;
}

function isUnknownArray(input: unknown): input is unknown[] {
  return Array.isArray(input);
}

function parseAccount(value: unknown): Account | null {
  if (!isRecord(value)) return null;
  const { id, provider, nickname, avatarUrl, vip, status, boundAt } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (!isProvider(provider)) return null;
  if (typeof nickname !== 'string') return null;
  if (typeof avatarUrl !== 'string') return null;
  if (typeof vip !== 'boolean') return null;
  if (!isAccountStatus(status)) return null;
  if (typeof boundAt !== 'number' || !Number.isFinite(boundAt)) return null;
  return { id, provider, nickname, avatarUrl, vip, status, boundAt };
}

function parseCredentialField(value: unknown): Credential | null {
  if (typeof value !== 'string' || !isCredential(value)) return null;
  return value;
}

function parseEntry(value: unknown): VaultEntry | null {
  if (!isRecord(value)) return null;
  const account = parseAccount(value.account);
  const credential = parseCredentialField(value.credential);
  if (account === null || credential === null) return null;
  return { account, credential };
}

function parseEntries(input: unknown): VaultEntry[] {
  if (!isUnknownArray(input)) throw new VaultError('corrupt');
  const entries: VaultEntry[] = [];
  for (const item of input) {
    const entry = parseEntry(item);
    if (entry === null) throw new VaultError('corrupt');
    entries.push(entry);
  }
  return entries;
}

function encryptEntries(entries: VaultEntry[], key: Buffer): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC_BYTES.copy(header, 0);
  header[HEADER_BYTES - 1] = VERSION;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(entries), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([header, iv, tag, ciphertext]);
}

async function decryptEntries(dataPath: string, key: Buffer): Promise<VaultEntry[]> {
  const raw = await readFile(dataPath);
  if (raw.length < MIN_DATA_BYTES) throw new VaultError('corrupt');
  if (!raw.subarray(0, MAGIC_BYTES.length).equals(MAGIC_BYTES)) throw new VaultError('corrupt');
  if (raw.at(HEADER_BYTES - 1) !== VERSION) throw new VaultError('corrupt');
  const header = raw.subarray(0, HEADER_BYTES);
  const iv = raw.subarray(HEADER_BYTES, HEADER_BYTES + IV_BYTES);
  const tag = raw.subarray(HEADER_BYTES + IV_BYTES, HEADER_BYTES + IV_BYTES + TAG_BYTES);
  const ciphertext = raw.subarray(HEADER_BYTES + IV_BYTES + TAG_BYTES);
  let plaintext: string;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    plaintext = decrypted.toString('utf8');
  } catch {
    throw new VaultError('corrupt');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext);
  } catch {
    throw new VaultError('corrupt');
  }
  return parseEntries(parsed);
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function writeAtomic(filePath: string, data: Buffer): Promise<void> {
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, data, { mode: 0o600 });
  await rename(tmpPath, filePath);
}

function copyEntry(entry: VaultEntry): VaultEntry {
  return { account: { ...entry.account }, credential: entry.credential };
}

function createVault(options: { entries: Map<string, VaultEntry>; key: Buffer; dataPath: string }): Vault {
  const { entries, key, dataPath } = options;
  let writeChain: Promise<void> = Promise.resolve();

  function persist(update: (next: Map<string, VaultEntry>) => void): Promise<void> {
    const run = writeChain.then(async () => {
      const next = new Map(entries);
      update(next);
      const snapshot = [...next.values()].map(copyEntry);
      await writeAtomic(dataPath, encryptEntries(snapshot, key));
      entries.clear();
      for (const [id, stored] of next) {
        entries.set(id, stored);
      }
    });
    writeChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  return {
    listAccounts() {
      return [...entries.values()].map((entry) => ({ ...entry.account }));
    },
    getCredential(accountId) {
      return entries.get(accountId)?.credential;
    },
    save(entry) {
      return persist((next) => {
        next.set(entry.account.id, copyEntry(entry));
      });
    },
    remove(accountId) {
      if (!entries.has(accountId)) {
        return Promise.resolve();
      }
      return persist((next) => {
        next.delete(accountId);
      });
    },
  };
}

export async function openVault(options: { dir: string }): Promise<Vault> {
  const { dir } = options;
  await mkdir(dir, { recursive: true });
  const keyPath = join(dir, 'vault.key');
  const dataPath = join(dir, 'vault.bin');
  const keyExists = await fileExists(keyPath);
  const dataExists = await fileExists(dataPath);
  let key: Buffer;
  if (keyExists) {
    const rawKey = await readFile(keyPath);
    if (rawKey.length !== KEY_BYTES) throw new VaultError('keyCorrupt');
    key = rawKey;
  } else if (dataExists) {
    throw new VaultError('keyMissing');
  } else {
    key = randomBytes(KEY_BYTES);
    await writeFile(keyPath, key, { mode: 0o600 });
  }
  const entries = new Map<string, VaultEntry>();
  if (dataExists) {
    for (const entry of await decryptEntries(dataPath, key)) {
      entries.set(entry.account.id, entry);
    }
  }
  return createVault({ entries, key, dataPath });
}

export function createBrokenVault(error: unknown): Vault {
  return {
    listAccounts() {
      throw error;
    },
    getCredential() {
      throw error;
    },
    async save() {
      throw error;
    },
    async remove() {
      throw error;
    },
  };
}

export function resolveVaultDir(dataDir: string): string {
  return join(dataDir, 'vault');
}
