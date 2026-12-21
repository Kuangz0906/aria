import { describe, expect, it, vi } from 'vitest';
import { attachRoamInput, dragThresholdExceeded, normalizePointer } from './input.ts';

const rect = { left: 100, top: 50, width: 800, height: 400 };

function fakeElement() {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const captured = new Set<number>();
  return {
    addEventListener(type: string, listener: (event: Event) => void): void {
      let set = listeners.get(type);
      if (set === undefined) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: (event: Event) => void): void {
      listeners.get(type)?.delete(listener);
    },
    setPointerCapture(id: number): void {
      captured.add(id);
    },
    hasPointerCapture(id: number): boolean {
      return captured.has(id);
    },
    releasePointerCapture(id: number): void {
      captured.delete(id);
    },
    fire(type: string, event: Record<string, unknown>): void {
      const payload = { preventDefault: () => {}, ...event };
      for (const listener of listeners.get(type) ?? []) listener(payload as unknown as Event);
    },
    count(type: string): number {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

describe('normalizePointer', () => {
  it('maps the centre to zero', () => {
    expect(normalizePointer(500, 250, rect)).toEqual({ x: 0, y: 0 });
  });

  it('maps the right edge to positive x and the left edge to negative x', () => {
    expect(normalizePointer(900, 250, rect).x).toBe(1);
    expect(normalizePointer(100, 250, rect).x).toBe(-1);
  });

  it('maps the top edge to positive y and the bottom edge to negative y', () => {
    expect(normalizePointer(500, 50, rect).y).toBe(1);
    expect(normalizePointer(500, 450, rect).y).toBe(-1);
  });

  it('clamps out-of-bounds pointers', () => {
    expect(normalizePointer(2000, -1000, rect)).toEqual({ x: 1, y: 1 });
    expect(normalizePointer(-2000, 2000, rect)).toEqual({ x: -1, y: -1 });
  });

  it('returns zero for a zero-sized rect', () => {
    expect(normalizePointer(500, 250, { left: 0, top: 0, width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe('dragThresholdExceeded', () => {
  it('does not fire at or below five pixels', () => {
    expect(dragThresholdExceeded(100, 100, 100, 100)).toBe(false);
    expect(dragThresholdExceeded(100, 100, 105, 100)).toBe(false);
    expect(dragThresholdExceeded(100, 100, 103, 103)).toBe(false);
  });

  it('fires just beyond five pixels on either axis', () => {
    expect(dragThresholdExceeded(100, 100, 106, 100)).toBe(true);
    expect(dragThresholdExceeded(100, 100, 100, 94)).toBe(true);
  });

  it('uses the euclidean distance and honours a custom threshold', () => {
    expect(dragThresholdExceeded(0, 0, 4, 4)).toBe(true);
    expect(dragThresholdExceeded(0, 0, 10, 0, 20)).toBe(false);
  });
});

describe('attachRoamInput', () => {
  it('calls onTap for a press with no movement and not for a drag', () => {
    const element = fakeElement();
    const onDrag = vi.fn();
    const onTap = vi.fn();
    const onWheel = vi.fn();
    const detach = attachRoamInput(element as unknown as HTMLElement, { onDrag, onTap, onWheel });

    element.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
    element.fire('pointermove', { pointerId: 1, clientX: 104, clientY: 102 });
    element.fire('pointerup', { pointerId: 1, clientX: 104, clientY: 102 });
    expect(onDrag).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledTimes(1);

    element.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
    element.fire('pointermove', { pointerId: 1, clientX: 130, clientY: 100 });
    element.fire('pointerup', { pointerId: 1, clientX: 130, clientY: 100 });
    expect(onDrag).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledTimes(1);

    detach();
    expect(element.count('pointerdown')).toBe(0);
    expect(element.count('wheel')).toBe(0);
  });

  it('forwards wheel deltas and releases pointer capture', () => {
    const element = fakeElement();
    const onDrag = vi.fn();
    const onTap = vi.fn();
    const onWheel = vi.fn();
    const detach = attachRoamInput(element as unknown as HTMLElement, { onDrag, onTap, onWheel });

    element.fire('pointerdown', { pointerId: 7, clientX: 0, clientY: 0 });
    expect(element.hasPointerCapture(7)).toBe(true);
    element.fire('pointercancel', { pointerId: 7 });
    expect(element.hasPointerCapture(7)).toBe(false);
    element.fire('wheel', { deltaX: 12, deltaY: -40 });
    expect(onWheel).toHaveBeenCalledWith(12, -40);
    detach();
  });
});
