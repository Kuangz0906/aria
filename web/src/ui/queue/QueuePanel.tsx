import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  PLAYBACK_QUEUE_EVENT,
  PLAYBACK_STATE_EVENT,
  isPlaybackQueueSnapshot,
  isPlaybackState,
} from '../../playback/controller.ts';
import type {
  PlaybackController,
  PlaybackQueueSnapshot,
  PlaybackState,
} from '../../playback/controller.ts';
import type { WallTrack } from '../../wall/layout.ts';
import { coverSourceUrl } from '../../wall/texture.ts';
import { formatTime } from '../time.ts';
import './queue-panel.css';

const IDLE_STATE: PlaybackState = {
  status: 'idle',
  trackId: null,
  message: null,
  positionMs: 0,
  durationMs: 0,
  volume: 1,
  muted: false,
  queueIndex: -1,
  queueLength: 0,
};

const EMPTY_QUEUE: PlaybackQueueSnapshot = {
  tracks: [],
  index: -1,
  revision: 0,
};

function QueueCover({ track }: { track: WallTrack }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [track.id, track.coverUrl]);

  if (track.coverUrl === '' || failed) {
    return (
      <span className="queue-panel__cover queue-panel__cover--empty" aria-hidden="true">
        ♪
      </span>
    );
  }
  return (
    <img
      className="queue-panel__cover"
      src={coverSourceUrl(track.coverUrl, 'small')}
      alt=""
      onError={() => setFailed(true)}
    />
  );
}

function QueueNowPlaying({
  controller,
  tracks,
  queueTracks,
}: {
  controller: PlaybackController | null;
  tracks: readonly WallTrack[];
  queueTracks: readonly WallTrack[];
}) {
  const [state, setState] = useState<PlaybackState>(() => controller?.state() ?? IDLE_STATE);

  useEffect(() => {
    if (controller === null) {
      setState(IDLE_STATE);
      return undefined;
    }
    setState(controller.state());
    const onState = (event: Event): void => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (isPlaybackState(detail)) setState(detail);
    };
    window.addEventListener(PLAYBACK_STATE_EVENT, onState);
    return () => window.removeEventListener(PLAYBACK_STATE_EVENT, onState);
  }, [controller]);

  const currentTrack =
    state.trackId === null
      ? null
      : (tracks.find((track) => track.id === state.trackId) ??
        queueTracks.find((track) => track.id === state.trackId) ??
        null);
  const durationMs = state.durationMs;
  const positionMs = Math.min(durationMs > 0 ? durationMs : 0, Math.max(0, state.positionMs));
  const percent = durationMs > 0 ? (positionMs / durationMs) * 100 : 0;

  return (
    <section className="queue-panel__now" aria-label="正在播放">
      <div className="queue-panel__now-main">
        {currentTrack === null ? (
          <span className="queue-panel__cover queue-panel__cover--empty" aria-hidden="true">
            ♪
          </span>
        ) : (
          <QueueCover track={currentTrack} />
        )}
        <div className="queue-panel__meta">
          <span className="queue-panel__eyebrow">正在播放</span>
          <div className="queue-panel__title">{currentTrack?.title ?? '未播放'}</div>
          <div className="queue-panel__artist">{currentTrack?.artist ?? ''}</div>
        </div>
      </div>
      <div className="queue-panel__timeline">
        <span className="queue-panel__time queue-panel__current-time">{formatTime(positionMs)}</span>
        <div
          className="queue-panel__progress"
          role="progressbar"
          aria-label="队列播放进度"
          aria-valuemin={0}
          aria-valuemax={durationMs}
          aria-valuenow={Math.round(positionMs)}
        >
          <span className="queue-panel__progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <span className="queue-panel__time queue-panel__duration-time">{formatTime(durationMs)}</span>
      </div>
    </section>
  );
}

export interface QueuePanelProps {
  controller: PlaybackController | null;
  tracks: readonly WallTrack[];
  open: boolean;
  onClose: () => void;
  accent?: string;
}

export function QueuePanel({
  controller,
  tracks,
  open,
  onClose,
  accent = '',
}: QueuePanelProps) {
  const [queue, setQueue] = useState<PlaybackQueueSnapshot>(
    () => controller?.queue() ?? EMPTY_QUEUE,
  );
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    setQueue(controller?.queue() ?? EMPTY_QUEUE);
    if (controller === null) return undefined;
    const onQueue = (event: Event): void => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (isPlaybackQueueSnapshot(detail)) setQueue(detail);
    };
    window.addEventListener(PLAYBACK_QUEUE_EVENT, onQueue);
    return () => window.removeEventListener(PLAYBACK_QUEUE_EVENT, onQueue);
  }, [controller, open]);

  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <aside
      id="playback-queue"
      className="queue-panel"
      role="dialog"
      aria-label="播放队列"
      style={accent === '' ? undefined : ({ '--cover-accent': accent } as CSSProperties)}
    >
      <div className="queue-panel__glow" aria-hidden="true" />
      <header className="queue-panel__header">
        <div>
          <h2 className="queue-panel__heading">播放队列</h2>
          <p className="queue-panel__count">{queue.tracks.length} 首 · 按播放顺序</p>
        </div>
        <button
          ref={closeRef}
          type="button"
          className="queue-panel__close"
          aria-label="关闭播放队列"
          onClick={onClose}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
            <path d="m7 7 10 10m0-10L7 17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <QueueNowPlaying controller={controller} tracks={tracks} queueTracks={queue.tracks} />

      <div className="queue-panel__body">
        {queue.tracks.length === 0 ? (
          <p className="queue-panel__empty">点击墙上的歌曲，播放队列会出现在这里</p>
        ) : (
          <ol className="queue-panel__list" aria-label="当前播放队列">
            {queue.tracks.map((track, index) => {
              const active = index === queue.index;
              return (
                <li
                  key={track.id}
                  className={`queue-panel__item${active ? ' queue-panel__item--active' : ''}`}
                  data-track-id={track.id}
                  aria-current={active ? 'true' : undefined}
                >
                  <span className="queue-panel__ordinal" aria-hidden="true">
                    {active ? (
                      <span className="queue-panel__playing" />
                    ) : (
                      String(index + 1).padStart(2, '0')
                    )}
                  </span>
                  <QueueCover track={track} />
                  <button
                    type="button"
                    className="queue-panel__item-main"
                    aria-label={`播放：${track.title}`}
                    onClick={() => void controller?.playQueueItem(track.id)}
                  >
                    <span className="queue-panel__item-title">{track.title}</span>
                    <span className="queue-panel__item-artist">{track.artist}</span>
                  </button>
                  <button
                    type="button"
                    className="queue-panel__next"
                    aria-label={`下一首播放：${track.title}`}
                    title="下一首播放"
                    disabled={active}
                    onClick={() => controller?.playNext(track.id)}
                  >
                    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
                      <path d="M5 7h9M5 12h6M5 17h9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                      <path d="m15.5 9 3 3-3 3M18.5 12H12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <footer className="queue-panel__hint">点击歌曲立即切换 · 用末尾按钮安排下一首</footer>
    </aside>
  );
}
