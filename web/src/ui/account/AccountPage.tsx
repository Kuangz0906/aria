import { useEffect, useRef } from 'react';
import { useAccountsStore } from '../../state/accounts.ts';
import { PlatformIcon } from './icons.tsx';
import './account.css';

const QQ_PROVIDER = 'qq';

export interface AccountPageProps {
  open: boolean;
  onClose: () => void;
}

export function AccountPage({ open, onClose }: AccountPageProps) {
  const accounts = useAccountsStore((state) => state.accounts);
  const login = useAccountsStore((state) => state.login);
  const openBind = useAccountsStore((state) => state.openBind);
  const closeRef = useRef<HTMLButtonElement>(null);
  const boundQq = accounts.find((account) => account.provider === QQ_PROVIDER);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('.bind-modal') !== null) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previous !== null && previous.isConnected) previous.focus();
    };
  }, [open, onClose]);

  useEffect(() => {
    if (open && login.phase === 'success') onClose();
  }, [open, login.phase, onClose]);

  if (!open) return null;

  return (
    <div className="account-page-backdrop">
      <div className="account-page" role="dialog" aria-modal="true" aria-label="账号与登录">
        <header className="account-page__header">
          <div>
            <h1 className="account-page__title">账号与登录</h1>
            <p className="account-page__subtitle">绑定自己的音乐账号，把歌单带进墙面</p>
          </div>
          <button type="button" className="account-page__close" aria-label="关闭账号界面" onClick={onClose} ref={closeRef}>
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <div className="account-page__body">
          <section className="account-page__section">
            <h2 className="account-page__section-title">当前账号</h2>
            {boundQq === undefined ? (
              <p className="account-page__empty">尚未绑定账号</p>
            ) : (
              <div className="account-page__account">
                <PlatformIcon provider={boundQq.provider} />
                <img className="account-page__avatar" src={boundQq.avatarUrl} alt="" />
                <div className="account-page__account-meta">
                  <span className="account-page__nickname">{boundQq.nickname}</span>
                  <span className="account-page__account-state">
                    {boundQq.provider === QQ_PROVIDER ? 'QQ 音乐' : '网易云音乐'} · {boundQq.vip ? '会员' : '普通用户'}
                  </span>
                </div>
              </div>
            )}
          </section>

          <section className="account-page__section">
            <h2 className="account-page__section-title">登录平台</h2>
            <div className="account-page__platforms">
              <button type="button" className="account-login-qq" onClick={() => void openBind()}>
                <PlatformIcon provider="qq" />
                <span className="account-login__name">{boundQq === undefined ? '绑定 QQ 音乐' : '重新绑定 QQ 音乐'}</span>
                <span className="account-login__hint">扫码登录</span>
              </button>
              <div className="account-login-qq account-login--disabled" aria-disabled="true">
                <PlatformIcon provider="netease" />
                <span className="account-login__name">网易云音乐</span>
                <span className="account-login__hint">暂缓</span>
              </div>
            </div>
          </section>

          <section className="account-page__section account-page__section--wide">
            <h2 className="account-page__section-title">使用说明</h2>
            <ol className="account-steps">
              <li>
                <span className="account-steps__index">1</span>
                <span>绑定 QQ 音乐账号，扫码后凭证只保存在本机。</span>
              </li>
              <li>
                <span className="account-steps__index">2</span>
                <span>登录后勾选要导入的歌单，墙面会显示导入进度。</span>
              </li>
              <li>
                <span className="account-steps__index">3</span>
                <span>导入完成后，点选墙上的卡片即可播放。</span>
              </li>
              <li>
                <span className="account-steps__index">4</span>
                <span>拖动墙面滑块环顾卡片，点击右上角账号可随时重新绑定。</span>
              </li>
            </ol>
          </section>
        </div>

        <p className="account-page__note">登录凭证仅保存在你的本机，不会上传到任何服务器。</p>
      </div>
    </div>
  );
}
