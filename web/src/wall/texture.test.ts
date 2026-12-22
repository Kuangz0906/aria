import { describe, expect, it } from 'vitest';
import {
  BASE_ATLAS_TILE,
  DETAIL_TEXTURE_LAYERS,
  DETAIL_TEXTURE_TILE,
  coverSourceUrl,
} from './texture.ts';

describe('coverSourceUrl', () => {
  it('routes proxy covers through the requested resolution tier', () => {
    const cover = 'https://y.gtimg.cn/music/photo_new/T002R300x300M000test.jpg';
    expect(coverSourceUrl(cover, 'large')).toBe(
      `/api/cover?url=${encodeURIComponent(cover)}&size=l`,
    );
    expect(coverSourceUrl(cover, 'small')).toBe(
      `/api/cover?url=${encodeURIComponent(cover)}&size=s`,
    );
  });

  it('keeps inline fixture images intact', () => {
    expect(coverSourceUrl('data:image/svg+xml,test', 'large')).toBe(
      'data:image/svg+xml,test',
    );
  });

  it('provides a 512px layered foreground texture without exceeding the 800px source', () => {
    expect(DETAIL_TEXTURE_TILE).toBe(512);
    expect(DETAIL_TEXTURE_TILE).toBeGreaterThan(BASE_ATLAS_TILE * 3);
    expect(DETAIL_TEXTURE_TILE).toBeLessThanOrEqual(800);
    expect(DETAIL_TEXTURE_LAYERS).toBe(65);
  });
});
