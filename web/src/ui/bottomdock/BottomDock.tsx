import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './bottomdock.css';

export const BOTTOM_DOCK_REVEAL_PX = 12;
export const BOTTOM_DOCK_KEEP_VISIBLE_PX = 188;

export function shouldRevealBottomDock(
  distanceFromBottom: number,
  currentlyVisible: boolean,
): boolean {
  return distanceFromBottom <= (currentlyVisible ? BOTTOM_DOCK_KEEP_VISIBLE_PX : BOTTOM_DOCK_REVEAL_PX);
}

export interface BottomDockProps {
  children: ReactNode;
}

export function BottomDock({ children }: BottomDockProps) {
  const [visible, setVisible] = useState(false);
  const [focusRevealed, setFocusRevealed] = useState(false);
  const visibleRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;

    const apply = (next: boolean): void => {
      if (next === visibleRef.current) return;
      visibleRef.current = next;
      setVisible(next);
    };
    const timelineDragging = (): boolean =>
      root.querySelector('.playbar--timeline-active') !== null;
    const distanceFromBottom = (clientY: number): number =>
      globalThis.innerHeight - clientY;
    const onPointerMove = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return;
      if (timelineDragging()) return;
      apply(shouldRevealBottomDock(distanceFromBottom(event.clientY), visibleRef.current));
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch') return;
      apply(shouldRevealBottomDock(distanceFromBottom(event.clientY), visibleRef.current));
    };
    const hide = (): void => {
      if (!timelineDragging()) apply(false);
    };
    let pointerEndFrame = 0;
    const onPointerEnd = (event: PointerEvent): void => {
      cancelAnimationFrame(pointerEndFrame);
      pointerEndFrame = requestAnimationFrame(() => {
        if (timelineDragging()) return;
        apply(shouldRevealBottomDock(distanceFromBottom(event.clientY), visibleRef.current));
      });
    };

    let focusFrame = 0;
    const syncFocus = (): void => {
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        const active = document.activeElement;
        setFocusRevealed(
          active instanceof HTMLElement &&
            root.contains(active) &&
            active.matches(':focus-visible'),
        );
      });
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onPointerEnd, { passive: true });
    window.addEventListener('blur', hide);
    document.documentElement.addEventListener('mouseleave', hide);
    root.addEventListener('focusin', syncFocus);
    root.addEventListener('focusout', syncFocus);
    return () => {
      cancelAnimationFrame(focusFrame);
      cancelAnimationFrame(pointerEndFrame);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('blur', hide);
      document.documentElement.removeEventListener('mouseleave', hide);
      root.removeEventListener('focusin', syncFocus);
      root.removeEventListener('focusout', syncFocus);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className={`bottom-dock${visible ? ' bottom-dock--visible' : ''}${focusRevealed ? ' bottom-dock--focus-visible' : ''}`}
      data-visible={visible ? 'true' : 'false'}
    >
      {children}
    </div>
  );
}
