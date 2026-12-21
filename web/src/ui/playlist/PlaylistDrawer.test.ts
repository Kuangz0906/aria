// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, Fragment } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { BindModal } from '../account/BindModal.tsx';
import { useAccountsStore } from '../../state/accounts.ts';
import { useLibraryStore } from '../../state/library.ts';
import { PlaylistDrawer } from './PlaylistDrawer.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  useAccountsStore.setState({ accounts: [], modalOpen: false, login: { phase: 'cancelled' } });
  useLibraryStore.setState({
    drawerOpen: true,
    loading: false,
    playlists: [],
    loadError: null,
    selectedIds: [],
    job: null,
    importing: false,
    importError: null,
    libraryTotal: null,
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

function render(...nodes: ReactNode[]): void {
  act(() => {
    root = createRoot(container as HTMLDivElement);
    root.render(createElement(Fragment, null, ...nodes));
  });
}

describe('PlaylistDrawer', () => {
  it('leaves the drawer open when Escape closes the bind modal above it', () => {
    useAccountsStore.setState({ modalOpen: true });
    render(createElement(BindModal), createElement(PlaylistDrawer));

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(useAccountsStore.getState().modalOpen).toBe(false);
    expect(useLibraryStore.getState().drawerOpen).toBe(true);
  });

  it('closes the drawer on Escape when no bind modal is open', () => {
    render(createElement(PlaylistDrawer));

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(useLibraryStore.getState().drawerOpen).toBe(false);
  });

  it('disables confirm while a load error is shown with a stale selection', () => {
    useLibraryStore.setState({ loadError: '歌单加载失败，请稍后重试', selectedIds: ['qq:pl-1'] });
    render(createElement(PlaylistDrawer));

    const confirm = container?.querySelector('button.confirm-import');
    expect(confirm instanceof HTMLButtonElement && confirm.disabled).toBe(true);
  });
});
