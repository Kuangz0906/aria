import { describe, expect, it } from 'vitest';
import { coverColorCss, extractCoverColor } from './cover-color.ts';

function solid(r: number, g: number, b: number, count = 64): Uint8ClampedArray {
  const data = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

describe('extractCoverColor', () => {
  it('returns a red-dominant colour for a red cover', () => {
    const result = extractCoverColor(solid(220, 30, 30));
    expect(result).not.toBeNull();
    expect(result!.r).toBeGreaterThan(result!.g);
    expect(result!.r).toBeGreaterThan(result!.b);
  });

  it('returns null for a grey cover with no saturation', () => {
    expect(extractCoverColor(solid(128, 128, 128))).toBeNull();
  });

  it('returns null for a near-black cover', () => {
    expect(extractCoverColor(solid(8, 8, 8))).toBeNull();
  });

  it('skips transparent pixels', () => {
    const data = solid(240, 40, 40);
    for (let i = 0; i < data.length; i += 4) data[i + 3] = 0;
    expect(extractCoverColor(data)).toBeNull();
  });

  it('lifts a dark saturated colour to a visible lightness floor', () => {
    const result = extractCoverColor(solid(60, 10, 80));
    expect(result).not.toBeNull();
    const max = Math.max(result!.r, result!.g, result!.b);
    expect(max).toBeGreaterThan(90);
  });

  it('picks the dominant hue when two colours are present', () => {
    const data = solid(220, 30, 30, 60);
    const blue = solid(30, 40, 220, 6);
    const combined = new Uint8ClampedArray(data.length + blue.length);
    combined.set(data, 0);
    combined.set(blue, data.length);
    const result = extractCoverColor(combined, 1);
    expect(result).not.toBeNull();
    expect(result!.r).toBeGreaterThan(result!.b);
  });
});

describe('coverColorCss', () => {
  it('emits a space-separated rgb triple', () => {
    expect(coverColorCss({ r: 12, g: 34, b: 56 })).toBe('12 34 56');
  });

  it('emits an empty string for no colour', () => {
    expect(coverColorCss(null)).toBe('');
  });
});
