import { describe, expect, it } from 'vitest';
import { selectWallTracks } from './layout.ts';
import type { WallSelectionOptions, WallSort, WallTrack } from './layout.ts';

function track(
  id: string,
  title: string,
  platform: WallTrack['platform'],
  playable: boolean,
  playlistIds: string[],
  playlistOrders: Record<string, number>,
): WallTrack {
  return {
    id,
    title,
    artist: `artist-${id}`,
    platform,
    coverUrl: `https://example.com/${encodeURIComponent(id)}.jpg`,
    playable,
    playlistIds,
    playlistOrders,
  };
}

const COMMUTE = 'qq:commute';
const NIGHT = 'netease:night';
const EXTRA = 'qq:extra';
const REMOVED = 'qq:removed';
const PLAYLIST_IDS = [COMMUTE, NIGHT, EXTRA];

const TRACKS: WallTrack[] = [
  track('qq:both', 'track 10', 'qq', true, [EXTRA, COMMUTE], { [COMMUTE]: 8, [EXTRA]: 1 }),
  track('qq:first', 'Track 2', 'qq', true, [COMMUTE], { [COMMUTE]: 2 }),
  track('ne:two', 'beta', 'netease', true, [NIGHT], { [NIGHT]: 5 }),
  track('qq:same-1', 'Alpha', 'qq', true, [COMMUTE], { [COMMUTE]: 2 }),
  track('ne:bad', 'Beta', 'netease', false, [NIGHT], { [NIGHT]: 1 }),
  track('qq:extra', 'alpha', 'qq', true, [EXTRA], { [EXTRA]: 0 }),
  track('ne:early', 'track 2', 'netease', true, [NIGHT], { [NIGHT]: 0 }),
  track('qq:unknown', 'zeta', 'qq', true, [REMOVED], { [REMOVED]: 0 }),
];

function select(
  overrides: Partial<WallSelectionOptions> = {},
  tracks: readonly WallTrack[] = TRACKS,
) {
  return selectWallTracks(tracks, {
    filter: { kind: 'all' },
    sort: 'playlist',
    hideUnplayable: true,
    playlistIds: PLAYLIST_IDS,
    ...overrides,
  });
}

function ids(tracks: readonly WallTrack[]): string[] {
  return tracks.map((item) => item.id);
}

describe('selectWallTracks', () => {
  it('returns a new array with no unselected or unplayable tracks left behind', () => {
    const result = select({ filter: { kind: 'playlist', playlistId: COMMUTE } });

    expect(result).not.toBe(TRACKS);
    expect(ids(result)).toEqual(['qq:first', 'qq:same-1', 'qq:both']);
    expect(result.every((item) => item.playlistIds.includes(COMMUTE))).toBe(true);
    expect(result.every((item) => item.playable)).toBe(true);
    expect(result.every((item) => TRACKS.includes(item))).toBe(true);
  });

  it('groups by library playlist order, then the primary playlist order and input order', () => {
    expect(ids(select({ filter: { kind: 'all' } }))).toEqual([
      'qq:first',
      'qq:same-1',
      'qq:both',
      'ne:early',
      'ne:two',
      'qq:extra',
      'qq:unknown',
    ]);
  });

  it('honours a specific playlist order even when the track belongs to other playlists', () => {
    expect(ids(select({ filter: { kind: 'playlist', playlistId: COMMUTE } }))).toEqual([
      'qq:first',
      'qq:same-1',
      'qq:both',
    ]);
    expect(ids(select({ filter: { kind: 'playlist', playlistId: EXTRA } }))).toEqual([
      'qq:extra',
      'qq:both',
    ]);
  });

  it('filters to the requested platform and playlist without leaving residual cards', () => {
    expect(ids(select({ filter: { kind: 'platform', platform: 'qq' } }))).toEqual([
      'qq:first',
      'qq:same-1',
      'qq:both',
      'qq:extra',
      'qq:unknown',
    ]);
    expect(ids(select({ filter: { kind: 'platform', platform: 'netease' } }))).toEqual([
      'ne:early',
      'ne:two',
    ]);
    expect(ids(select({ filter: { kind: 'playlist', playlistId: NIGHT } }))).toEqual([
      'ne:early',
      'ne:two',
    ]);
    expect(ids(select({ filter: { kind: 'playlist', playlistId: REMOVED } }))).toEqual([
      'qq:unknown',
    ]);
  });

  it('hides unplayable tracks by default only when hideUnplayable is on', () => {
    expect(ids(select({ hideUnplayable: true }))).not.toContain('ne:bad');
    expect(ids(select({ hideUnplayable: false }))).toContain('ne:bad');
    expect(
      ids(select({ filter: { kind: 'platform', platform: 'netease' }, hideUnplayable: false })),
    ).toEqual(['ne:early', 'ne:bad', 'ne:two']);
  });

  it('sorts by zh-CN title with numeric and case-insensitive comparison plus stable ties', () => {
    expect(ids(select({ sort: 'title' }))).toEqual([
      'qq:same-1',
      'qq:extra',
      'ne:two',
      'qq:first',
      'ne:early',
      'qq:both',
      'qq:unknown',
    ]);
  });

  it('composes title sorting with platform, playlist and unplayable filters', () => {
    expect(
      ids(
        select({
          filter: { kind: 'platform', platform: 'netease' },
          sort: 'title',
          hideUnplayable: false,
        }),
      ),
    ).toEqual(['ne:two', 'ne:bad', 'ne:early']);
    expect(
      ids(select({ filter: { kind: 'playlist', playlistId: COMMUTE }, sort: 'title' })),
    ).toEqual(['qq:same-1', 'qq:first', 'qq:both']);
  });

  it('stays deterministic across repeated selections and an empty track list', () => {
    const options: Partial<WallSelectionOptions> = { sort: 'title' as WallSort };
    const first = ids(select(options));
    expect(ids(select(options))).toEqual(first);
    expect(select({}, [])).toEqual([]);
  });
});
