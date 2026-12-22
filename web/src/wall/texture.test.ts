import { describe, expect, it } from 'vitest';
import {
  BASE_ATLAS_TILE,
  DETAIL_ATLAS_COLUMNS,
  DETAIL_ATLAS_ROWS,
  DETAIL_ATLAS_TILE,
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

  it('provides a sharper detail atlas while bounding its slot count', () => {
    expect(DETAIL_ATLAS_TILE).toBe(256);
    expect(DETAIL_ATLAS_TILE).toBeGreaterThan(BASE_ATLAS_TILE);
    expect(DETAIL_ATLAS_COLUMNS * DETAIL_ATLAS_ROWS).toBe(65);
  });
});
