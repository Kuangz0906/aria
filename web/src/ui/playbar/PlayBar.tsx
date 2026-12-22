import { useEffect, useRef, useState } from 'react';
import type {
  CSSProperties as ReactCSSProperties,
  ChangeEvent as ReactChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import type { Quality } from '../../../../shared/src/domain.ts';
import type { WallTrack } from '../../wall/layout.ts';
import { coverSourceUrl } from '../../wall/texture.ts';
import {
  PLAYBACK_STATE_EVENT,
  QUALITY_LABELS,
  isPlaybackState,
} from '../../playback/controller.ts';
import type { PlaybackController, PlaybackState } from '../../playback/controller.ts';
import { PLAYBACK_MODE_LABELS } from '../../playback/mode.ts';
import type { PlaybackMode } from '../../playback/mode.ts';
import './playbar.css';

const SEEK_STEP_MS = 5000;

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

const QUALITIES: readonly Quality[] = ['auto', 'standard', 'high', 'lossless', 'hires'];

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function ratioAt(element: HTMLElement, clientX: number): number {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
}

function ModeIcon({ mode }: { mode: PlaybackMode }) {
  if (mode === 'shuffle') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
        <path
          d="M4 7h3.2c4.3 0 5.3 10 9.6 10H20m0 0-3-3m3 3-3 3M4 17h3.2c1.8 0 3-1.8 4.1-3.6M16.8 7H20m0 0-3-3m3 3-3 3"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.7"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false">
      <path
        d="M17 2.8 20.2 6 17 9.2M20 6H7a3 3 0 0 0-3 3v1m0 5v1a3 3 0 0 0 3 3h13m0 0 3.2-3.2M20 19l3.2-3.2"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
      {mode === 'one' ? (
        <path
          d="M11.2 9.2 12.6 8v7"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.7"
        />
      ) : null}
    </svg>
  );
}

export interface PlayBarProps {
  controller: PlaybackController | null;
  tracks: readonly WallTrack[];
  accent?: string;
}

export function PlayBar({ controller, tracks, accent = '' }: PlayBarProps) {
  const [state, setState] = useState<PlaybackState>(() => controller?.state() ?? IDLE_STATE);
  const [coverFailed, setCoverFailed] = useState(false);
  const [dragMs, setDragMs] = useState<number | null>(null);
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [hovering, setHovering] = useState(false);
  const [mode, setMode] = useState<PlaybackMode>(() => controller?.mode() ?? 'list');
  const [quality, setQuality] = useState<Quality>(() => controller?.quality() ?? 'auto');
  const draggingRef = useRef(false);

  useEffect(() => {
    if (controller === null) {
      setState(IDLE_STATE);
      return undefined;
    }
    setState(controller.state());
    setMode(controller.mode());
    setQuality(controller.quality());
    const onChange = (event: Event): void => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (isPlaybackState(detail)) setState(detail);
    };
    window.addEventListener(PLAYBACK_STATE_EVENT, onChange);
    return () => window.removeEventListener(PLAYBACK_STATE_EVENT, onChange);
  }, [controller]);

  const track = state.trackId === null ? null : (tracks.find((item) => item.id === state.trackId) ?? null);
  const trackId = track?.id ?? null;

  useEffect(() => {
    setCoverFailed(false);
  }, [trackId]);

  const coverSrc = track !== null && track.coverUrl !== '' ? coverSourceUrl(track.coverUrl, 'small') : '';
  const title = track?.title ?? '未播放';
  const artist = track?.artist ?? '';
  const durationMs = state.durationMs;
  const displayMs = dragMs !== null ? dragMs : state.positionMs;
  const clampedMs = durationMs > 0 ? Math.min(durationMs, Math.max(0, displayMs)) : 0;
  const percent = durationMs > 0 ? (clampedMs / durationMs) * 100 : 0;

  const tooltipMs = dragMs !== null ? dragMs : hovering ? hoverMs : null;
  const tooltipVisible = tooltipMs !== null && durationMs > 0;
  const tooltipLeft =
    tooltipVisible && tooltipMs !== null && durationMs > 0
      ? Math.min(100, Math.max(0, (tooltipMs / durationMs) * 100))
      : 0;

  const toggleLabel = state.status === 'playing' || state.status === 'loading' ? '暂停' : '播放';
  const muteLabel = state.muted ? '取消静音' : '静音';
  const controlsDisabled = state.queueLength === 0;

  const onProgressPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (durationMs <= 0) return;
    event.preventDefault();
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    const ms = ratioAt(event.currentTarget, event.clientX) * durationMs;
    setDragMs(ms);
    setHoverMs(ms);
    setHovering(true);
  };

  const onProgressPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (durationMs <= 0) return;
    const ms = ratioAt(event.currentTarget, event.clientX) * durationMs;
    setHoverMs(ms);
    setHovering(true);
    if (draggingRef.current) setDragMs(ms);
  };

  const onProgressPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragMs(null);
    if (durationMs <= 0) return;
    const ms = ratioAt(event.currentTarget, event.clientX) * durationMs;
    setHoverMs(ms);
    setHovering(true);
    controller?.seek(ms);
  };

  const onProgressPointerCancel = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragMs(null);
    setHovering(false);
    setHoverMs(null);
  };

  const onProgressPointerLeave = (): void => {
    if (draggingRef.current) return;
    setHovering(false);
    setHoverMs(null);
  };

  const onProgressKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      controller?.seek(state.positionMs - SEEK_STEP_MS);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      controller?.seek(state.positionMs + SEEK_STEP_MS);
    }
  };

  const onVolumeChange = (event: ReactChangeEvent<HTMLInputElement>): void => {
    controller?.setVolume(Number(event.target.value) / 100);
  };

  const onQualityChange = (event: ReactChangeEvent<HTMLSelectElement>): void => {
    const next = event.target.value as Quality;
    setQuality(next);
    controller?.setQuality(next);
  };

  const onCycleMode = (): void => {
    if (controller === null) return;
    setMode(controller.cycleMode());
  };

  return (
    <footer
      className={`playbar${track === null ? ' playbar--idle' : ''}${dragMs !== null ? ' playbar--timeline-active' : ''}`}
      role="region"
      aria-label="播放条"
      style={accent === '' ? undefined : ({ '--cover-accent': accent } as ReactCSSProperties)}
    >
      <div className="playbar__ambient" aria-hidden="true" />
      <div className="playbar__track">
        {track !== null && coverSrc !== '' && !coverFailed ? (
          <img className="playbar__cover" src={coverSrc} alt="" onError={() => setCoverFailed(true)} />
        ) : (
          <div className="playbar__cover playbar__cover--empty" aria-hidden="true">
            ♪
          </div>
        )}
        <div className="playbar__meta">
          <div className="playbar__title">{title}</div>
          <div className="playbar__artist">{artist}</div>
        </div>
      </div>

      <div className="playbar__center">
        <div className="playbar__controls">
          <button
            type="button"
            className="playbar__btn"
            aria-label="上一首"
            disabled={controlsDisabled}
            onClick={() => void controller?.previous()}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path d="M6 6h2v12H6V6zm3 6 9 6V6l-9 6z" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            className="playbar__btn playbar__btn--primary"
            aria-label={toggleLabel}
            onClick={() => void controller?.toggle()}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              {toggleLabel === '暂停' ? (
                <path d="M7 5h3.5v14H7V5zm6.5 0H17v14h-3.5V5z" fill="currentColor" />
              ) : (
                <path d="M8 5v14l11-7L8 5z" fill="currentColor" />
              )}
            </svg>
          </button>
          <button
            type="button"
            className="playbar__btn"
            aria-label="下一首"
            disabled={controlsDisabled}
            onClick={() => void controller?.next()}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path d="M16 6h2v12h-2V6zM6 18l9-6-9-6v12z" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            className="playbar__btn playbar__mode"
            aria-label={`播放模式：${PLAYBACK_MODE_LABELS[mode]}`}
            title={`播放模式：${PLAYBACK_MODE_LABELS[mode]}`}
            data-mode={mode}
            onClick={onCycleMode}
          >
            <ModeIcon mode={mode} />
          </button>
        </div>

        <div className="playbar__timeline">
          <span className="playbar__time playbar__time--current">{formatTime(clampedMs)}</span>
          <div
            className="playbar__progress"
            role="slider"
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={durationMs}
            aria-valuenow={Math.round(clampedMs)}
            tabIndex={0}
            onPointerDown={onProgressPointerDown}
            onPointerMove={onProgressPointerMove}
            onPointerUp={onProgressPointerUp}
            onPointerCancel={onProgressPointerCancel}
            onPointerLeave={onProgressPointerLeave}
            onKeyDown={onProgressKeyDown}
          >
            <div className="playbar__progress-track" aria-hidden="true">
              <div className="playbar__progress-fill" style={{ width: `${percent}%` }} />
            </div>
            <div className="playbar__thumb" style={{ left: `${percent}%` }} aria-hidden="true" />
            <div
              className={`playbar__hover-time${tooltipVisible ? ' playbar__hover-time--visible' : ''}`}
              data-visible={tooltipVisible ? 'true' : 'false'}
              style={{ left: `${tooltipLeft}%` }}
              aria-hidden="true"
            >
              {tooltipVisible && tooltipMs !== null ? formatTime(tooltipMs) : ''}
            </div>
          </div>
          <span className="playbar__time playbar__time--duration">{formatTime(durationMs)}</span>
        </div>
      </div>

      <div className="playbar__side">
        <select
          className="playbar__quality"
          aria-label="音质"
          value={quality}
          onChange={onQualityChange}
        >
          {QUALITIES.map((item) => (
            <option key={item} value={item}>
              {QUALITY_LABELS[item]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="playbar__btn"
          aria-label={muteLabel}
          onClick={() => controller?.toggleMute()}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
            <path d="M4 9h4l5-4v14l-5-4H4V9z" fill="currentColor" />
            {state.muted ? (
              <path
                d="m16 9 5 6m0-6-5 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            ) : (
              <path
                d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            )}
          </svg>
        </button>
        <input
          type="range"
          className="playbar__volume"
          aria-label="音量"
          min={0}
          max={100}
          step={1}
          value={Math.round(state.volume * 100)}
          onChange={onVolumeChange}
        />
      </div>
    </footer>
  );
}
