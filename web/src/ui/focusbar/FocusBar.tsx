import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { FOCUS_CHANGE_EVENT, type FocusInfo } from '../../wall/scene.ts';
import { PLAYBACK_STATE_EVENT, isPlaybackState } from '../../playback/controller.ts';
import { formatTime } from '../time.ts';
import './focusbar.css';

export interface FocusBarProps {
  accent?: string;
}

export function FocusBar({ accent = '' }: FocusBarProps) {
  const [focus, setFocus] = useState<FocusInfo>({ index: -1, title: '', artist: '' });
  const [timeline, setTimeline] = useState({ positionMs: 0, durationMs: 0 });

  useEffect(() => {
    const onChange = (event: Event): void => {
      setFocus((event as CustomEvent<FocusInfo>).detail);
    };
    window.addEventListener(FOCUS_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(FOCUS_CHANGE_EVENT, onChange);
  }, []);

  useEffect(() => {
    const onPlayback = (event: Event): void => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (!isPlaybackState(detail)) return;
      const durationMs = Math.max(0, detail.durationMs);
      const positionMs = Math.min(durationMs, Math.max(0, detail.positionMs));
      setTimeline({ positionMs, durationMs });
    };
    window.addEventListener(PLAYBACK_STATE_EVENT, onPlayback);
    return () => window.removeEventListener(PLAYBACK_STATE_EVENT, onPlayback);
  }, []);

  const percent =
    timeline.durationMs > 0
      ? Math.min(100, Math.max(0, Math.round((timeline.positionMs / timeline.durationMs) * 100)))
      : 0;
  const timeText = `${formatTime(timeline.positionMs)} / ${formatTime(timeline.durationMs)}`;

  return (
    <div
      className="focusbar"
      aria-live="polite"
      style={accent === '' ? undefined : ({ '--cover-accent': accent } as CSSProperties)}
    >
      <div className="focusbar__accent" aria-hidden="true" />
      <div className="focusbar__title">{focus.title} - {focus.artist}</div>
      <div
        className="focusbar__progress"
        role="progressbar"
        aria-label="播放进度"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={timeText}
      >
        <span className="focusbar__progress-fill" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
