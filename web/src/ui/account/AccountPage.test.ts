// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { useAccountsStore } from '../../state/accounts.ts';
import { AccountPage } from './AccountPage.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ACCOUNT = {
  id: 'qq:10001',
  provider: 'qq' as const,
  nickname: '听歌的人',
  avatarUrl: '',
  vip: true,
  status: 'ok' as const,
  boundAt: 1_000,
};

let container: HTMLDivElement;
let root: Root;
let closeCalls = 0;
let onClose: () => void;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  closeCalls = 0;
  onClose = () => {
    closeCalls += 1;
  };
  useAccountsStore.setState({
    accounts: [],
    modalOpen: false,
    login: { phase: 'cancelled' },
  });
  act(() => {
    root = createRoot(container);
    root.render(createElement(AccountPage, { open: true, onClose }));
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('AccountPage', () => {
  it('shows the guide and opens the bind dialog from the QQ button', () => {
    expect(container.querySelectorAll('.account-steps li')).toHaveLength(4);
    expect(container.textContent).toContain('尚未绑定账号');
    const button = container.querySelector('button.account-login-qq');
    expect(button?.textContent).toContain('绑定 QQ 音乐');

    act(() => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(useAccountsStore.getState().modalOpen).toBe(true);
  });

  it('shows the bound account and relabel the QQ button', () => {
    act(() => {
      useAccountsStore.setState({ accounts: [ACCOUNT] });
    });
    expect(container.textContent).toContain('听歌的人');
    expect(container.querySelector('button.account-login-qq')?.textContent).toContain('重新绑定 QQ 音乐');
  });

  it('closes on Escape only when the bind dialog is not above it', () => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(closeCalls).toBe(1);

    const modal = document.createElement('div');
    modal.className = 'bind-modal';
    document.body.appendChild(modal);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(closeCalls).toBe(1);
    modal.remove();
  });
});
