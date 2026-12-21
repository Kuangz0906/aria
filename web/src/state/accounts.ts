import { create } from 'zustand';
import type { Account } from '../../../shared/src/domain.ts';
import { createLoginQr, fetchAccounts, pollLoginQr } from '../ui/account/api.ts';

export type LoginPhase = 'waiting' | 'scanned' | 'success' | 'expired' | 'failed' | 'cancelled';

export interface LoginQr {
  provider: string;
  key: string;
  qrImage: string;
  expiresAt: number;
}

export type LoginState =
  | { phase: 'waiting'; provider: string; qr: LoginQr; remainingMs: number }
  | { phase: 'scanned'; provider: string; qr: LoginQr; remainingMs: number }
  | { phase: 'success'; account: Account }
  | { phase: 'expired'; provider: string }
  | { phase: 'failed'; provider: string; message: string }
  | { phase: 'cancelled' };

export type LoginEvent =
  | { type: 'qrIssued'; qr: LoginQr; now: number }
  | { type: 'tick'; now: number }
  | { type: 'polled'; status: 'waiting' | 'scanned' | 'expired' | 'failed' }
  | { type: 'confirmed'; account: Account }
  | { type: 'failed'; message: string; provider?: string }
  | { type: 'cancel' };

export const initialLoginState: LoginState = { phase: 'cancelled' };

const LOGIN_FAILED_MESSAGE = '登录失败，请重试';
const QR_CREATE_FAILED_MESSAGE = '无法生成二维码，请稍后重试';
const NETWORK_FAILED_MESSAGE = '网络异常，请检查网络后重试';
const POLL_CLOSE_DELAY_MS = 900;

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function stateProvider(state: LoginState): string | null {
  switch (state.phase) {
    case 'waiting':
    case 'scanned':
    case 'expired':
    case 'failed':
      return state.provider;
    case 'success':
    case 'cancelled':
      return null;
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

export function loginReducer(state: LoginState, event: LoginEvent): LoginState {
  switch (event.type) {
    case 'qrIssued': {
      const remaining = event.qr.expiresAt - event.now;
      if (remaining <= 0) return { phase: 'expired', provider: event.qr.provider };
      return { phase: 'waiting', provider: event.qr.provider, qr: event.qr, remainingMs: remaining };
    }
    case 'tick': {
      if (state.phase !== 'waiting' && state.phase !== 'scanned') return state;
      const remaining = state.qr.expiresAt - event.now;
      if (remaining <= 0) return { phase: 'expired', provider: state.provider };
      if (state.phase === 'waiting') {
        return { phase: 'waiting', provider: state.provider, qr: state.qr, remainingMs: remaining };
      }
      return { phase: 'scanned', provider: state.provider, qr: state.qr, remainingMs: remaining };
    }
    case 'polled': {
      if (state.phase !== 'waiting' && state.phase !== 'scanned') return state;
      switch (event.status) {
        case 'waiting':
          return state;
        case 'scanned':
          if (state.phase === 'scanned') return state;
          return { phase: 'scanned', provider: state.provider, qr: state.qr, remainingMs: state.remainingMs };
        case 'expired':
          return { phase: 'expired', provider: state.provider };
        case 'failed':
          return { phase: 'failed', provider: state.provider, message: LOGIN_FAILED_MESSAGE };
        default: {
          const _exhaustive: never = event.status;
          return _exhaustive;
        }
      }
    }
    case 'confirmed': {
      if (state.phase !== 'waiting' && state.phase !== 'scanned') return state;
      return { phase: 'success', account: event.account };
    }
    case 'failed': {
      if (state.phase === 'success') return state;
      const provider = event.provider ?? stateProvider(state);
      if (provider === null) return state;
      return { phase: 'failed', provider, message: event.message };
    }
    case 'cancel':
      return { phase: 'cancelled' };
    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}

export interface AccountsStore {
  accounts: Account[];
  loaded: boolean;
  modalOpen: boolean;
  login: LoginState;
  loadAccounts: () => Promise<void>;
  openBind: () => void;
  closeBind: () => void;
  selectProvider: (provider: string) => Promise<void>;
  refreshQr: () => Promise<void>;
  retry: () => Promise<void>;
  tickAndPoll: () => Promise<void>;
}

let pollInFlightKey: string | null = null;
let loginRequestSeq = 0;
let closeTimer: ReturnType<typeof setTimeout> | undefined;

function clearCloseTimer(): void {
  if (closeTimer !== undefined) {
    clearTimeout(closeTimer);
    closeTimer = undefined;
  }
}

function isActiveQr(state: LoginState, key: string): boolean {
  return (state.phase === 'waiting' || state.phase === 'scanned') && state.qr.key === key;
}

function upsertAccount(accounts: Account[], account: Account): Account[] {
  const exists = accounts.some((item) => item.provider === account.provider);
  if (!exists) return [...accounts, account];
  return accounts.map((item) => (item.provider === account.provider ? account : item));
}

export const useAccountsStore = create<AccountsStore>()((set, get) => {
  const dispatch = (event: LoginEvent): void => {
    set((state) => ({ login: loginReducer(state.login, event) }));
  };

  const startLogin = async (provider: string): Promise<void> => {
    clearCloseTimer();
    const seq = ++loginRequestSeq;
    const result = await createLoginQr(provider);
    if (seq !== loginRequestSeq) return;
    if (result.ok) {
      dispatch({ type: 'qrIssued', qr: result.qr, now: Date.now() });
      return;
    }
    dispatch({ type: 'failed', message: result.message ?? QR_CREATE_FAILED_MESSAGE, provider });
  };

  return {
    accounts: [],
    loaded: false,
    modalOpen: false,
    login: initialLoginState,
    loadAccounts: async () => {
      try {
        const result = await fetchAccounts();
        if (result.ok) set({ accounts: result.accounts, loaded: true });
        else set({ loaded: true });
      } catch {
        set({ loaded: true });
      }
    },
    openBind: () => {
      if (get().modalOpen) return;
      clearCloseTimer();
      set({ modalOpen: true });
    },
    closeBind: () => {
      clearCloseTimer();
      loginRequestSeq += 1;
      set((state) => ({ modalOpen: false, login: loginReducer(state.login, { type: 'cancel' }) }));
    },
    selectProvider: (provider) => startLogin(provider),
    refreshQr: async () => {
      const login = get().login;
      if (login.phase !== 'expired') return;
      await get().selectProvider(login.provider);
    },
    retry: async () => {
      const login = get().login;
      if (login.phase !== 'failed') return;
      await get().selectProvider(login.provider);
    },
    tickAndPoll: async () => {
      set((state) => ({ login: loginReducer(state.login, { type: 'tick', now: Date.now() }) }));
      const current = get().login;
      if (current.phase !== 'waiting' && current.phase !== 'scanned') return;
      const key = current.qr.key;
      if (pollInFlightKey === key) return;
      pollInFlightKey = key;
      try {
        const result = await pollLoginQr(key);
        if (!isActiveQr(get().login, key)) return;
        if (!result.ok) {
          const message = result.kind === 'network' ? NETWORK_FAILED_MESSAGE : (result.message ?? LOGIN_FAILED_MESSAGE);
          dispatch({ type: 'failed', message });
          return;
        }
        if (result.poll.status === 'confirmed') {
          const account = result.poll.account;
          set((state) => ({
            login: loginReducer(state.login, { type: 'confirmed', account }),
            accounts: upsertAccount(state.accounts, account),
          }));
          clearCloseTimer();
          closeTimer = setTimeout(() => {
            closeTimer = undefined;
            useAccountsStore.getState().closeBind();
          }, POLL_CLOSE_DELAY_MS);
          return;
        }
        dispatch({ type: 'polled', status: result.poll.status });
      } finally {
        if (pollInFlightKey === key) pollInFlightKey = null;
      }
    },
  };
});
