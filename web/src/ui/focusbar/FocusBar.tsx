import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { FOCUS_CHANGE_EVENT, type FocusInfo } from '../../wall/scene.ts';
import './focusbar.css';

export interface FocusBarProps {
  accent?: string;
}

export function FocusBar({ accent = '' }: FocusBarProps) {
  const [focus, setFocus] = useState<FocusInfo>({ index: -1, title: '', artist: '' });

  useEffect(() => {
    const onChange = (event: Event): void => {
      setFocus((event as CustomEvent<FocusInfo>).detail);
    };
    window.addEventListener(FOCUS_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(FOCUS_CHANGE_EVENT, onChange);
  }, []);

  return (
    <div
      className="focusbar"
      aria-live="polite"
      style={accent === '' ? undefined : ({ '--cover-accent': accent } as CSSProperties)}
    >
      <div className="focusbar__accent" aria-hidden="true" />
      <div className="focusbar__title">{focus.title} - {focus.artist}</div>
    </div>
  );
}
