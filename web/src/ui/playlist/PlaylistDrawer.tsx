import { useEffect, useState } from 'react';
import type { Playlist } from '../../../../shared/src/domain.ts';
import { classifyPlaylist, importProgressPercent, useLibraryStore } from '../../state/library.ts';
import type { PlaylistCategory } from '../../state/library.ts';
import './playlist.css';

const SECTIONS: { category: PlaylistCategory; title: string }[] = [
  { category: 'created', title: '创建的歌单' },
  { category: 'collected', title: '收藏的歌单' },
];

function groupPlaylists(playlists: Playlist[]): Record<PlaylistCategory, Playlist[]> {
  const grouped: Record<PlaylistCategory, Playlist[]> = { created: [], collected: [] };
  for (const playlist of playlists) {
    grouped[classifyPlaylist(playlist)].push(playlist);
  }
  return grouped;
}

function PlaylistRow({ playlist }: { playlist: Playlist }) {
  const selected = useLibraryStore((state) => state.selectedIds.includes(playlist.id));
  const importing = useLibraryStore((state) => state.importing);
  const togglePlaylist = useLibraryStore((state) => state.togglePlaylist);
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => setCoverFailed(false), [playlist.coverUrl]);
  const showCover = playlist.coverUrl !== '' && !coverFailed;

  return (
    <label className={selected ? 'playlist-row playlist-row--selected' : 'playlist-row'}>
      <input
        type="checkbox"
        className="playlist-row__check"
        data-playlist-id={playlist.id}
        checked={selected}
        disabled={importing}
        onChange={() => togglePlaylist(playlist.id)}
      />
      {showCover ? (
        <img
          className="playlist-row__cover"
          src={playlist.coverUrl}
          alt=""
          loading="lazy"
          onError={() => setCoverFailed(true)}
        />
      ) : (
        <span className="playlist-row__cover playlist-row__cover--empty" aria-hidden="true">
          ♪
        </span>
      )}
      <span className="playlist-row__name" title={playlist.name}>
        {playlist.name}
      </span>
      <span className="playlist-row__count">{playlist.trackCount} 首</span>
    </label>
  );
}

function PlaylistSection({
  category,
  title,
  playlists,
}: {
  category: PlaylistCategory;
  title: string;
  playlists: Playlist[];
}) {
  return (
    <section className="playlist-section" data-playlist-section={category}>
      <h3 className="playlist-section__title">
        {title}
        <span className="playlist-section__count">{playlists.length}</span>
      </h3>
      {playlists.length === 0 ? (
        <p className="playlist-section__empty">暂无歌单</p>
      ) : (
        <ul className="playlist-list">
          {playlists.map((playlist) => (
            <li key={playlist.id} className="playlist-list__item">
              <PlaylistRow playlist={playlist} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PlaylistDrawer() {
  const drawerOpen = useLibraryStore((state) => state.drawerOpen);
  const loading = useLibraryStore((state) => state.loading);
  const playlists = useLibraryStore((state) => state.playlists);
  const loadError = useLibraryStore((state) => state.loadError);
  const selectedIds = useLibraryStore((state) => state.selectedIds);
  const job = useLibraryStore((state) => state.job);
  const importing = useLibraryStore((state) => state.importing);
  const importError = useLibraryStore((state) => state.importError);
  const libraryTotal = useLibraryStore((state) => state.libraryTotal);
  const closeDrawer = useLibraryStore((state) => state.closeDrawer);
  const loadPlaylists = useLibraryStore((state) => state.loadPlaylists);
  const confirmImport = useLibraryStore((state) => state.confirmImport);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && document.querySelector('.bind-modal') === null) closeDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, closeDrawer]);

  if (!drawerOpen) return null;

  const grouped = groupPlaylists(playlists);
  const percent = importProgressPercent(job);
  const confirmDisabled = selectedIds.length === 0 || loading || importing || loadError !== null;

  return (
    <aside className="playlist-drawer" role="dialog" aria-label="歌单导入">
      <header className="playlist-drawer__header">
        <div className="playlist-drawer__heading">
          <h2 className="playlist-drawer__title">选择歌单</h2>
          <p className="playlist-drawer__subtitle">勾选要加入曲库的歌单</p>
        </div>
        <button type="button" className="playlist-drawer__close" aria-label="关闭歌单面板" onClick={closeDrawer}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <div className="playlist-drawer__body">
        {loading && (
          <p className="playlist-drawer__loading" role="status">
            正在加载歌单…
          </p>
        )}
        {!loading && loadError !== null && (
          <div className="playlist-drawer__error" role="alert">
            <span className="playlist-drawer__error-text">{loadError}</span>
            <button type="button" className="playlist-retry" onClick={() => void loadPlaylists()}>
              重试
            </button>
          </div>
        )}
        {!loading &&
          loadError === null &&
          SECTIONS.map((section) => (
            <PlaylistSection
              key={section.category}
              category={section.category}
              title={section.title}
              playlists={grouped[section.category]}
            />
          ))}
      </div>
      <footer className="playlist-drawer__footer">
        {job !== null && (
          <div className="import-progress">
            <div
              className="import-progress__bar"
              role="progressbar"
              aria-label="导入进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <div className="import-progress__fill" style={{ width: `${percent}%` }} />
            </div>
            <span className="import-progress__text">导入进度 {percent}%</span>
          </div>
        )}
        {importError !== null && (
          <p className="playlist-drawer__import-error" role="alert">
            {importError}
          </p>
        )}
        {job !== null && !importing && libraryTotal !== null && (
          <p className="playlist-total" data-total={libraryTotal}>
            曲库共 {libraryTotal} 首
          </p>
        )}
        <button
          type="button"
          className="confirm-import"
          disabled={confirmDisabled}
          onClick={() => void confirmImport()}
        >
          {importing ? '导入中…' : '确认导入'}
        </button>
      </footer>
    </aside>
  );
}
