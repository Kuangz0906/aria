import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { formatCountdown, useAccountsStore } from '../../state/accounts.ts';
import { PlatformIcon } from './icons.tsx';
import './account.css';

const QQ_PROVIDER = 'qq';
const POLL_INTERVAL_MS = 1000;
const CREDENTIAL_NOTE = '登录凭证仅保存在你的本机';
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function providerLabel(provider: string): string {
  if (provider === 'qq') return 'QQ 音乐';
  if (provider === 'netease') return '网易云音乐';
  return provider;
}

export function BindModal() {
  const modalOpen = useAccountsStore((state) => state.modalOpen);
  const login = useAccountsStore((state) => state.login);
  const accounts = useAccountsStore((state) => state.accounts);
  const closeBind = useAccountsStore((state) => state.closeBind);
  const selectProvider = useAccountsStore((state) => state.selectProvider);
  const refreshQr = useAccountsStore((state) => state.refreshQr);
  const retry = useAccountsStore((state) => state.retry);
  const tickAndPoll = useAccountsStore((state) => state.tickAndPoll);
  const dialogRef = useRef<HTMLDivElement>(null);

  const polling = login.phase === 'waiting' || login.phase === 'scanned';

  useEffect(() => {
    if (!polling) return undefined;
    const timer = setInterval(() => {
      void tickAndPoll();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [polling, tickAndPoll]);

  useEffect(() => {
    if (!modalOpen) return undefined;
    const dialog = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const firstFocusable = dialog?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? null;
    (firstFocusable ?? dialog)?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        closeBind();
        return;
      }
      if (event.key !== 'Tab' || dialog === null) return;
      const focusables = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (first === undefined || last === undefined) {
        event.preventDefault();
        return;
      }
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previous !== null && previous.isConnected) previous.focus();
    };
  }, [modalOpen, closeBind]);

  if (!modalOpen) return null;

  const boundQq = accounts.find((account) => account.provider === QQ_PROVIDER);

  const renderBody = (): ReactNode => {
    switch (login.phase) {
      case 'cancelled':
        return (
          <section className="bind-panel">
            <h2 className="bind-title">绑定音乐账号</h2>
            {boundQq !== undefined && <p className="bind-bound">当前已绑定：{boundQq.nickname}</p>}
            <div className="bind-platforms">
              <button type="button" className="bind-platform" onClick={() => void selectProvider(QQ_PROVIDER)}>
                <PlatformIcon provider="qq" />
                <span className="bind-platform__name">{boundQq === undefined ? 'QQ 音乐' : '重新绑定'}</span>
              </button>
              <button type="button" className="bind-platform" disabled>
                <PlatformIcon provider="netease" />
                <span className="bind-platform__name">网易云音乐</span>
                <span className="bind-platform__hint">暂缓</span>
              </button>
            </div>
            <p className="bind-note">{CREDENTIAL_NOTE}</p>
          </section>
        );
      case 'waiting':
      case 'scanned': {
        const scanned = login.phase === 'scanned';
        return (
          <section className="bind-panel">
            <h2 className="bind-title">绑定音乐账号</h2>
            <div className={scanned ? 'bind-qr bind-qr--scanned' : 'bind-qr'}>
              <img className="bind-qr__image" alt="登录二维码" src={login.qr.qrImage} data-qr="visible" />
              {scanned && <div className="bind-qr__overlay">已扫码，请在手机上确认</div>}
            </div>
            {!scanned && <p className="bind-hint">请使用 {providerLabel(login.provider)} App 扫码</p>}
            <p className="bind-timer">
              有效期剩余{' '}
              <span className="bind-countdown" data-countdown>
                {formatCountdown(login.remainingMs)}
              </span>
            </p>
            <p className="bind-note">{CREDENTIAL_NOTE}</p>
          </section>
        );
      }
      case 'success': {
        const { account } = login;
        return (
          <section className="bind-panel">
            <h2 className="bind-title">登录成功</h2>
            <div className="bind-success">
              <PlatformIcon provider={account.provider} size={28} />
              <img className="bind-success__avatar" src={account.avatarUrl} alt="" />
              <div className="bind-success__meta">
                <span className="bind-success__nickname">{account.nickname}</span>
                <span className={account.vip ? 'bind-vip bind-vip--active' : 'bind-vip'}>
                  {account.vip ? '会员' : '普通用户'}
                </span>
              </div>
            </div>
            <p className="bind-note">{CREDENTIAL_NOTE}</p>
          </section>
        );
      }
      case 'expired':
        return (
          <section className="bind-panel">
            <h2 className="bind-title">绑定音乐账号</h2>
            <div className="bind-qr bind-qr--expired" aria-hidden="true">
              <svg className="bind-qr__stale" viewBox="0 0 48 48" width="88" height="88">
                <rect x="4" y="4" width="14" height="14" rx="2" />
                <rect x="30" y="4" width="14" height="14" rx="2" />
                <rect x="4" y="30" width="14" height="14" rx="2" />
                <rect x="26" y="26" width="6" height="6" rx="1" />
                <rect x="36" y="28" width="6" height="8" rx="1" />
                <rect x="28" y="38" width="10" height="6" rx="1" />
              </svg>
            </div>
            <p className="bind-hint">二维码已过期</p>
            <button type="button" className="bind-action" onClick={() => void refreshQr()}>
              刷新二维码
            </button>
            <p className="bind-note">{CREDENTIAL_NOTE}</p>
          </section>
        );
      case 'failed':
        return (
          <section className="bind-panel">
            <h2 className="bind-title">登录失败</h2>
            <p className="bind-error" role="alert">
              {login.message}
            </p>
            <button type="button" className="bind-action" onClick={() => void retry()}>
              重试
            </button>
            <p className="bind-note">{CREDENTIAL_NOTE}</p>
          </section>
        );
      default: {
        const _exhaustive: never = login;
        return _exhaustive;
      }
    }
  };

  return (
    <div className="bind-backdrop">
      <div className="bind-modal" role="dialog" aria-modal="true" aria-label="绑定音乐账号" tabIndex={-1} ref={dialogRef}>
        <button type="button" className="bind-close" aria-label="关闭" onClick={closeBind}>
          <span aria-hidden="true">×</span>
        </button>
        {renderBody()}
      </div>
    </div>
  );
}
