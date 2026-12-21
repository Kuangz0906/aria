import { describe, expect, it } from 'vitest';
import type { Account } from '../../../shared/src/domain.ts';
import { formatCountdown, initialLoginState, loginReducer } from './accounts.ts';
import type { LoginQr, LoginState } from './accounts.ts';

const QR: LoginQr = {
  provider: 'qq',
  key: 'qr-key-1',
  qrImage: 'data:image/png;base64,AAAA',
  expiresAt: 120_000,
};

const ACCOUNT: Account = {
  id: 'qq:10001',
  provider: 'qq',
  nickname: '听歌的人',
  avatarUrl: 'data:image/png;base64,BBBB',
  vip: true,
  status: 'ok',
  boundAt: 1_000,
};

function waitingState(now = 60_000): LoginState {
  return loginReducer(initialLoginState, { type: 'qrIssued', qr: QR, now });
}

function scannedState(now = 60_000): LoginState {
  return loginReducer(waitingState(now), { type: 'polled', status: 'scanned' });
}

function expiredState(): LoginState {
  return { phase: 'expired', provider: 'qq' };
}

function failedState(message = '网络异常，请检查网络后重试'): LoginState {
  return { phase: 'failed', provider: 'qq', message };
}

function successState(): LoginState {
  return { phase: 'success', account: ACCOUNT };
}

describe('formatCountdown', () => {
  it('formats zero as 00:00', () => {
    expect(formatCountdown(0)).toBe('00:00');
  });

  it('formats 65000 ms as 01:05', () => {
    expect(formatCountdown(65_000)).toBe('01:05');
  });

  it('pads minutes and seconds to two digits', () => {
    expect(formatCountdown(5_000)).toBe('00:05');
    expect(formatCountdown(600_000)).toBe('10:00');
  });

  it('clamps negative values to 00:00', () => {
    expect(formatCountdown(-1)).toBe('00:00');
    expect(formatCountdown(-90_000)).toBe('00:00');
  });
});

describe('loginReducer qrIssued', () => {
  it('enters waiting with remainingMs from expiresAt minus now', () => {
    const next = loginReducer(initialLoginState, { type: 'qrIssued', qr: QR, now: 60_000 });

    expect(next).toEqual({ phase: 'waiting', provider: 'qq', qr: QR, remainingMs: 60_000 });
  });

  it('enters expired when the qr is already past its expiry', () => {
    const next = loginReducer(initialLoginState, { type: 'qrIssued', qr: QR, now: 120_001 });

    expect(next).toEqual({ phase: 'expired', provider: 'qq' });
  });

  it('enters expired when expiresAt equals now', () => {
    const next = loginReducer(initialLoginState, { type: 'qrIssued', qr: QR, now: 120_000 });

    expect(next).toEqual({ phase: 'expired', provider: 'qq' });
  });

  it('replaces an expired or failed state with a fresh waiting state', () => {
    const fromExpired = loginReducer(expiredState(), { type: 'qrIssued', qr: QR, now: 60_000 });
    const fromFailed = loginReducer(failedState(), { type: 'qrIssued', qr: QR, now: 60_000 });

    expect(fromExpired).toEqual({ phase: 'waiting', provider: 'qq', qr: QR, remainingMs: 60_000 });
    expect(fromFailed).toEqual({ phase: 'waiting', provider: 'qq', qr: QR, remainingMs: 60_000 });
  });
});

describe('loginReducer tick', () => {
  it('decreases remainingMs while waiting', () => {
    const next = loginReducer(waitingState(60_000), { type: 'tick', now: 75_000 });

    expect(next).toEqual({ phase: 'waiting', provider: 'qq', qr: QR, remainingMs: 45_000 });
  });

  it('keeps the scanned phase and decreases remainingMs', () => {
    const next = loginReducer(scannedState(60_000), { type: 'tick', now: 80_000 });

    expect(next).toEqual({ phase: 'scanned', provider: 'qq', qr: QR, remainingMs: 40_000 });
  });

  it('expires when the countdown reaches zero', () => {
    const next = loginReducer(waitingState(60_000), { type: 'tick', now: 120_000 });

    expect(next).toEqual({ phase: 'expired', provider: 'qq' });
  });

  it('expires when ticked past the expiry', () => {
    const next = loginReducer(scannedState(60_000), { type: 'tick', now: 130_000 });

    expect(next).toEqual({ phase: 'expired', provider: 'qq' });
  });

  it('leaves success, expired, failed and cancelled states unchanged', () => {
    const states: LoginState[] = [successState(), expiredState(), failedState(), { phase: 'cancelled' }];

    for (const state of states) {
      expect(loginReducer(state, { type: 'tick', now: 999_999 })).toBe(state);
    }
  });
});

describe('loginReducer polled', () => {
  it('keeps waiting when the poll still reports waiting', () => {
    const state = waitingState(60_000);
    const next = loginReducer(state, { type: 'polled', status: 'waiting' });

    expect(next).toEqual({ phase: 'waiting', provider: 'qq', qr: QR, remainingMs: 60_000 });
  });

  it('moves from waiting to scanned', () => {
    const next = loginReducer(waitingState(60_000), { type: 'polled', status: 'scanned' });

    expect(next).toEqual({ phase: 'scanned', provider: 'qq', qr: QR, remainingMs: 60_000 });
  });

  it('does not regress scanned back to waiting', () => {
    const state = scannedState(60_000);
    const next = loginReducer(state, { type: 'polled', status: 'waiting' });

    expect(next).toEqual({ phase: 'scanned', provider: 'qq', qr: QR, remainingMs: 60_000 });
  });

  it('keeps scanned when the poll reports scanned again', () => {
    const next = loginReducer(scannedState(60_000), { type: 'polled', status: 'scanned' });

    expect(next).toEqual({ phase: 'scanned', provider: 'qq', qr: QR, remainingMs: 60_000 });
  });

  it('moves to expired when the poll reports expired', () => {
    expect(loginReducer(waitingState(), { type: 'polled', status: 'expired' })).toEqual(expiredState());
    expect(loginReducer(scannedState(), { type: 'polled', status: 'expired' })).toEqual(expiredState());
  });

  it('moves to failed with the default message when the poll reports failed', () => {
    expect(loginReducer(waitingState(), { type: 'polled', status: 'failed' })).toEqual(failedState('登录失败，请重试'));
    expect(loginReducer(scannedState(), { type: 'polled', status: 'failed' })).toEqual(failedState('登录失败，请重试'));
  });

  it('leaves success, expired, failed and cancelled states unchanged', () => {
    const states: LoginState[] = [successState(), expiredState(), failedState(), { phase: 'cancelled' }];

    for (const state of states) {
      expect(loginReducer(state, { type: 'polled', status: 'scanned' })).toBe(state);
      expect(loginReducer(state, { type: 'polled', status: 'expired' })).toBe(state);
    }
  });
});

describe('loginReducer confirmed', () => {
  it('moves from waiting to success carrying the account', () => {
    const next = loginReducer(waitingState(), { type: 'confirmed', account: ACCOUNT });

    expect(next).toEqual({ phase: 'success', account: ACCOUNT });
  });

  it('moves from scanned to success carrying the account', () => {
    const next = loginReducer(scannedState(), { type: 'confirmed', account: ACCOUNT });

    expect(next).toEqual({ phase: 'success', account: ACCOUNT });
  });

  it('leaves success, expired, failed and cancelled states unchanged', () => {
    const states: LoginState[] = [successState(), expiredState(), failedState(), { phase: 'cancelled' }];

    for (const state of states) {
      expect(loginReducer(state, { type: 'confirmed', account: ACCOUNT })).toBe(state);
    }
  });
});

describe('loginReducer failed', () => {
  it('moves from waiting to failed with the message', () => {
    const next = loginReducer(waitingState(), { type: 'failed', message: '网络异常，请检查网络后重试' });

    expect(next).toEqual(failedState('网络异常，请检查网络后重试'));
  });

  it('moves from scanned to failed with the message', () => {
    const next = loginReducer(scannedState(), { type: 'failed', message: 'QQ 侧车请求失败' });

    expect(next).toEqual(failedState('QQ 侧车请求失败'));
  });

  it('replaces the message of an existing failed state', () => {
    const next = loginReducer(failedState('旧错误'), { type: 'failed', message: '新错误' });

    expect(next).toEqual(failedState('新错误'));
  });

  it('moves from expired to failed with the recorded provider', () => {
    const next = loginReducer(expiredState(), { type: 'failed', message: '无法生成二维码，请稍后重试' });

    expect(next).toEqual(failedState('无法生成二维码，请稍后重试'));
  });

  it('moves from cancelled to failed when the provider is given', () => {
    const next = loginReducer(initialLoginState, { type: 'failed', message: '无法生成二维码，请稍后重试', provider: 'qq' });

    expect(next).toEqual(failedState('无法生成二维码，请稍后重试'));
  });

  it('leaves success unchanged', () => {
    const state = successState();

    expect(loginReducer(state, { type: 'failed', message: '网络异常' })).toBe(state);
  });

  it('leaves cancelled unchanged when no provider is given', () => {
    const state = initialLoginState;

    expect(loginReducer(state, { type: 'failed', message: '网络异常' })).toBe(state);
  });
});

describe('loginReducer cancel', () => {
  it('cancels from waiting, scanned, expired, failed and success', () => {
    const states: LoginState[] = [waitingState(), scannedState(), expiredState(), failedState(), successState()];

    for (const state of states) {
      expect(loginReducer(state, { type: 'cancel' })).toEqual({ phase: 'cancelled' });
    }
  });

  it('keeps cancelled as cancelled', () => {
    expect(loginReducer(initialLoginState, { type: 'cancel' })).toEqual({ phase: 'cancelled' });
  });
});

describe('loginReducer irrelevant events', () => {
  it('leaves the state reference untouched', () => {
    const cancelled: LoginState = { phase: 'cancelled' };
    const expired = expiredState();
    const failed = failedState();
    const success = successState();

    expect(loginReducer(cancelled, { type: 'tick', now: 1 })).toBe(cancelled);
    expect(loginReducer(cancelled, { type: 'confirmed', account: ACCOUNT })).toBe(cancelled);
    expect(loginReducer(cancelled, { type: 'polled', status: 'failed' })).toBe(cancelled);
    expect(loginReducer(expired, { type: 'tick', now: 1 })).toBe(expired);
    expect(loginReducer(expired, { type: 'polled', status: 'waiting' })).toBe(expired);
    expect(loginReducer(expired, { type: 'confirmed', account: ACCOUNT })).toBe(expired);
    expect(loginReducer(failed, { type: 'polled', status: 'waiting' })).toBe(failed);
    expect(loginReducer(failed, { type: 'confirmed', account: ACCOUNT })).toBe(failed);
    expect(loginReducer(success, { type: 'tick', now: 1 })).toBe(success);
    expect(loginReducer(success, { type: 'failed', message: 'x' })).toBe(success);
  });
});
