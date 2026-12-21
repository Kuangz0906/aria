export interface WallTrack {
  id: string;
  title: string;
  artist: string;
  platform: 'qq' | 'netease';
  coverUrl: string;
  playable: boolean;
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
