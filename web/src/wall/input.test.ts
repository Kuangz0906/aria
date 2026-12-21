import { describe, expect, it } from 'vitest';
import { normalizePointer } from './input.ts';

const rect = { left: 100, top: 50, width: 800, height: 400 };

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
