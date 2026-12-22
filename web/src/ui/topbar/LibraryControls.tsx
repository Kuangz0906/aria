import { useEffect } from 'react';
import type { ChangeEvent } from 'react';
import { useLibraryStore } from '../../state/library.ts';
import type { WallFilter } from '../../wall/layout.ts';
import './topbar.css';

function filterValue(filter: WallFilter): string {
  switch (filter.kind) {
    case 'all':
      return 'all';
    case 'platform':
      return `platform:${filter.platform}`;
    case 'playlist':
      return `playlist:${filter.playlistId}`;
    default: {
      const exhaustive: never = filter;
      return exhaustive;
    }
  }
}

function parseFilterValue(value: string): WallFilter {
  if (value === 'platform:qq') return { kind: 'platform', platform: 'qq' };
  if (value === 'platform:netease') return { kind: 'platform', platform: 'netease' };
  if (value.startsWith('playlist:')) {
    return { kind: 'playlist', playlistId: value.slice('playlist:'.length) };
  }
  return { kind: 'all' };
}

export function LibraryControls() {
  const filter = useLibraryStore((state) => state.filter);
  const sort = useLibraryStore((state) => state.sort);
  const hideUnplayable = useLibraryStore((state) => state.hideUnplayable);
  const playlists = useLibraryStore((state) => state.playlists);
  const setFilter = useLibraryStore((state) => state.setFilter);
  const setSort = useLibraryStore((state) => state.setSort);
  const setHideUnplayable = useLibraryStore((state) => state.setHideUnplayable);
  const loadPlaylistOptions = useLibraryStore((state) => state.loadPlaylistOptions);

  useEffect(() => {
    if (playlists.length === 0) void loadPlaylistOptions();
  }, [loadPlaylistOptions, playlists.length]);

  const qqPlaylists = playlists.filter((playlist) => playlist.provider === 'qq');
  const neteasePlaylists = playlists.filter((playlist) => playlist.provider === 'netease');

  const onFilterChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    setFilter(parseFilterValue(event.target.value));
  };

  return (
    <div className="library-controls">
      <select
        className="library-controls__select"
        aria-label="筛选曲库"
        value={filterValue(filter)}
        onChange={onFilterChange}
      >
        <option value="all">全部</option>
        <option value="platform:qq">QQ 音乐</option>
        <option value="platform:netease">网易云</option>
        {qqPlaylists.length > 0 && (
          <optgroup label="QQ 音乐歌单">
            {qqPlaylists.map((playlist) => (
              <option key={playlist.id} value={`playlist:${playlist.id}`}>
                {playlist.name}
              </option>
            ))}
          </optgroup>
        )}
        {neteasePlaylists.length > 0 && (
          <optgroup label="网易云歌单">
            {neteasePlaylists.map((playlist) => (
              <option key={playlist.id} value={`playlist:${playlist.id}`}>
                {playlist.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>

      <div className="library-controls__sort" role="group" aria-label="排序方式">
        <button
          type="button"
          aria-pressed={sort === 'playlist'}
          onClick={() => setSort('playlist')}
        >
          按歌单
        </button>
        <button type="button" aria-pressed={sort === 'title'} onClick={() => setSort('title')}>
          按歌名
        </button>
      </div>

      <label className="library-controls__toggle">
        <input
          type="checkbox"
          aria-label="隐藏不可播放歌曲"
          checked={hideUnplayable}
          onChange={(event) => setHideUnplayable(event.target.checked)}
        />
        <span aria-hidden="true">隐藏不可播放</span>
      </label>
    </div>
  );
}
