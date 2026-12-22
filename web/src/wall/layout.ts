export interface WallTrack {
  id: string;
  title: string;
  artist: string;
  platform: 'qq' | 'netease';
  coverUrl: string;
  playable: boolean;
  playlistIds: readonly string[];
  playlistOrders: Readonly<Record<string, number>>;
}

export type WallFilter =
  | { kind: 'all' }
  | { kind: 'platform'; platform: WallTrack['platform'] }
  | { kind: 'playlist'; playlistId: string };

export type WallSort = 'playlist' | 'title';

export interface WallSelectionOptions {
  filter: WallFilter;
  sort: WallSort;
  hideUnplayable: boolean;
  playlistIds: readonly string[];
}

export interface WallPose {
  index: number;
  row: number;
  col: number;
  angle: number;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  fill: boolean;
  track: WallTrack | null;
}

export interface WallLayoutOptions {
  rows?: number;
  cardWidth?: number;
  cardHeight?: number;
  gap?: number;
  rowGap?: number;
  minimumColumns?: number;
}

export interface WallLayout {
  rows: number;
  columns: number;
  radius: number;
  angularStep: number;
  cardWidth: number;
  cardHeight: number;
  gap: number;
  rowGap: number;
  poses: WallPose[];
}

const DEFAULTS = {
  rows: 5,
  cardWidth: 1,
  cardHeight: 1,
  gap: 0,
  rowGap: 0,
};

export function computeWallLayout(tracks: readonly WallTrack[], options: WallLayoutOptions = {}): WallLayout {
  const rows = options.rows ?? DEFAULTS.rows;
  const cardWidth = options.cardWidth ?? DEFAULTS.cardWidth;
  const cardHeight = options.cardHeight ?? DEFAULTS.cardHeight;
  const gap = options.gap ?? DEFAULTS.gap;
  const rowGap = options.rowGap ?? DEFAULTS.rowGap;
  const columns = Math.max(options.minimumColumns ?? 1, Math.max(1, Math.ceil(tracks.length / rows)));
  const radius = (columns * (cardWidth + gap)) / (2 * Math.PI);
  const angularStep = (2 * Math.PI) / columns;
  const poses: WallPose[] = [];

  for (let col = 0; col < columns; col += 1) {
    const angle = col * angularStep;
    for (let row = 0; row < rows; row += 1) {
      const index = col * rows + row;
      poses.push({
        index,
        row,
        col,
        angle,
        x: radius * Math.sin(angle),
        y: (row - (rows - 1) / 2) * (cardHeight + rowGap),
        z: -radius * Math.cos(angle),
        rotationY: -angle,
        fill: index >= tracks.length,
        track: index < tracks.length ? tracks[index] : null,
      });
    }
  }

  return { rows, columns, radius, angularStep, cardWidth, cardHeight, gap, rowGap, poses };
}

function matchesFilter(track: WallTrack, filter: WallFilter): boolean {
  switch (filter.kind) {
    case 'all':
      return true;
    case 'platform':
      return track.platform === filter.platform;
    case 'playlist':
      return track.playlistIds.includes(filter.playlistId);
    default: {
      const exhaustive: never = filter;
      return exhaustive;
    }
  }
}

function playlistOrderOf(track: WallTrack, playlistId: string): number {
  const order = track.playlistOrders[playlistId];
  return typeof order === 'number' && Number.isFinite(order) ? order : Number.POSITIVE_INFINITY;
}

function compareNumbers(a: number, b: number): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function selectWallTracks(
  tracks: readonly WallTrack[],
  options: WallSelectionOptions,
): WallTrack[] {
  const playlistIds: string[] = [];
  const seenPlaylists = new Set<string>();
  for (const playlistId of options.playlistIds) {
    if (seenPlaylists.has(playlistId)) continue;
    seenPlaylists.add(playlistId);
    playlistIds.push(playlistId);
  }
  const playlistRank = new Map(playlistIds.map((playlistId, index) => [playlistId, index] as const));

  const selected: { track: WallTrack; inputIndex: number; groupRank: number; order: number }[] = [];
  for (let inputIndex = 0; inputIndex < tracks.length; inputIndex += 1) {
    const track = tracks[inputIndex];
    if (!matchesFilter(track, options.filter)) continue;
    if (options.hideUnplayable && !track.playable) continue;

    let groupRank = Number.POSITIVE_INFINITY;
    let order = Number.POSITIVE_INFINITY;
    if (options.sort === 'playlist') {
      if (options.filter.kind === 'playlist') {
        order = playlistOrderOf(track, options.filter.playlistId);
      } else {
        for (const playlistId of playlistIds) {
          if (!track.playlistIds.includes(playlistId)) continue;
          groupRank = playlistRank.get(playlistId) ?? Number.POSITIVE_INFINITY;
          order = playlistOrderOf(track, playlistId);
          break;
        }
      }
    }
    selected.push({ track, inputIndex, groupRank, order });
  }

  selected.sort((a, b) => {
    if (options.sort === 'title') {
      const byTitle = a.track.title.localeCompare(b.track.title, 'zh-CN', {
        numeric: true,
        sensitivity: 'base',
      });
      if (byTitle !== 0) return byTitle;
      return a.inputIndex - b.inputIndex;
    }
    const byGroup = compareNumbers(a.groupRank, b.groupRank);
    if (byGroup !== 0) return byGroup;
    const byOrder = compareNumbers(a.order, b.order);
    if (byOrder !== 0) return byOrder;
    return a.inputIndex - b.inputIndex;
  });

  return selected.map((entry) => entry.track);
}
