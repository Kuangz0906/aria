import type { Account, Provider } from '../../../../shared/src/domain.ts';
import type { LoginQr } from '../../state/accounts.ts';

export type PollStatus = 'waiting' | 'scanned' | 'expired' | 'failed';

export type LoginPoll = { status: PollStatus } | { status: 'confirmed'; account: Account };

export type AccountsResult = { ok: true; accounts: Account[] } | { ok: false };

export type CreateQrResult = { ok: true; qr: LoginQr } | { ok: false; message: string | null };

export type PollQrResult =
  | { ok: true; poll: LoginPoll }
  | { ok: false; kind: 'http'; message: string | null }
  | { ok: false; kind: 'network' };

const CREATE_TIMEOUT_MS = 15_000;
const POLL_TIMEOUT_MS = 8_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isProvider(value: unknown): value is Provider {
  return value === 'qq' || value === 'netease';
}

function isPollStatus(value: unknown): value is PollStatus {
  return value === 'waiting' || value === 'scanned' || value === 'expired' || value === 'failed';
}

function parseAccount(value: unknown): Account | null {
  if (!isRecord(value)) return null;
  const { id, provider, nickname, avatarUrl, vip, status, boundAt } = value;
  if (typeof id !== 'string' || !isProvider(provider)) return null;
  if (typeof nickname !== 'string' || typeof avatarUrl !== 'string' || typeof vip !== 'boolean') return null;
  if (typeof boundAt !== 'number') return null;
  if (status !== 'ok' && status !== 'reloginRequired') return null;
  return { id, provider, nickname, avatarUrl, vip, status, boundAt };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function containsNonAscii(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0x7f) return true;
  }
  return false;
}

export function extractErrorMessage(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const error = body.error;
  if (isRecord(error) && isNonEmptyString(error.message)) return error.message;
  if (isNonEmptyString(body.message)) return body.message;
  if (isNonEmptyString(error) && containsNonAscii(error)) return error;
  return null;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    const body: unknown = await res.json();
    return body;
  } catch {
    return null;
  }
}

export async function fetchAccounts(): Promise<AccountsResult> {
  try {
    const res = await fetch('/api/accounts');
    if (!res.ok) return { ok: false };
    const body = await readJson(res);
    if (!isRecord(body)) return { ok: false };
    const rawAccounts = body.accounts;
    if (!isUnknownArray(rawAccounts)) return { ok: false };
    const accounts: Account[] = [];
    for (const item of rawAccounts) {
      const account = parseAccount(item);
      if (account !== null) accounts.push(account);
    }
    return { ok: true, accounts };
  } catch {
    return { ok: false };
  }
}

export async function createLoginQr(provider: string): Promise<CreateQrResult> {
  try {
    const res = await fetch('/api/login/qr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider }),
      signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
    });
    const body = await readJson(res);
    if (!res.ok) return { ok: false, message: extractErrorMessage(body) };
    if (!isRecord(body)) return { ok: false, message: null };
    const { provider: qrProvider, key, qrImage, expiresAt } = body;
    if (typeof qrProvider !== 'string' || typeof key !== 'string' || typeof qrImage !== 'string') {
      return { ok: false, message: null };
    }
    if (typeof expiresAt !== 'number') return { ok: false, message: null };
    return { ok: true, qr: { provider: qrProvider, key, qrImage, expiresAt } };
  } catch {
    return { ok: false, message: null };
  }
}

export async function pollLoginQr(key: string): Promise<PollQrResult> {
  try {
    const res = await fetch(`/api/login/qr/${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
    const body = await readJson(res);
    if (!res.ok) return { ok: false, kind: 'http', message: extractErrorMessage(body) };
    if (!isRecord(body)) return { ok: false, kind: 'http', message: null };
    const { status } = body;
    if (status === 'confirmed') {
      const account = parseAccount(body.account);
      if (account === null) return { ok: false, kind: 'http', message: null };
      return { ok: true, poll: { status: 'confirmed', account } };
    }
    if (isPollStatus(status)) return { ok: true, poll: { status } };
    return { ok: false, kind: 'http', message: null };
  } catch {
    return { ok: false, kind: 'network' };
  }
}
