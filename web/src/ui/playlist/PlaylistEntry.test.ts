// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { useAccountsStore } from '../../state/accounts.ts';
import { useLibraryStore } from '../../state/library.ts';
import { PlaylistEntry } from './PlaylistEntry.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ACCOUNT = {
  id: 'qq:10001',
  provider: 'qq' as const,
  nickname: '听歌的人',
  avatarUrl: '',
  vip: false,
  status: 'ok' as const,
  boundAt: 1_000,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));
  useAccountsStore.setState({ accounts: [], modalOpen: false, login: { phase: 'cancelled' } });
  useLibraryStore.setState({
    drawerOpen: false,
    loading: false,
    playlists: [],
    loadError: null,
    selectedIds: [],
    job: null,
    importing: false,
    importError: null,
    libraryTotal: null,
  });
  act(() => {
    root = createRoot(container);
    root.render(createElement(PlaylistEntry));
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

function render(): void {
  act(() => {
    root.render(createElement(PlaylistEntry));
  });
}

describe('PlaylistEntry', () => {
  it('is hidden until an account is bound', () => {
    expect(container.querySelector('button.playlist-entry')).toBeNull();
  });

  it('opens the drawer when clicked after an account is bound', () => {
    act(() => {
      useAccountsStore.setState({ accounts: [ACCOUNT] });
    });
    render();
    const button = container.querySelector('button.playlist-entry');
    expect(button?.getAttribute('aria-label')).toBe('歌单导入');

    act(() => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(useLibraryStore.getState().drawerOpen).toBe(true);
  });

  it('is hidden while the drawer is already open', () => {
    act(() => {
      useAccountsStore.setState({ accounts: [ACCOUNT] });
      useLibraryStore.setState({ drawerOpen: true });
    });
    render();
    expect(container.querySelector('button.playlist-entry')).toBeNull();
  });
});
