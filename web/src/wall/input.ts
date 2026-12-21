import type { ParallaxOffset } from './camera.ts';

export function normalizePointer(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): ParallaxOffset {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  const x = ((clientX - rect.left) / rect.width) * 2 - 1;
  const y = -(((clientY - rect.top) / rect.height) * 2 - 1);
  return {
    x: clampOffset(x),
    y: clampOffset(y),
  };
}

function clampOffset(value: number): number {
  const clamped = Math.max(-1, Math.min(1, value));
  return clamped === 0 ? 0 : clamped;
}

export function attachPointerParallax(
  element: HTMLElement,
  onMove: (offset: ParallaxOffset) => void,
  onLeave: () => void,
): () => void {
  const handleMove = (event: PointerEvent): void => {
    onMove(normalizePointer(event.clientX, event.clientY, element.getBoundingClientRect()));
  };
  const handleLeave = (): void => onLeave();
  element.addEventListener('pointermove', handleMove);
  element.addEventListener('pointerleave', handleLeave);
  return () => {
    element.removeEventListener('pointermove', handleMove);
    element.removeEventListener('pointerleave', handleLeave);
  };
}
