import { useEffect, useState } from 'react';
import { FOCUS_CHANGE_EVENT, type FocusInfo } from '../../wall/scene.ts';
import './focusbar.css';

const PROGRESS = 30;

export function FocusBar() {
  const [focus, setFocus] = useState<FocusInfo>({ index: -1, title: '', artist: '' });

  useEffect(() => {
    const onChange = (event: Event): void => {
      setFocus((event as CustomEvent<FocusInfo>).detail);
    };
    window.addEventListener(FOCUS_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(FOCUS_CHANGE_EVENT, onChange);
  }, []);

  return (
    <div className="focusbar" aria-live="polite">
      <div className="focusbar__accent" aria-hidden="true" />
      <div className="focusbar__title">{focus.title} - {focus.artist}</div>
      <div
        className="focusbar__progress"
        role="progressbar"
        aria-label="播放进度"
        aria-valuenow={PROGRESS}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span className="focusbar__progress-fill" style={{ width: `${PROGRESS}%` }} />
      </div>
    </div>
  );
}
