import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchHealth } from './api/health.ts';
import { useAccountsStore } from './state/accounts.ts';
import { useLibraryStore } from './state/library.ts';
import { AccountEntry } from './ui/account/AccountEntry.tsx';
import { AccountPage } from './ui/account/AccountPage.tsx';
import { BindModal } from './ui/account/BindModal.tsx';
import { BottomDock } from './ui/bottomdock/BottomDock.tsx';
import { PlaylistDrawer } from './ui/playlist/PlaylistDrawer.tsx';
import { PlaylistEntry } from './ui/playlist/PlaylistEntry.tsx';
import { attachLoginAutoOpen } from './ui/playlist/autoOpen.ts';
import { LibraryControls } from './ui/topbar/LibraryControls.tsx';
import { FocusBar } from './ui/focusbar/FocusBar.tsx';
import { PlayBar } from './ui/playbar/PlayBar.tsx';
import { useCoverAccent } from './ui/playbar/useCoverAccent.ts';
import { coverSourceUrl } from './wall/texture.ts';
import { FIXTURE_2000 } from './wall/__fixtures__/tracks.ts';
import type { CSSProperties } from 'react';
import type { WallTrack } from './wall/layout.ts';
import type { WallPick } from './wall/pick.ts';
import { shouldFocusPlaybackTrack } from './wall/playback-focus.ts';
import { mountWall } from './wall/scene.ts';
import type { MountWallOptions, WallProbe } from './wall/scene.ts';
import { PLAYBACK_STATE_EVENT, createPlaybackController, isPlaybackState } from './playback/controller.ts';
import type { PlaybackController } from './playback/controller.ts';

type Connection = 'connecting' | 'connected' | 'disconnected';

const STATUS_TEXT: Record<Connection, string> = {
  connecting: '正在连接本地服务',
  connected: '本地服务已连接',
  disconnected: '本地服务未连接',
};

const RETRY_MS = 500;
const NOTICE_MS = 2500;
const UNPLAYABLE_NOTICE = '该歌曲不可播放';
const EMPTY_TRACKS: readonly WallTrack[] = [];

export function App() {
  const wallFixture = new URLSearchParams(window.location.search).get('fixture') === '2000';
  const [connection, setConnection] = useState<Connection>('connecting');
  const [accountPageOpen, setAccountPageOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [controller, setController] = useState<PlaybackController | null>(null);
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const loadAccounts = useAccountsStore((state) => state.loadAccounts);
  const accounts = useAccountsStore((state) => state.accounts);
  const accountsLoaded = useAccountsStore((state) => state.loaded);
  const openBind = useAccountsStore((state) => state.openBind);
  const wallTracks = useLibraryStore((state) => state.wallTracks);
  const loadWall = useLibraryStore((state) => state.loadWall);
  const probeRef = useRef<WallProbe | null>(null);
  const appliedTracksRef = useRef<readonly WallTrack[] | null>(null);
  const lastPlaybackNoticeRef = useRef<string | null>(null);
  const syncedPlaybackTrackRef = useRef<string | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearNotice = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setNotice(null);
  }, []);

  const showNotice = useCallback((message: string) => {
    if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
    setNotice(message);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, NOTICE_MS);
  }, []);

  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  const unbound = accountsLoaded && accounts.length === 0;
  const visibleTracks = useMemo<readonly WallTrack[]>(() => {
    if (wallFixture || unbound || wallTracks.length === 0) return EMPTY_TRACKS;
    return wallTracks;
  }, [wallFixture, unbound, wallTracks]);

  const playingCover =
    playingTrackId === null
      ? ''
      : (visibleTracks.find((track) => track.id === playingTrackId)?.coverUrl ?? '');
  const coverAccent = useCoverAccent(
    playingCover === '' ? '' : coverSourceUrl(playingCover, 'small'),
  );

  useEffect(() => {
    const onPlaybackState = (event: Event): void => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (!isPlaybackState(detail)) return;
      if (detail.message !== null) {
        if (lastPlaybackNoticeRef.current !== detail.message) showNotice(detail.message);
        lastPlaybackNoticeRef.current = detail.message;
      } else {
        lastPlaybackNoticeRef.current = null;
        clearNotice();
      }
      if (detail.status === 'failed') {
        return;
      }
      setPlayingTrackId(detail.trackId);
      if (detail.trackId === null) {
        syncedPlaybackTrackRef.current = null;
        return;
      }
      if (!shouldFocusPlaybackTrack(syncedPlaybackTrackRef.current, detail)) return;
      const probe = probeRef.current;
      if (probe === null) return;
      const index = visibleTracks.findIndex((track) => track.id === detail.trackId);
      if (index < 0) return;
      syncedPlaybackTrackRef.current = detail.trackId;
      probe.setFocus(index);
    };
    window.addEventListener(PLAYBACK_STATE_EVENT, onPlaybackState);
    return () => window.removeEventListener(PLAYBACK_STATE_EVENT, onPlaybackState);
  }, [clearNotice, showNotice, visibleTracks]);

  useEffect(() => {
    void loadAccounts();
    void loadWall();
  }, [loadAccounts, loadWall]);

  useEffect(() => attachLoginAutoOpen(), []);

  useEffect(() => {
    const app = document.querySelector('.app');
    if (app === null) return undefined;
    const host = document.createElement('div');
    host.className = 'wall-host';
    app.prepend(host);
    const initialTracks = wallFixture ? FIXTURE_2000 : EMPTY_TRACKS;
    let controller: PlaybackController | null = null;
    let options: MountWallOptions = {};
    if (!wallFixture) {
      controller = createPlaybackController();
      const playback = controller;
      options = {
        onPick: (pick: WallPick) => {
          if (pick.kind !== 'track') return;
          if (!pick.track.playable) {
            showNotice(UNPLAYABLE_NOTICE);
            return;
          }
          void playback.play(pick.track.id);
        },
      };
    }
    const probe = mountWall(host, initialTracks, options);
    probeRef.current = probe;
    appliedTracksRef.current = initialTracks;
    if (controller !== null) setController(controller);
    return () => {
      probe.dispose();
      if (controller !== null) {
        controller.dispose();
        setController((previous) => (previous === controller ? null : previous));
      }
      if (probeRef.current === probe) probeRef.current = null;
      appliedTracksRef.current = null;
      host.remove();
    };
  }, [wallFixture, showNotice]);

  useEffect(() => {
    controller?.setScope(visibleTracks);
  }, [controller, visibleTracks]);

  useEffect(() => {
    if (wallFixture) return;
    const probe = probeRef.current;
    if (probe === null) return;
    if (appliedTracksRef.current === visibleTracks) return;
    probe.setTracks(visibleTracks, { animate: true });
    appliedTracksRef.current = visibleTracks;
  }, [wallFixture, visibleTracks]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      try {
        await fetchHealth();
        if (cancelled) return;
        setConnection('connected');
      } catch {
        if (cancelled) return;
        setConnection('disconnected');
        timer = setTimeout(connect, RETRY_MS);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return (
    <div
      className="app"
      style={coverAccent === '' ? undefined : ({ '--cover-accent': coverAccent } as CSSProperties)}
    >
      <div className="scene" aria-hidden="true" />
      {wallFixture && <FocusBar accent={coverAccent} />}
      {!wallFixture && visibleTracks.length > 0 && (
        <BottomDock>
          <FocusBar accent={coverAccent} />
          <PlayBar controller={controller} tracks={visibleTracks} accent={coverAccent} />
        </BottomDock>
      )}
      <div
        className={`wall-notice${notice !== null ? ' wall-notice--visible' : ''}`}
        role="status"
        aria-live="polite"
      >
        {notice ?? ''}
      </div>
      {!wallFixture && accountsLoaded && accounts.length === 0 && (
        <div className="wall-guide-layer">
          <button
            type="button"
            className="wall-guide"
            aria-label="绑定音乐账号"
            onClick={() => openBind()}
          >
            <span className="wall-guide__title">绑定音乐账号</span>
            <span className="wall-guide__hint">连接 QQ 音乐并导入歌单，你的曲库会铺满这面墙</span>
          </button>
        </div>
      )}
      {!wallFixture && (
        <header className="topbar">
          <LibraryControls />
          <div className="topbar-actions">
            <PlaylistEntry />
            <AccountEntry onOpen={() => setAccountPageOpen(true)} />
            <span id="server-status" role="status" className={`status status--${connection}`}>
              {STATUS_TEXT[connection]}
            </span>
          </div>
        </header>
      )}
      <AccountPage open={accountPageOpen} onClose={() => setAccountPageOpen(false)} />
      <BindModal />
      <PlaylistDrawer />
    </div>
  );
}
