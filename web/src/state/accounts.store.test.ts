import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '../../../shared/src/domain.ts';

interface PendingCall {
  method: string;
  path: string;
  respond: (body: unknown, status?: number) => void;
}

const calls: PendingCall[] = [];
const realFetch = globalThis.fetch;

function installFetchStub(): void {
  calls.length = 0;
  globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://127.0.0.1');
    const method = init?.method ?? 'GET';
    return new Promise<Response>((resolve) => {
      calls.push({
        method,
        path: url.pathname,
        respond: (body, status = 200) =>
          resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })),
      });
    });
  }) as typeof fetch;
}

const QR_TTL_MS = 60_000;

function qr(key: string, expiresAt: number) {
  return { provider: 'qq', key, qrImage: 'data:image/png;base64,AAAA', expiresAt };
}

const ACCOUNT: Account = {
  id: 'qq:10001',
  provider: 'qq',
  nickname: '听歌的人',
  avatarUrl: 'data:image/png;base64,BBBB',
  vip: true,
  status: 'ok',
  boundAt: 1000,
};

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
}

type StoreModule = typeof import('./accounts.ts');
let storeModule: StoreModule;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  installFetchStub();
  storeModule = await import('./accounts.ts');
  storeModule.useAccountsStore.setState({
    accounts: [],
    loaded: false,
    modalOpen: false,
    login: { phase: 'cancelled' },
  });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

function store() {
  return storeModule.useAccountsStore.getState();
}

describe('accounts store lifecycle', () => {
  it('marks accounts loaded and stores the list after a successful load', async () => {
    const loading = store().loadAccounts();
    expect(store().loaded).toBe(false);
    expect(calls[0]?.path).toBe('/api/accounts');
    calls[0]?.respond({ accounts: [ACCOUNT] });
    await loading;
    expect(store().loaded).toBe(true);
    expect(store().accounts).toEqual([ACCOUNT]);
  });

  it('still marks accounts loaded when the request fails', async () => {
    const loading = store().loadAccounts();
    calls[0]?.respond({ error: 'vaultUnavailable', message: 'vault unavailable' }, 500);
    await loading;
    expect(store().loaded).toBe(true);
    expect(store().accounts).toEqual([]);
  });

  it('auto-closes the modal after success even when openBind fires again', async () => {
    store().openBind();
    const started = store().selectProvider('qq');
    calls[0].respond(qr('k1', Date.now() + QR_TTL_MS));
    await started;

    const polled = store().tickAndPoll();
    calls[1].respond({ status: 'confirmed', account: ACCOUNT });
    await polled;
    expect(store().login.phase).toBe('success');

    store().openBind();
    vi.advanceTimersByTime(900);
    await flush();
    expect(store().modalOpen).toBe(false);
    expect(store().login).toEqual({ phase: 'cancelled' });
  });

  it('polls a new QR while an older poll for another key is still pending', async () => {
    store().openBind();
    const first = store().selectProvider('qq');
    calls[0].respond(qr('k1', Date.now() + QR_TTL_MS));
    await first;

    const stuck = store().tickAndPoll();
    expect(calls[1].path).toBe('/api/login/qr/k1');
    store().closeBind();

    store().openBind();
    const second = store().selectProvider('qq');
    calls[2].respond(qr('k2', Date.now() + QR_TTL_MS));
    await second;

    const next = store().tickAndPoll();
    expect(calls[3].path).toBe('/api/login/qr/k2');
    calls[3].respond({ status: 'waiting' });
    await next;
    expect(store().login.phase).toBe('waiting');

    calls[1].respond({ status: 'waiting' });
    await stuck;
    expect(store().login.phase).toBe('waiting');
  });
});
