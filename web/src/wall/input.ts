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

export function dragThresholdExceeded(
  startX: number,
  startY: number,
  x: number,
  y: number,
  threshold = 5,
): boolean {
  const dx = x - startX;
  const dy = y - startY;
  return dx * dx + dy * dy > threshold * threshold;
}

export interface RoamInputHandlers {
  onDrag: (dx: number, dy: number) => void;
  onTap: (event: PointerEvent) => void;
  onWheel: (deltaX: number, deltaY: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

export function attachRoamInput(
  element: HTMLElement,
  handlers: RoamInputHandlers,
): () => void {
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let active = false;
  let exceeded = false;

  const handleDown = (event: PointerEvent): void => {
    if (active) return;
    active = true;
    exceeded = false;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      void 0;
    }
    handlers.onDragStart?.();
  };

  const handleMove = (event: PointerEvent): void => {
    if (!active) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    if (!exceeded && dragThresholdExceeded(startX, startY, event.clientX, event.clientY)) {
      exceeded = true;
    }
    if (exceeded) handlers.onDrag(dx, dy);
  };

  const finish = (event: PointerEvent, tapped: boolean): void => {
    if (!active) return;
    active = false;
    if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    handlers.onDragEnd?.();
    if (tapped && !exceeded) handlers.onTap(event);
    exceeded = false;
  };

  const handleUp = (event: PointerEvent): void => finish(event, true);
  const handleCancel = (event: PointerEvent): void => finish(event, false);
  const handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    handlers.onWheel(event.deltaX, event.deltaY);
  };

  element.addEventListener('pointerdown', handleDown);
  element.addEventListener('pointermove', handleMove);
  element.addEventListener('pointerup', handleUp);
  element.addEventListener('pointercancel', handleCancel);
  element.addEventListener('wheel', handleWheel, { passive: false });

  return () => {
    element.removeEventListener('pointerdown', handleDown);
    element.removeEventListener('pointermove', handleMove);
    element.removeEventListener('pointerup', handleUp);
    element.removeEventListener('pointercancel', handleCancel);
    element.removeEventListener('wheel', handleWheel);
  };
}
