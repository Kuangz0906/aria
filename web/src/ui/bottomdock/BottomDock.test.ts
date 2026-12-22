import { describe, expect, it } from 'vitest';
import {
  BOTTOM_DOCK_KEEP_VISIBLE_PX,
  BOTTOM_DOCK_REVEAL_PX,
  shouldRevealBottomDock,
} from './BottomDock.tsx';

describe('shouldRevealBottomDock', () => {
  it('reveals only at the bottom edge while hidden', () => {
    expect(shouldRevealBottomDock(BOTTOM_DOCK_REVEAL_PX + 1, false)).toBe(false);
    expect(shouldRevealBottomDock(BOTTOM_DOCK_REVEAL_PX, false)).toBe(true);
    expect(shouldRevealBottomDock(0, false)).toBe(true);
    expect(shouldRevealBottomDock(-4, false)).toBe(true);
  });

  it('keeps the dock visible until the pointer returns to the wall', () => {
    expect(shouldRevealBottomDock(BOTTOM_DOCK_KEEP_VISIBLE_PX, true)).toBe(true);
    expect(shouldRevealBottomDock(BOTTOM_DOCK_KEEP_VISIBLE_PX + 1, true)).toBe(false);
    expect(shouldRevealBottomDock(900, true)).toBe(false);
  });

  it('provides a hysteresis band so small boundary movements do not flicker', () => {
    const middle = (BOTTOM_DOCK_REVEAL_PX + BOTTOM_DOCK_KEEP_VISIBLE_PX) / 2;
    expect(shouldRevealBottomDock(middle, false)).toBe(false);
    expect(shouldRevealBottomDock(middle, true)).toBe(true);
  });
});
