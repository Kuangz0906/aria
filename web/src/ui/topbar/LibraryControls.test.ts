// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { Playlist } from '../../../../shared/src/domain.ts';
import { useLibraryStore } from '../../state/library.ts';
import { LibraryControls } from './LibraryControls.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function playlist(id: string, provider: Playlist['provider'], name: string): Playlist {
  return {
    id,
    provider,
    accountId: `${provider}:10001`,
    remoteId: `created:${id}`,
    name,
    coverUrl: '',
    trackCount: 2,
    enabled: true,
  };
}

const PLAYLISTS = [
  playlist('qq:pl-1', 'qq', '通勤'),
  playlist('netease:pl-2', 'netease', '夜跑'),
];

function render(): void {
  act(() => {
    root = createRoot(container as HTMLDivElement);
    root.render(createElement(LibraryControls));
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  useLibraryStore.setState({
    playlists: PLAYLISTS,
    filter: { kind: 'all' },
    sort: 'playlist',
    hideUnplayable: true,
    libraryTracks: [],
    wallTracks: [],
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

describe('LibraryControls', () => {
  it('renders accessible filter, sort and hide controls with the documented defaults', () => {
    render();
    const select = container?.querySelector('select[aria-label="筛选曲库"]');
    expect(select).toBeInstanceOf(HTMLSelectElement);
    expect([...(select?.querySelectorAll('option') ?? [])].map((option) => option.textContent)).toEqual([
      '全部',
      'QQ 音乐',
      '网易云',
      '通勤',
      '夜跑',
    ]);
    expect((select as HTMLSelectElement).value).toBe('all');

    const group = container?.querySelector('[role="group"][aria-label="排序方式"]');
    expect(group).not.toBeNull();
    const buttons = [...(group?.querySelectorAll('button') ?? [])];
    expect(buttons.map((button) => [button.textContent, button.getAttribute('aria-pressed')])).toEqual([
      ['按歌单', 'true'],
      ['按歌名', 'false'],
    ]);

    const checkbox = container?.querySelector('input[type="checkbox"][aria-label="隐藏不可播放歌曲"]');
    expect(checkbox).toBeInstanceOf(HTMLInputElement);
    expect((checkbox as HTMLInputElement).checked).toBe(true);
  });

  it('writes filter, sort and hide changes straight into the library store', () => {
    render();
    const select = container?.querySelector('select[aria-label="筛选曲库"]') as HTMLSelectElement;
    act(() => {
      select.value = 'platform:netease';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(useLibraryStore.getState().filter).toEqual({ kind: 'platform', platform: 'netease' });

    act(() => {
      select.value = 'playlist:netease:pl-2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(useLibraryStore.getState().filter).toEqual({
      kind: 'playlist',
      playlistId: 'netease:pl-2',
    });

    const titleButton = [...container!.querySelectorAll('[role="group"] button')].find(
      (button) => button.textContent === '按歌名',
    ) as HTMLButtonElement;
    act(() => {
      titleButton.click();
    });
    expect(useLibraryStore.getState().sort).toBe('title');
    expect(titleButton.getAttribute('aria-pressed')).toBe('true');

    const checkbox = container!.querySelector(
      'input[type="checkbox"][aria-label="隐藏不可播放歌曲"]',
    ) as HTMLInputElement;
    act(() => {
      checkbox.click();
    });
    expect(useLibraryStore.getState().hideUnplayable).toBe(false);
  });

  it('loads playlist options on mount when none are loaded yet', async () => {
    useLibraryStore.setState({ playlists: [] });
    const fetchStub = vi.fn(async () =>
      new Response(JSON.stringify({ playlists: PLAYLISTS }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchStub);

    render();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(String((fetchStub.mock.calls as unknown[][])[0]?.[0])).toBe('/api/playlists');
    expect(useLibraryStore.getState().playlists.map((item) => item.name)).toEqual(['通勤', '夜跑']);
  });
});
